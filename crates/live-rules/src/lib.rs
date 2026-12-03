//! The curriculum, read live from a WorkWork clone (ADR-0023 Part 2).
//!
//! File Butler doesn't parse DECISIONS.md or NAMING.md itself. It runs WorkWork's own
//! `app/curriculum.mjs` and `templates/shull_name.cjs`, unchanged, in an embedded JavaScript engine
//! (Boa, pure Rust: no Node.js on the PC), through the same `packages/rule-pack/build.mjs` that
//! compile.mjs uses to make the built-in pack. So an edit to a decisions file takes effect on the
//! next reload, with no File Butler rebuild, and there is still only one parser: WorkWork's.
//!
//! With no clone, or a clone whose files can't be read or run, [`load`] returns the built-in pack
//! and says why in [`classify::RulesOrigin`]. It never guesses.

use boa_engine::{
    builtins::promise::PromiseState,
    js_string,
    module::{ModuleLoader, ModuleRequest, Referrer},
    Context, JsNativeError, JsResult, Module, Source,
};
use classify::{RulePack, RulesOrigin};
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::rc::Rc;
use std::time::Duration;

/// The WorkWork files the rules come from. A change to any of them, or to the clone's commit,
/// means a reload.
pub const RULE_FILES: [&str; 6] = [
    "app/curriculum.mjs",
    "templates/shull_name.cjs",
    "standards/NAMING.md",
    "courses/chemistry/DECISIONS.md",
    "courses/physics/DECISIONS.md",
    "courses/geology/DECISIONS.md",
];

const BUILD_MJS: &str = include_str!("../../../packages/rule-pack/build.mjs");
const TIME_LIMIT: Duration = Duration::from_secs(30);

/// Where Content Factory sets up the clone: `Documents\Shull\WorkWork`. Only returned if it is one.
pub fn default_clone_dir() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let dir = PathBuf::from(home)
        .join("Documents")
        .join("Shull")
        .join("WorkWork");
    check_clone(&dir).ok().map(|_| dir)
}

/// Ok if the folder has every file the rules are read from.
pub fn check_clone(dir: &Path) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!(
            "The WorkWork folder {} doesn't exist.",
            dir.display()
        ));
    }
    let missing: Vec<&str> = RULE_FILES
        .iter()
        .copied()
        .filter(|f| !dir.join(f).is_file())
        .collect();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "{} isn't a WorkWork clone: {} missing.",
            dir.display(),
            missing.join(", ")
        ))
    }
}

/// The checked-out commit, read from `.git` directly (git itself needn't be installed).
pub fn head_commit(dir: &Path) -> Option<String> {
    let dotgit = dir.join(".git");
    let gitdir = if dotgit.is_file() {
        // A worktree or submodule: ".git" is a file naming the real git folder.
        let s = std::fs::read_to_string(&dotgit).ok()?;
        let p = PathBuf::from(s.trim().strip_prefix("gitdir:")?.trim());
        if p.is_absolute() {
            p
        } else {
            dir.join(p)
        }
    } else {
        dotgit
    };
    let common = std::fs::read_to_string(gitdir.join("commondir"))
        .ok()
        .map(|c| gitdir.join(c.trim()))
        .unwrap_or_else(|| gitdir.clone());
    let head = std::fs::read_to_string(gitdir.join("HEAD")).ok()?;
    let head = head.trim();
    let sha = match head.strip_prefix("ref:") {
        None => head.to_string(),
        Some(r) => {
            let r = r.trim();
            let loose = [gitdir.join(r), common.join(r)]
                .iter()
                .find_map(|p| std::fs::read_to_string(p).ok());
            match loose {
                Some(s) => s.trim().to_string(),
                None => std::fs::read_to_string(common.join("packed-refs"))
                    .ok()?
                    .lines()
                    .find_map(|l| {
                        let (sha, name) = l.split_once(' ')?;
                        (name.trim() == r).then(|| sha.to_string())
                    })?,
            }
        }
    };
    (sha.len() == 40 && sha.chars().all(|c| c.is_ascii_hexdigit())).then(|| sha.to_lowercase())
}

/// A fingerprint of everything the rules depend on: the commit and the rule files' bytes. When it
/// changes, the rules are reloaded. None if the folder isn't a readable clone.
pub fn fingerprint(dir: &Path) -> Option<String> {
    let mut h = Sha256::new();
    h.update(head_commit(dir).unwrap_or_default());
    for f in RULE_FILES {
        h.update(f);
        h.update(std::fs::read(dir.join(f)).ok()?);
    }
    Some(hex::encode(h.finalize()))
}

