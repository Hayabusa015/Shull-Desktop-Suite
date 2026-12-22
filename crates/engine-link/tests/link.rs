//! The connection as the one window will use it: a separate program without a console, started with its input and
//! output joined to this process, talking to an engine in this process.
use engine_link::Engine;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

const SOON: Duration = Duration::from_secs(20);

fn name(what: &str) -> String {
    format!("shull-engine-link-test-{}-{what}", std::process::id())
}

/// Answers `echo` at once, `late` from another thread after a wait, `size` with the length of the text, and
/// refuses anything else.
fn engine(name: &str) -> Engine {
    Engine::start(name, |cmd, args, reply| match cmd.as_str() {
        "echo" => reply.send(Ok(args)),
        "late" => {
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                reply.send(Ok(json!("late")));
            });
        }
        "size" => reply.send(Ok(json!(args["text"].as_str().map(str::len)))),
        "forget" => drop(reply),
        "count" => {
            let news = reply.progress();
            for i in 1..=args.as_u64().unwrap() {
                news.send(json!([i, args]));
            }
            reply.send(Ok(json!("done")));
        }
        "big" => reply.send(Ok(json!("é".repeat(args.as_u64().unwrap() as usize)))),
        _ => reply.send(Err(json!("not allowed"))),
    })
    .expect("the engine starts")
}

struct Window {
    child: Child,
    input: Option<ChildStdin>,
    lines: Receiver<Value>,
}

