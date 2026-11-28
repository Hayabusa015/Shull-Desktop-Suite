fn main() {
    // Windows: the Common-Controls v6 manifest is embedded by the linker for every target, not by
    // Tauri's resource file (which only reaches the app binary). Without it the unit-test binary,
    // which links Tauri, fails to start (STATUS_ENTRYPOINT_NOT_FOUND). Same manifest as Tauri's.
    let mut attrs = tauri_build::Attributes::new();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        attrs =
            attrs.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            let manifest = std::env::current_dir()
                .unwrap()
                .join("windows-app-manifest.xml");
            println!("cargo:rerun-if-changed={}", manifest.display());
            println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
            println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
            println!("cargo:rustc-link-arg=/WX");
        }
    }
    tauri_build::try_build(attrs).expect("tauri build script");
}
