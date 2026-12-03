//! Deterministic classification (ADR-0003): the WorkWork naming grammar, the rule pack, a filename
//! parser and an evidence-based classifier. No AI, no network.
pub mod engine;
pub mod naming;
pub mod parse;
pub mod rule_pack;

/// A compiled regular expression, built once per pattern and reused (compiling one per file name
/// made tracking a large library slow). `Regex` clones share the compiled program.
pub(crate) fn re(pattern: &str) -> regex::Regex {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<HashMap<String, regex::Regex>>> = OnceLock::new();
    let m = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut g = m.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(r) = g.get(pattern) {
        return r.clone();
    }
    let r = regex::Regex::new(pattern).expect("built-in pattern");
    g.insert(pattern.to_string(), r.clone());
    r
}

pub use engine::{classify, Classification, Evidence, FileFacts, Status, Thresholds};
pub use naming::{course_letter, document_name, NameError, NameInput};
pub use parse::{parse_name, NameScope, ParsedName};
pub use rule_pack::{RulePack, RulePackInfo, RulesOrigin};
