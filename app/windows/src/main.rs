#![windows_subsystem = "windows"]

#[cfg(feature = "webview")]
unsafe extern "C" {
    fn lume_main(testing: i32) -> i32;
}

mod history;
#[cfg(feature = "webview")]
mod install;
#[cfg(all(windows, any(feature = "webview", test)))]
mod project;
mod switcher;

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

// Keep normal cancellation and errors distinct from a valid zero-based index.
const PICKED: i32 = 0x10000;
const SEARCH_MESSAGES: i32 = PICKED + history::MAX_ROWS as i32;
const LIMIT: usize = 24 * 1024 * 1024;

fn child(input: &str, test: bool) -> std::io::Result<i32> {
    let mut process = Command::new(std::env::current_exe()?)
        .arg(if test {
            "--switcher-smoke"
        } else {
            "--switcher"
        })
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(170);
    // Only the child's private pipe receives the visible labels. No command
    // line, file, clipboard, WebView profile or OAuth state is passed along.
    if let Some(mut pipe) = process.stdin.take()
        && let Err(e) = pipe.write_all(input.as_bytes())
    {
        let _ = process.kill();
        let _ = process.wait();
        return Err(e);
    }
    loop {
        if let Some(status) = process.try_wait()? {
            return Ok(match status.code() {
                Some(0) => -1,
                Some(SEARCH_MESSAGES) => -3,
                Some(n) if (PICKED..PICKED + history::MAX_ROWS as i32).contains(&n) => n - PICKED,
                _ => -2,
            });
        }
        if Instant::now() >= deadline {
            let _ = process.kill();
            process.wait()?;
            return Ok(-1);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// # Safety
/// C++ owns a contiguous UTF-16 message of count units through this call.
/// The function runs on a worker thread and never retains the pointer.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lume_switch(ptr: *const u16, count: usize, test: i32) -> i32 {
    if ptr.is_null() || count == 0 || count > LIMIT / 2 {
        return -2;
    }
    std::panic::catch_unwind(|| {
        // SAFETY: the C++ caller holds the immutable std::wstring for the call.
        let units = unsafe { std::slice::from_raw_parts(ptr, count) };
        let Ok(input) = String::from_utf16(units) else {
            return -2;
        };
        if input.len() > LIMIT {
            return -2;
        }
        child(&input, test != 0).unwrap_or(-2)
    })
    .unwrap_or(-2)
}

fn load() -> Option<history::History> {
    let mut input = Vec::new();
    std::io::stdin()
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut input)
        .ok()?;
    if input.len() > LIMIT {
        return None;
    }
    history::History::new(serde_json::from_slice(&input).ok()?)
}

fn main() {
    let mode = std::env::args_os().nth(1);
    let arg = mode.as_deref().and_then(|s| s.to_str()).unwrap_or("");
    if matches!(arg, "--switcher" | "--switcher-smoke") {
        let status = load()
            .map(|h| switcher::run(h, arg == "--switcher-smoke"))
            .unwrap_or(1);
        std::process::exit(status);
    }
    if arg == "--test-history" {
        let example = r#"{"language":"pt","rows":[{"title":"Início","active":true,"draft":false,"starred":false,"branch":false},{"title":"Revisão 🚀","active":false,"draft":false,"starred":true,"branch":true}]}"#;
        std::process::exit(if child(example, true).ok() == Some(1) {
            0
        } else {
            1
        });
    }
    #[cfg(feature = "webview")]
    if arg != "--self-test"
        && arg != "--portable"
        && let Some(code) = install::start(arg)
    {
        std::process::exit(code);
    }
    #[cfg(feature = "webview")]
    // SAFETY: this is the process entry point on the main thread. C++ owns COM.
    std::process::exit(unsafe { lume_main(i32::from(arg == "--self-test")) });
}
