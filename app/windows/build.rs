use std::env;
use std::path::PathBuf;

fn main() {
    // link.mjs passes the same paths to rustc on every build. Without explicit
    // dependencies Cargo can reuse an executable containing yesterday's UI.
    if env::var_os("CARGO_FEATURE_WEBVIEW").is_some() {
        for input in ["install.obj", "windows.obj", "assets.obj", "icon.res"] {
            println!("cargo::rerun-if-changed=../../.cache/app/{input}");
        }
        println!("cargo::rerun-if-env-changed=WEBVIEW2");
        if let Some(root) = env::var_os("WEBVIEW2") {
            let loader = PathBuf::from(root).join("build/native/x64/WebView2LoaderStatic.lib");
            println!("cargo::rerun-if-changed={}", loader.display());
        }
    }
}
