# ADR-0001: Tauri 2 + React/TypeScript + Rust + SQLite

**Status:** Proposed · 2026-11-26

## Context
File Butler watches folders, hashes, moves files transactionally and runs backup queues all day in the tray, on home and school-managed Windows laptops. WorkWork's SHULL OS already ships as Electron.

## Options
| Option | For | Against |
|---|---|---|
| **Tauri 2 + Rust core** | Small installer (~10 MB) and memory use; Rust for filesystem and Win32 work; per-user NSIS; signed updater; tray and autostart plugins | A second desktop stack beside SHULL OS's Electron |
| Electron + Node (as SHULL OS) | Shares SHULL OS's build know-how | ~100 MB install and ~150 MB resident for an always-on tray app; native addons needed for Credential Manager, Recycle Bin and Shell thumbnails |
| .NET 8 WinUI 3 | Most native Windows feel | Leaves the React/TS skills and Design-Armoury catalog behind; MSIX packaging friction on school machines |
| Claude artifact | None for this job | No filesystem watching, offline operation or OS credential storage |

## Decision
Tauri 2 for the shell, Rust for every operation that touches files or the network, React + TypeScript for the UI, SQLite (`rusqlite`, bundled, WAL mode) for state. The UI holds no authority. It issues commands and renders state. Every rule is enforced in Rust.

## Consequences
- Windows builds need a `windows-latest` runner. Core crates are tested on Linux too.
- The background core keeps running when the window is closed (tray). The process quits only from the tray.
- No Windows Service, because installing one needs admin rights.
