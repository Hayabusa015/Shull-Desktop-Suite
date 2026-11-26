//! Deterministic classification. Phase 1 holds the naming grammar and the WorkWork rule pack;
//! the rules engine and filename parser arrive in Phase 2 (ADR-0003).
pub mod naming;
pub mod rule_pack;

pub use naming::{document_name, NameError, NameInput};
pub use rule_pack::{RulePack, RulePackInfo};