/// The rules to use: live from `clone` when it can be read, otherwise the built-in pack, with the
/// reason recorded. `None` means no clone is set up.
pub fn load(clone: Option<&Path>) -> RulePack {
    let Some(dir) = clone else {
        return RulePack::embedded();
    };
    match build(dir) {
        Ok(p) => p,
        Err(reason) => {
            let mut p = RulePack::embedded();
            p.origin = RulesOrigin {
                live: false,
                clone_path: Some(dir.display().to_string()),
                local_changes: None,
                fallback_reason: Some(reason),
                naming_drift: None,
            };
            p
        }
    }
}

/// Build the rule pack from a WorkWork clone by running WorkWork's own code.
pub fn build(dir: &Path) -> Result<RulePack, String> {
    check_clone(dir)?;
    let mut files = serde_json::Map::new();
    for f in RULE_FILES {
        let bytes = std::fs::read(dir.join(f)).map_err(|e| format!("Can't read {f}: {e}"))?;
        let text = String::from_utf8(bytes).map_err(|_| format!("{f} isn't UTF-8 text."))?;
        // A Windows checkout may have CRLF line endings; WorkWork's parsers expect LF.
        files.insert(f.to_string(), text.replace("\r\n", "\n").into());
    }
    let commit = head_commit(dir)
        .or_else(|| git(dir, &["rev-parse", "HEAD"]))
        .unwrap_or_default();
    let committed_secs: i64 = git(dir, &["log", "-1", "--format=%ct"])
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let mut status = vec!["status", "--porcelain", "--"];
    status.extend(RULE_FILES);
    let local_changes = git(dir, &status).map(|s| !s.is_empty());

    let commit_js = commit.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("live-rules".into())
        .spawn(move || {
            let _ = tx.send(run_js(files, &commit_js, committed_secs));
        })
        .map_err(|e| e.to_string())?;
    let (pack_json, vectors_json) = rx
        .recv_timeout(TIME_LIMIT)
        .map_err(|_| "WorkWork's curriculum code didn't finish in time.".to_string())??;

    let mut pack = RulePack::from_json(&pack_json)
        .map_err(|e| format!("WorkWork's curriculum code gave an unexpected result: {e}"))?;
    if pack.types.is_empty() || pack.courses.len() != 3 {
        return Err("WorkWork's curriculum code returned no document types or courses.".into());
    }
    pack.origin = RulesOrigin {
        live: true,
        clone_path: Some(dir.display().to_string()),
        local_changes,
        fallback_reason: None,
        naming_drift: naming_drift(&vectors_json),
    };
    Ok(pack)
}

/// File Butler's names come from its Rust port of shull_name.cjs. Check the port against the live
/// shull_name.cjs; if they disagree, say so (WorkWork is right and the port is stale).
fn naming_drift(vectors_json: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct V {
        input: classify::NameInput,
        expect: Option<String>,
        error: Option<String>,
    }
    #[derive(serde::Deserialize)]
    struct Vs {
        vectors: Vec<V>,
    }
    let vs: Vs = match serde_json::from_str(vectors_json) {
        Ok(v) => v,
        Err(e) => return Some(format!("couldn't check File Butler's names: {e}")),
    };
    let total = vs.vectors.len();
    let mut first = None;
    let mut bad = 0;
    for v in vs.vectors {
        let got = classify::document_name(&v.input);
        let ok = match (&v.expect, &v.error, &got) {
            (Some(w), _, Ok(g)) => w == g,
            (None, Some(w), Err(g)) => *w == g.0,
            _ => false,
        };
        if !ok {
            bad += 1;
            first.get_or_insert_with(|| {
                format!(
                    "WorkWork says {}, File Butler says {}",
                    v.expect.or(v.error).unwrap_or_default(),
                    match got {
                        Ok(n) => n,
                        Err(e) => e.0,
                    }
                )
            });
        }
    }
    first.map(|f| format!("{bad} of {total} test names differ from WorkWork's naming code ({f}). File Butler needs an update."))
}

fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let mut c = Command::new("git");
    c.arg("-C").arg(dir).args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = c.output().ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Modules the WorkWork code may import, by specifier. Anything else is refused.
#[derive(Default)]
struct Loader(RefCell<HashMap<String, Module>>);

impl ModuleLoader for Loader {
    async fn load_imported_module(
        self: Rc<Self>,
        _referrer: Referrer,
        request: ModuleRequest,
        _context: &RefCell<&mut Context>,
    ) -> JsResult<Module> {
        let spec = request.specifier().to_std_string_escaped();
        self.0.borrow().get(&spec).cloned().ok_or_else(|| {
            JsNativeError::typ()
                .with_message(format!("module {spec} is not available"))
                .into()
        })
    }
}

