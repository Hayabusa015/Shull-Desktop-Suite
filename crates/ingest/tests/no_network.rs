//! Acceptance test 18 (normal file management uses zero AI tokens), enforced structurally: the crates
//! that organise files cannot reach an HTTP client at all. Tauri's runtime links one for its own use;
//! that is outside these crates. `drive-api` (Phase 4, Google Drive API) is the one intended network
//! user and is deliberately not in this list; its hosts are pinned by its own tests.

use std::collections::{HashMap, HashSet, VecDeque};

const CORE: &[&str] = &[
    "ingest",
    "classify",
    "file-registry",
    "settings",
    "drive-provider",
];
const NETWORK: &[&str] = &[
    "reqwest",
    "hyper",
    "ureq",
    "isahc",
    "surf",
    "attohttpc",
    "curl",
    "h2",
    "tokio-tungstenite",
    "async-openai",
    "anthropic",
];

fn lock_graph() -> HashMap<String, Vec<String>> {
    let lock =
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../Cargo.lock")).unwrap();
    let mut g = HashMap::new();
    for pkg in lock.split("[[package]]").skip(1) {
        let name = pkg
            .lines()
            .find_map(|l| l.strip_prefix("name = \""))
            .map(|s| s.trim_end_matches('"').to_string())
            .unwrap();
        let deps: Vec<String> = match pkg.find("dependencies = [") {
            Some(i) => pkg[i..]
                .split(']')
                .next()
                .unwrap()
                .lines()
                .skip(1)
                .filter_map(|l| l.trim().strip_prefix('"'))
                .map(|d| d.split([' ', '"']).next().unwrap().to_string())
                .collect(),
            None => vec![],
        };
        g.entry(name).or_insert_with(Vec::new).extend(deps);
    }
    g
}

#[test]
fn core_crates_have_no_http_client_or_ai_sdk_in_their_dependency_graph() {
    let g = lock_graph();
    for root in CORE {
        assert!(g.contains_key(*root), "{root} missing from Cargo.lock");
        let (mut seen, mut q) = (HashSet::new(), VecDeque::from([root.to_string()]));
        while let Some(n) = q.pop_front() {
            if !seen.insert(n.clone()) {
                continue;
            }
            assert!(
                !NETWORK.contains(&n.as_str()),
                "{root} depends (transitively) on network crate {n}"
            );
            q.extend(g.get(&n).cloned().unwrap_or_default());
        }
    }
}
