//! Only for this crate's tests: what `file-butler.exe --bridge` will be. Like File Butler it is a Windows program
//! without a console, so the tests also prove that such a program can still be talked to over its input and output.
#![cfg_attr(windows, windows_subsystem = "windows")]

fn main() {
    let name = std::env::args().nth(1).expect("the engine's name");
    if let Err(e) = engine_link::bridge(&name, std::io::stdin(), std::io::stdout()) {
        eprintln!("File Butler isn't running: {e}");
        std::process::exit(2);
    }
}
