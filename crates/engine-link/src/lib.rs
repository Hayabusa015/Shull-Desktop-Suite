//! How one window talks to the running File Butler (docs/architecture/ONE_APP_PLAN.md, stage 1).
//! The engine listens on a named pipe on Windows (an abstract socket on Linux, for tests). The window can't open
//! a pipe itself, but it can start a program, so it starts `file-butler.exe --bridge`: [`bridge`] joins that
//! process's input and output to the pipe. Both sides speak one JSON object per line:
//!
//! - in:  `{"id":1,"cmd":"library_list","args":{…}}`
//! - out: `{"id":1,"ok":…}` or `{"id":1,"err":…}`, in any order, with any number of `{"id":1,"progress":…}`
//!   before it, and `{"event":"ingest","payload":…}`
//!
//! The engine writes plain ASCII (other characters as `\u…`), so a line that reaches the window in pieces can't
//! be cut in the middle of a character.
//!
//! When the engine isn't running, the bridge starts it ([`bridge_or_start`], [`start_apart`]), and in a way that
//! closing the window doesn't end it.
//!
//! Only the signed-in user (and Windows itself) can open the pipe, and never from another computer.
use interprocess::local_socket::{prelude::*, GenericNamespaced, Listener, ListenerOptions, Name, Stream};
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, sync_channel, RecvTimeoutError, Sender};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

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
    fn send(&self, message: &Value) -> bool {
        let line = ascii(message);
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

/// One line of JSON in plain ASCII.
fn ascii(v: &Value) -> String {
    let text = v.to_string();
    if text.is_ascii() {
        return text;
    }
    let mut out = String::with_capacity(text.len() + 64);
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            for u in c.encode_utf16(&mut [0; 2]) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out
}

/// Where news about one request goes while it is still being worked on.
#[derive(Clone)]
pub struct Progress {
    id: Value,
    to: Out,
}

impl Progress {
    pub fn send(&self, news: Value) {
        self.to.send(&json!({ "id": self.id, "progress": news }));
    }
}

/// Where the answer to one request goes. It can be used from any thread, now or later. One that is dropped
/// without an answer says so, or the window would wait for ever.
pub struct Reply {
    id: Value,
    to: Out,
    answered: bool,
}

impl Reply {
    pub fn progress(&self) -> Progress {
        Progress { id: self.id.clone(), to: self.to.clone() }
    }
    pub fn send(mut self, answer: Result<Value, Value>) {
        self.answered = true;
        // The window may be gone by now; then nobody is waiting for the answer.
        self.to.send(&match answer {
            Ok(v) => json!({ "id": self.id, "ok": v }),
            Err(e) => json!({ "id": self.id, "err": e }),
        });
    }
}

impl Drop for Reply {
    fn drop(&mut self) {
        if !self.answered {
            self.to.send(&json!({ "id": self.id, "err": "File Butler stopped before it finished that." }));
        }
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
        let news = json!({ "event": name, "payload": payload });
        self.windows.lock().unwrap().retain(|w| w.send(&news));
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
            out.send(&json!({ "id": null, "err": "not JSON" }));
            continue;
        };
        let reply = Reply { id: m["id"].take(), to: out.clone(), answered: false };
        match m["cmd"].as_str().map(str::to_owned) {
            Some(cmd) => call(cmd, m["args"].take(), reply),
            None => reply.send(Err("no command".into())),
        }
    }
}

/// `file-butler --bridge`: join this process's input and output to the running engine. Returns when either side
/// closes. An error means the engine isn't running (or isn't this user's).
pub fn bridge(name: &str, input: impl Read + Send + 'static, output: impl Write) -> io::Result<()> {
    join(Stream::connect(pipe_name(name)?)?, input, output)
}

/// The same, but when no engine is running, `start` one and give it `patience` to come up. The window is told
/// with `{"event":"engine-starting"}`.
pub fn bridge_or_start(
    name: &str,
    input: impl Read + Send + 'static,
    mut output: impl Write,
    start: impl FnOnce() -> io::Result<()>,
    patience: Duration,
) -> io::Result<()> {
    if let Ok(s) = Stream::connect(pipe_name(name)?) {
        return join(s, input, output);
    }
    writeln!(output, "{}", json!({ "event": "engine-starting", "payload": null }))?;
    output.flush()?;
    start()?;
    let until = Instant::now() + patience;
    loop {
        match Stream::connect(pipe_name(name)?) {
            Ok(s) => return join(s, input, output),
            Err(e) if Instant::now() > until => return Err(e),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

/// Start a program that outlives this one, and the window that started this one.
///
/// When Content Factory's window closes, everything it started is ended, with everything those programs started
/// (Windows finds them by who started whom). So `program` is asked to start itself again and to end at once: it
/// is run with `step`, and answers with [`spawn_apart`]. What that starts has no living starter to be found by.
pub fn start_apart(program: &Path, step: &str) -> io::Result<()> {
    keep_own_input_and_output();
    let s = Command::new(program).arg(step).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status()?;
    if s.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!("it didn't start ({s})")))
    }
}

/// The second half of [`start_apart`]: run by `program` itself, which must end right after.
pub fn spawn_apart(program: &Path, args: &[&str]) -> io::Result<()> {
    let command = |_flags: u32| {
        let mut c = Command::new(program);
        c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut c, _flags);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut c, 0);
        c.spawn().map(drop)
    };
    const DETACHED: u32 = 0x0000_0008; // DETACHED_PROCESS
    const NEW_GROUP: u32 = 0x0000_0200; // CREATE_NEW_PROCESS_GROUP
    const OUT_OF_JOB: u32 = 0x0100_0000; // CREATE_BREAKAWAY_FROM_JOB: refused where the job doesn't allow it
    command(DETACHED | NEW_GROUP | OUT_OF_JOB).or_else(|_| command(DETACHED | NEW_GROUP))
}

/// A program started from here must not hold this one's input and output open: the window would never be told that
/// the bridge has ended.
fn keep_own_input_and_output() {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT};
        for h in [io::stdin().as_raw_handle(), io::stdout().as_raw_handle(), io::stderr().as_raw_handle()] {
            // SAFETY: this process's own standard handles; a missing one is refused, which is fine.
            unsafe { SetHandleInformation(h as _, HANDLE_FLAG_INHERIT, 0) };
        }
    }
}

fn join(stream: Stream, input: impl Read + Send + 'static, mut output: impl Write) -> io::Result<()> {
    let stream = Arc::new(stream);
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
        match printed.recv_timeout(Duration::from_millis(100)) {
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
