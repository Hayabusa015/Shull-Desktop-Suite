//! How one window talks to the running File Butler (docs/architecture/ONE_APP_PLAN.md, stage 1).
//! Not used by either app yet: this crate proves the connection, on Windows above all.
//!
//! The engine listens on a named pipe on Windows (an abstract socket on Linux, for tests). The window can't open
//! a pipe itself, but it can start a program, so it starts `file-butler.exe --bridge`: [`bridge`] joins that
//! process's input and output to the pipe. Both sides speak one JSON object per line:
//!
//! - in:  `{"id":1,"cmd":"library_list","args":{…}}`
//! - out: `{"id":1,"ok":…}` or `{"id":1,"err":…}`, in any order, and `{"event":"ingest","payload":…}`
//!
//! Only the signed-in user (and Windows itself) can open the pipe, and never from another computer.
use interprocess::local_socket::{prelude::*, GenericNamespaced, Listener, ListenerOptions, Name, Stream};
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, sync_channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};

/// The longest line either side accepts. A longer one closes the connection.
pub const MAX_LINE: u64 = 16 * 1024 * 1024;
/// What may wait for a window that has stopped reading, in bytes. Past this it is let go.
const BACKLOG: usize = 64 * 1024 * 1024;

fn pipe_name(name: &str) -> io::Result<Name<'_>> {
    name.to_ns_name::<GenericNamespaced>()
}

#[cfg(windows)]
fn listen(name: &str) -> io::Result<Listener> {
    use interprocess::os::windows::{local_socket::ListenerOptionsExt, security_descriptor::SecurityDescriptor};
    // Protected: nothing inherited. Full access for the owner of the pipe (the signed-in user) and for SYSTEM.
    let only_me = SecurityDescriptor::deserialize(widestring::u16cstr!("D:P(A;;GA;;;OW)(A;;GA;;;SY)"))?;
    ListenerOptions::new().name(pipe_name(name)?).security_descriptor(only_me).create_sync()
}

#[cfg(not(windows))]
fn listen(name: &str) -> io::Result<Listener> {
    ListenerOptions::new().name(pipe_name(name)?).create_sync()
}

/// The way out to one window. Sending never waits, so a stuck window can't hold the engine up.
#[derive(Clone)]
struct Out {
    lines: Sender<String>,
    waiting: Arc<AtomicUsize>,
    let_go: Arc<AtomicBool>,
}

impl Out {
    /// False once the window is closed or was let go.
    fn send(&self, line: String) -> bool {
        if self.let_go.load(Ordering::SeqCst) {
            return false;
        }
        if self.waiting.fetch_add(line.len(), Ordering::SeqCst) + line.len() > BACKLOG {
            self.let_go.store(true, Ordering::SeqCst);
            return false;
        }
        self.lines.send(line).is_ok()
    }
}

/// Where the answer to one request goes. It can be used from any thread, now or later.
pub struct Reply {
    id: Value,
    to: Out,
}

impl Reply {
    pub fn send(self, answer: Result<Value, Value>) {
        let line = match answer {
            Ok(v) => json!({ "id": self.id, "ok": v }),
            Err(e) => json!({ "id": self.id, "err": e }),
        };
        // The window may be gone by now; then nobody is waiting for the answer.
        self.to.send(line.to_string());
    }
}

/// The listening side. Dropping it stops new connections.
pub struct Engine {
    windows: Arc<Mutex<Vec<Out>>>,
    name: String,
    closing: Arc<AtomicBool>,
    listening: Option<std::thread::JoinHandle<()>>,
}

impl Engine {
    /// Listen under `name`, and hand every request to `call`. Fails when another engine already has the name.
    pub fn start(name: &str, call: impl Fn(String, Value, Reply) + Send + Sync + 'static) -> io::Result<Engine> {
        let listener = listen(name)?;
        let windows: Arc<Mutex<Vec<Out>>> = Arc::default();
        let closing = Arc::new(AtomicBool::new(false));
        let (call, all, stop) = (Arc::new(call), windows.clone(), closing.clone());
        let listening = std::thread::spawn(move || {
            for stream in listener.incoming() {
                if stop.load(Ordering::SeqCst) {
                    return;
                }
                let Ok(stream) = stream else { continue };
                let ((stream, out), call) = (attach(stream, &all), call.clone());
                std::thread::spawn(move || read_requests(&stream, &out, &*call));
            }
        });
        Ok(Engine { windows, name: name.to_owned(), closing, listening: Some(listening) })
    }

