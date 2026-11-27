//! Deterministic classification (ADR-0003): the WorkWork naming grammar, the rule pack, a filename
//! parser and an evidence-based classifier. No AI, no network.
pub mod engine;
pub mod naming;
pub mod parse;
pub mod rule_pack;

pub use naming::{document_name, NameError, NameInput};
pub use engine::{classify, Classification, Evidence, FileFacts, Status, Thresholds};
pub use parse::{parse_name, NameScope, ParsedName};
pub use rule_pack::{RulePack, RulePackInfo};
