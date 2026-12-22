//! Only for this crate's tests: what `file-butler.exe` does with its `--bridge` and starting arguments. Like File
//! Butler it is a Windows program without a console, so the tests also prove that such a program can still be
//! talked to over its input and output.
#![cfg_attr(windows, windows_subsystem = "windows")]

use engine_link::{bridge, bridge_or_start, spawn_apart, start_apart, Engine};
use serde_json::json;
use std::io::{stdin, stdout};
use std::time::Duration;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let me = std::env::current_exe().unwrap();
    let r = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        // The bridge, and the bridge that starts the engine when there is none.
        [name] if !name.starts_with("start:") => bridge(name, stdin(), stdout()),
        ["or-start", name] => bridge_or_start(name, stdin(), stdout(), || start_apart(&me, &format!("start:{name}")), Duration::from_secs(20)),
        [start] => spawn_apart(&me, &["engine", start.trim_start_matches("start:")]),
        // An engine of its own. It ends when it is told to, or after two minutes.
        ["engine", name] => {
            let _engine = Engine::start(name, |cmd, _, reply| match cmd.as_str() {
                "pid" => reply.send(Ok(json!(std::process::id()))),
                _ => std::process::exit(0),
            });
            std::thread::sleep(Duration::from_secs(120));
            Ok(())
        }
        _ => panic!("the engine's name"),
    };
    if let Err(e) = r {
        eprintln!("File Butler isn't running: {e}");
        std::process::exit(2);
    }
}
