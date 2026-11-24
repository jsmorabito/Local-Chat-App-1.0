fn main() {
    link_clang_runtime();
    tauri_build::build()
}

/// The speech engine's Metal code checks the OS version, which needs a helper from clang's own
/// runtime library. Some toolchains (such as GitHub's macOS runners) don't link it on their own,
/// which fails the build with "undefined symbol ___isPlatformVersionAtLeast".
fn link_clang_runtime() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let Ok(out) = std::process::Command::new("clang")
        .arg("--print-resource-dir")
        .output()
    else {
        return;
    };
    let dir = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let lib = std::path::Path::new(&dir).join("lib").join("darwin");
    if out.status.success() && lib.join("libclang_rt.osx.a").is_file() {
        println!("cargo:rustc-link-search={}", lib.display());
        println!("cargo:rustc-link-lib=static=clang_rt.osx");
    }
}