/// `curriculum.mjs` loads `shull_name.cjs` with `createRequire(import.meta.url)`. This stands in for
/// node:module: it hands back the CommonJS module already evaluated from the clone, and nothing else.
const NODE_MODULE: &str = "export function createRequire() { return (p) => { \
    const k = String(p).split('/').pop(); \
    if (!(k in globalThis.__cjs)) throw new Error('require(' + p + ') is not available'); \
    return globalThis.__cjs[k]; }; }";

const ENTRY: &str = "import * as cur from 'workwork:curriculum';
import { buildPack, buildVectors } from 'suite:build';
const naming = globalThis.__cjs['shull_name.cjs'];
const read = (p) => { if (!(p in globalThis.__files)) throw new Error('not loaded: ' + p); return globalThis.__files[p]; };
const secs = globalThis.__committedSecs;
const pack = buildPack({ cur, naming, read, commit: globalThis.__commit,
  committedAt: secs ? new Date(secs * 1000).toISOString() : '' });
globalThis.__pack = JSON.stringify(pack);
globalThis.__vectors = JSON.stringify(buildVectors(pack, naming));";

fn run_js(
    files: serde_json::Map<String, serde_json::Value>,
    commit: &str,
    committed_secs: i64,
) -> Result<(String, String), String> {
    let loader = Rc::new(Loader::default());
    let mut ctx = Context::builder()
        .module_loader(loader.clone())
        .build()
        .map_err(|e| e.to_string())?;
    ctx.runtime_limits_mut().set_loop_iteration_limit(1_000_000);
    ctx.runtime_limits_mut().set_recursion_limit(10_000);

    let src = |f: &str| files[f].as_str().unwrap_or_default().to_string();
    let cjs = src("templates/shull_name.cjs");
    let curriculum = src("app/curriculum.mjs");
    let setup = format!(
        "globalThis.__files = {}; globalThis.__commit = {}; globalThis.__committedSecs = {committed_secs}; \
         globalThis.__cjs = {{}};\n(function () {{ const module = {{ exports: {{}} }}; const exports = module.exports;\n{cjs}\n;\
         globalThis.__cjs['shull_name.cjs'] = module.exports; }})();",
        serde_json::Value::Object(files),
        serde_json::Value::String(commit.into()),
    );
    let msg = |what: &str, e: boa_engine::JsError, ctx: &mut Context| {
        let detail = e
            .try_native(ctx)
            .map(|n| n.message().to_string())
            .unwrap_or_else(|_| e.to_string());
        format!("{what}: {detail}")
    };
    ctx.eval(Source::from_bytes(&setup))
        .map_err(|e| msg("templates/shull_name.cjs failed", e, &mut ctx))?;

    let add = |name: &str, code: &str, file: &str, ctx: &mut Context| -> Result<(), String> {
        let m = Module::parse(Source::from_bytes(code), None, ctx)
            .map_err(|e| msg(&format!("{file} has a syntax error"), e, ctx))?;
        loader.0.borrow_mut().insert(name.into(), m);
        Ok(())
    };
    add("node:module", NODE_MODULE, "node:module", &mut ctx)?;
    add(
        "workwork:curriculum",
        &curriculum,
        "app/curriculum.mjs",
        &mut ctx,
    )?;
    add("suite:build", BUILD_MJS, "build.mjs", &mut ctx)?;

    // curriculum.mjs imports from "node:module" and nothing else; build.mjs is imported by the entry.
    let entry = Module::parse(Source::from_bytes(ENTRY), None, &mut ctx)
        .map_err(|e| msg("entry", e, &mut ctx))?;
    let promise = entry.load_link_evaluate(&mut ctx);
    ctx.run_jobs()
        .map_err(|e| msg("WorkWork's curriculum code failed", e, &mut ctx))?;
    match promise.state() {
        PromiseState::Fulfilled(_) => {}
        PromiseState::Rejected(v) => {
            let e = boa_engine::JsError::from_opaque(v);
            return Err(msg("WorkWork's curriculum code failed", e, &mut ctx));
        }
        PromiseState::Pending => return Err("WorkWork's curriculum code didn't finish.".into()),
    }
    let get = |k, ctx: &mut Context| -> Result<String, String> {
        let v = ctx.global_object().get(k, ctx).map_err(|e| e.to_string())?;
        Ok(v.to_string(ctx)
            .map_err(|e| e.to_string())?
            .to_std_string_escaped())
    };
    Ok((
        get(js_string!("__pack"), &mut ctx)?,
        get(js_string!("__vectors"), &mut ctx)?,
    ))
}

#[cfg(test)]
mod tests;
