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
        let mut child = Command::new(env!("CARGO_BIN_EXE_engine-link-probe"))
            .arg(name)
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