    /// Tell every open window that something happened.
    pub fn event(&self, name: &str, payload: Value) {
        let line = json!({ "event": name, "payload": payload }).to_string();
        self.windows.lock().unwrap().retain(|w| w.send(line.clone()));
    }

    pub fn windows_open(&self) -> usize {
        let mut all = self.windows.lock().unwrap();
        all.retain(|w| !w.let_go.load(Ordering::SeqCst));
        all.len()
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::SeqCst);
        // The listener is waiting for a connection: give it one, so it sees the flag. Keep it open until the
        // listener has ended: on Windows, one that is already closed when the listener looks is skipped, and it
        // would wait on, holding the name.
        if let Ok(_knock) = pipe_name(&self.name).and_then(Stream::connect) {
            if let Some(l) = self.listening.take() {
                let _ = l.join();
            }
        }
    }
}

/// One writer thread per window, so a slow window never holds up a request, an event or another window.
fn attach(stream: Stream, all: &Mutex<Vec<Out>>) -> (Arc<Stream>, Out) {
    let stream = Arc::new(stream);
    let (lines, rx) = channel::<String>();
    let out = Out { lines, waiting: Arc::default(), let_go: Arc::default() };
    let (to, me) = (stream.clone(), (out.waiting.clone(), out.let_go.clone()));
    std::thread::spawn(move || {
        for mut line in rx {
            let n = line.len();
            line.push('\n');
            if me.1.load(Ordering::SeqCst) || (&*to).write_all(line.as_bytes()).is_err() {
                me.1.store(true, Ordering::SeqCst);
                return;
            }
            me.0.fetch_sub(n, Ordering::SeqCst);
        }
    });
    all.lock().unwrap().push(out.clone());
    (stream, out)
}

fn read_requests(stream: &Stream, out: &Out, call: &impl Fn(String, Value, Reply)) {
    let mut input = BufReader::new(stream);
    let mut line = String::new();
    loop {
        line.clear();
        match input.by_ref().take(MAX_LINE + 1).read_line(&mut line) {
            Ok(n) if n > 0 && n as u64 <= MAX_LINE => {}
            // Closed by the window, or a line no window would send. Either way this connection is over.
            _ => return out.let_go.store(true, Ordering::SeqCst),
        }
        if line.trim().is_empty() {
            continue;
        }
        let Ok(mut m) = serde_json::from_str::<Value>(&line) else {
            out.send(json!({ "id": null, "err": "not JSON" }).to_string());
            continue;
        };
        let reply = Reply { id: m["id"].take(), to: out.clone() };
        match m["cmd"].as_str().map(str::to_owned) {
            Some(cmd) => call(cmd, m["args"].take(), reply),
            None => reply.send(Err("no command".into())),
        }
    }
}

/// `file-butler --bridge`: join this process's input and output to the running engine. Returns when either side
/// closes. An error means the engine isn't running (or isn't this user's).
pub fn bridge(name: &str, input: impl Read + Send + 'static, mut output: impl Write) -> io::Result<()> {
    let stream = Arc::new(Stream::connect(pipe_name(name)?)?);
    let up = stream.clone();
    let (ended, wait) = sync_channel::<()>(1);
    let input_ended = ended.clone();
    std::thread::spawn(move || {
        let mut input = input;
        let _ = pass(&mut input, &mut &*up);
        let _ = input_ended.try_send(());
    });
    let (lines, printed) = sync_channel::<Vec<u8>>(64);
    std::thread::spawn(move || {
        let mut buf = vec![0; 64 * 1024];
        loop {
            match (&*stream).read(&mut buf) {
                Ok(n) if n > 0 => {
                    if lines.send(buf[..n].to_vec()).is_err() {
                        return;
                    }
                }
                _ => {
                    let _ = ended.try_send(());
                    return;
                }
            }
        }
    });
    loop {
        match printed.recv_timeout(std::time::Duration::from_millis(100)) {
            Ok(b) => {
                output.write_all(&b)?;
                output.flush()?;
            }
            Err(RecvTimeoutError::Timeout) if wait.try_recv().is_err() => {}
            Err(_) => return Ok(()),
        }
    }
}

fn pass(from: &mut impl Read, to: &mut impl Write) -> io::Result<()> {
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = from.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        to.write_all(&buf[..n])?;
        to.flush()?;
    }
}