impl Window {
    fn open(name: &str) -> Window {
        Self::run(&[name])
    }
    fn run(args: &[&str]) -> Window {
        let mut child = Command::new(env!("CARGO_BIN_EXE_engine-link-probe"))
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let (tx, lines) = channel();
        let out = child.stdout.take().unwrap();
        std::thread::spawn(move || {
            for l in BufReader::new(out).lines().map_while(Result::ok) {
                let _ = tx.send(serde_json::from_str(&l).expect("every line is whole JSON"));
            }
        });
        Window { input: child.stdin.take(), child, lines }
    }
    fn send(&mut self, m: Value) {
        writeln!(self.input.as_mut().unwrap(), "{m}").unwrap();
    }
    fn next(&self) -> Value {
        self.lines.recv_timeout(SOON).expect("an answer")
    }
    fn ends(&mut self) -> std::process::ExitStatus {
        let until = Instant::now() + SOON;
        loop {
            if let Some(s) = self.child.try_wait().unwrap() {
                return s;
            }
            assert!(Instant::now() < until, "the bridge should have ended");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn wait_for(what: &str, ok: impl Fn() -> bool) {
    let until = Instant::now() + SOON;
    while !ok() {
        assert!(Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn a_request_gets_its_own_answer_and_a_slow_one_holds_nothing_up() {
    let n = name("answers");
    let _e = engine(&n);
    let mut w = Window::open(&n);
    w.send(json!({ "id": 1, "cmd": "late" }));
    w.send(json!({ "id": 2, "cmd": "echo", "args": { "name": "C Unit 6 – “Acids” é.docx" } }));
    w.send(json!({ "id": 3, "cmd": "format_disk" }));
    assert_eq!(w.next(), json!({ "id": 2, "ok": { "name": "C Unit 6 – “Acids” é.docx" } }));
    assert_eq!(w.next(), json!({ "id": 3, "err": "not allowed" }));
    assert_eq!(w.next(), json!({ "id": 1, "ok": "late" }));
}

/// On Windows, reading and writing one pipe handle at the same time can block each other for good.
#[test]
fn events_arrive_while_the_window_is_quiet_and_while_it_is_busy() {
    let n = name("events");
    let e = engine(&n);
    let mut w = Window::open(&n);
    w.send(json!({ "id": 0, "cmd": "echo", "args": 0 }));
    assert_eq!(w.next()["id"], 0);
    // Quiet: both sides are waiting to read, and the engine speaks first.
    e.event("ingest", json!({ "file": 1 }));
    assert_eq!(w.next(), json!({ "event": "ingest", "payload": { "file": 1 } }));
    // Busy: 3,000 requests one way while 3,000 events go the other way.
    let mut input = w.input.take().unwrap();
    let asking = std::thread::spawn(move || {
        for i in 1..=3000 {
            writeln!(input, "{}", json!({ "id": i, "cmd": "echo", "args": i })).unwrap();
        }
        input
    });
    for i in 0..3000 {
        e.event("tick", json!(i));
        if i % 100 == 0 {
            std::thread::sleep(Duration::from_millis(2));
        }
    }
    let (mut answers, mut ticks) = (BTreeMap::new(), Vec::new());
    while answers.len() < 3000 || ticks.len() < 3000 {
        let m = w.next();
        if m["event"] == "tick" {
            ticks.push(m["payload"].as_u64().unwrap());
        } else {
            assert_eq!(m["id"], m["ok"]);
            answers.insert(m["id"].as_u64().unwrap(), ());
        }
    }
    assert!(ticks.windows(2).all(|p| p[0] < p[1]), "events keep their order");
    w.input = Some(asking.join().unwrap());
}

#[test]
fn long_lines_pass_whole_in_both_directions() {
    let n = name("long");
    let _e = engine(&n);
    let mut w = Window::open(&n);
    let text = "Übung ".repeat(700_000);
    w.send(json!({ "id": 1, "cmd": "size", "args": { "text": text } }));
    assert_eq!(w.next(), json!({ "id": 1, "ok": text.len() }));
    w.send(json!({ "id": 2, "cmd": "big", "args": 3_000_000 }));
    assert_eq!(w.next()["ok"].as_str().unwrap().chars().count(), 3_000_000);
}

#[test]
fn closing_the_window_ends_its_bridge_and_leaves_the_engine_running() {
    let n = name("close");
    let e = engine(&n);
    let mut first = Window::open(&n);
    let mut second = Window::open(&n);
    for w in [&mut first, &mut second] {
        w.send(json!({ "id": 1, "cmd": "echo", "args": "hi" }));
        assert_eq!(w.next()["ok"], "hi");
    }
    assert_eq!(e.windows_open(), 2);
    first.input = None;
    assert!(first.ends().success());
    wait_for("the engine lets the closed window go", || e.windows_open() == 1);
    second.send(json!({ "id": 2, "cmd": "echo", "args": "still here" }));
    while second.next()["ok"] != "still here" {}
    // And it can be opened again.
    let mut third = Window::open(&n);
    third.send(json!({ "id": 1, "cmd": "echo", "args": "back" }));
    while third.next()["ok"] != "back" {}
}

/// A window that is killed, or stops reading, must not hold the engine or the other window up.
#[test]
fn a_window_that_stops_reading_is_let_go() {
    let n = name("stuck");
    let e = engine(&n);
    // Connected, but nothing ever reads its output.
    let mut stuck = Command::new(env!("CARGO_BIN_EXE_engine-link-probe")).arg(&n).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    wait_for("the stuck window is connected", || e.windows_open() == 1);
    let filler = json!("x".repeat(20_000));
    let started = Instant::now();
    for _ in 0..6000 {
        e.event("tick", filler.clone());
    }
    assert!(started.elapsed() < SOON, "events never wait for a window");
    assert_eq!(e.windows_open(), 0, "the stuck window was let go");
    let mut w = Window::open(&n);
    w.send(json!({ "id": 1, "cmd": "echo", "args": "fine" }));
    assert_eq!(w.next()["ok"], "fine");
    stuck.kill().unwrap();
    stuck.wait().unwrap();
}

#[test]
fn without_an_engine_the_bridge_says_so_and_there_is_only_ever_one_engine() {
    let n = name("one");
    let mut w = Window::open(&n);
    assert_eq!(w.ends().code(), Some(2));
    let first = engine(&n);
    assert!(Engine::start(&n, |_, _, _| {}).is_err(), "a second engine can't take the name");
    drop(first);
    // Started and stopped at once, over and over: the name is free as soon as the engine has stopped.
    for _ in 0..50 {
        wait_for("the name is free again", || Engine::start(&n, |_, _, _| {}).is_ok());
    }
}

#[test]
fn a_line_that_is_not_a_request_is_answered_and_skipped() {
    let n = name("bad");
    let _e = engine(&n);
    let mut w = Window::open(&n);
    w.input.as_mut().unwrap().write_all(b"hello\n\n{\"id\":5}\n{\"id\":6,\"cmd\":\"echo\",\"args\":1}\n").unwrap();
    assert_eq!(w.next()["err"], "not JSON");
    assert_eq!(w.next(), json!({ "id": 5, "err": "no command" }));
    assert_eq!(w.next(), json!({ "id": 6, "ok": 1 }));
}

/// Nobody but the signed-in user and Windows itself may open the pipe.
#[cfg(windows)]
#[test]
fn only_the_signed_in_user_may_open_the_pipe() {
    let n = name("access");
    let _e = engine(&n);
    let script = format!(
        "$p = New-Object System.IO.Pipes.NamedPipeClientStream('.', '{n}', [System.IO.Pipes.PipeDirection]::InOut); \
         $p.Connect(5000); \
         $p.GetAccessControl().GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | \
         ForEach-Object {{ $_.IdentityReference.Value }}"
    );
    let out = Command::new("powershell.exe").args(["-NoProfile", "-Command", &script]).output().unwrap();
    let said = String::from_utf8_lossy(&out.stdout);
    let mut who: Vec<&str> = said.split_whitespace().collect();
    who.sort_unstable();
    // S-1-3-4: the pipe's owner. S-1-5-18: SYSTEM.
    assert_eq!(who, ["S-1-3-4", "S-1-5-18"], "{}", String::from_utf8_lossy(&out.stderr));
}

#[test]
fn news_about_a_request_comes_before_its_answer() {
    let n = name("news");
    let _e = engine(&n);
    let mut w = Window::open(&n);
    w.send(json!({ "id": "a", "cmd": "count", "args": 3 }));
    for i in 1..=3 {
        assert_eq!(w.next(), json!({ "id": "a", "progress": [i, 3] }));
    }
    assert_eq!(w.next(), json!({ "id": "a", "ok": "done" }));
}

#[test]
fn a_request_that_is_dropped_is_still_answered() {
    let n = name("dropped");
    let _e = engine(&n);
    let mut w = Window::open(&n);
    w.send(json!({ "id": 5, "cmd": "forget", "args": null }));
    let a = w.next();
    assert_eq!(a["id"], json!(5));
    assert!(a["err"].is_string());
}

#[test]
fn what_reaches_the_window_is_plain_ascii() {
    let n = name("ascii");
    let _e = engine(&n);
    let mut c = Command::new(env!("CARGO_BIN_EXE_engine-link-probe")).arg(&n).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let said = "Señal → 25 °C, Δv 🧪 \u{2028} \"quoted\"";
    writeln!(c.stdin.as_mut().unwrap(), "{}", json!({ "id": 1, "cmd": "echo", "args": said })).unwrap();
    let mut line = Vec::new();
    BufReader::new(c.stdout.take().unwrap()).read_until(b'\n', &mut line).unwrap();
    let _ = (c.kill(), c.wait());
    assert!(line.is_ascii(), "{}", String::from_utf8_lossy(&line));
    assert_eq!(serde_json::from_slice::<Value>(&line).unwrap()["ok"], json!(said));
}

/// End a program and everything it started, as the desktop app does when its window closes.
fn end_with_all_it_started(c: &mut Child) {
    #[cfg(windows)]
    assert!(Command::new("taskkill").args(["/T", "/F", "/PID", &c.id().to_string()]).status().unwrap().success());
    #[cfg(not(windows))]
    c.kill().unwrap();
    c.wait().unwrap();
}

#[test]
fn the_bridge_starts_the_engine_and_closing_the_window_leaves_it_running() {
    let n = name("start");
    let mut first = Window::run(&["or-start", &n]);
    assert_eq!(first.next(), json!({ "event": "engine-starting", "payload": null }));
    first.send(json!({ "id": 1, "cmd": "pid", "args": null }));
    let pid = first.next()["ok"].clone();
    assert!(pid.is_number() && pid != json!(first.child.id()));
    end_with_all_it_started(&mut first.child);
    // The engine must not hold the first window's output open: the window would never hear that the bridge ended.
    assert!(matches!(first.lines.recv_timeout(SOON), Err(std::sync::mpsc::RecvTimeoutError::Disconnected)), "the output is closed");

    // A second window finds the same engine, and nothing is started again.
    let mut second = Window::run(&["or-start", &n]);
    second.send(json!({ "id": 2, "cmd": "pid", "args": null }));
    assert_eq!(second.next(), json!({ "id": 2, "ok": pid }));
    second.send(json!({ "id": 3, "cmd": "quit", "args": null }));
    second.ends();
}
