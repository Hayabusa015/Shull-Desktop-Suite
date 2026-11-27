//! Files that are never processed: in-progress downloads, Office lock files, OS clutter.

pub fn is_ignored(name: &str) -> bool {
    let l = name.to_lowercase();
    l.starts_with('.')
        || file_registry::library::ignored_system_file(name)
        || l.starts_with(".~lock.")
        || [
            ".download",
            ".opdownload",
            ".partial",
            ".crswap",
            ".!ut",
            ".aria2",
            ".lnk",
            ".url",
            ".ini",
        ]
        .iter()
        .any(|s| l.ends_with(s))
}

#[cfg(test)]
mod tests {
    #[test]
    fn temp_and_lock_files_are_ignored() {
        for n in [
            "a.crdownload",
            "b.part",
            "~$Report.docx",
            ".~lock.x.odt#",
            "x.tmp",
            "desktop.ini",
            "Thumbs.db",
            "y.partial",
            "z.download",
            ".hidden",
        ] {
            assert!(super::is_ignored(n), "{n}");
        }
        for n in ["1.3 Lab.pdf", "notes.docx", "photo.PNG"] {
            assert!(!super::is_ignored(n), "{n}");
        }
    }
}
