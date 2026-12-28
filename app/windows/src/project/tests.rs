use super::*;
use std::fs;

struct Sandbox(PathBuf);
impl Sandbox {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("Lume ação {}", unique().unwrap()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }

    fn act(&self, action: Value, approve: impl FnOnce(&str) -> bool) -> Result<Value> {
        dispatch(&self.0, &action.to_string(), approve)
    }
}
impl Drop for Sandbox {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn create_then_replace_once_with_exact_backup() {
    let tmp = Sandbox::new();
    let path = "ação.rs";
    let body = "let número = 4;\r\n";
    let action = json!({"op":"create","path":path,"after":body});
    tmp.act(action.clone(), |prompt| {
        prompt.contains(path) && prompt.contains("número")
    })
    .unwrap();
    assert!(tmp.act(action, |_| panic!()).is_err());
    let result = tmp
        .act(
            json!({"op":"replace","path":path,"before":"4","after":"42"}),
            |_| true,
        )
        .unwrap();
    assert_eq!(result["ok"], true, "{result}");
    assert!(Path::new(result["backup"].as_str().unwrap()).is_relative());
    assert_eq!(
        fs::read_to_string(tmp.0.join(path)).unwrap(),
        body.replace('4', "42")
    );
    assert_eq!(
        fs::read_to_string(tmp.0.join(result["backup"].as_str().unwrap())).unwrap(),
        body
    );
    assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 2);
}

#[test]
fn confirmation_is_required_and_changes_during_prompt_abort() {
    let tmp = Sandbox::new();
    let file = tmp.0.join("test.ts");
    let action = json!({"op":"create","path":"test.ts","after":"one"});
    assert!(tmp.act(action.clone(), |_| false).is_err());
    assert!(!file.exists());
    assert_eq!(
        tmp.act(action, |_| {
            fs::write(&file, "someone").unwrap();
            true
        }),
        Err(STALE)
    );
    let replace = json!({"op":"replace","path":"test.ts","before":"one","after":"two"});
    assert_eq!(
        tmp.act(replace, |_| {
            fs::write(&file, "anyone").unwrap();
            true
        }),
        Err(STALE)
    );
    assert_eq!(fs::read_to_string(file).unwrap(), "anyone");
    assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 1);
}

#[test]
fn invalid_or_ambiguous_text_cannot_be_approved() {
    let tmp = Sandbox::new();
    let file = tmp.0.join("a.js");
    for content in [
        b"aaa".to_vec(),
        b"bb".to_vec(),
        vec![255],
        vec![0],
        vec![b'x'; MAX_FILE + 1],
    ] {
        fs::write(&file, &content).unwrap();
        assert!(
            tmp.act(
                json!({"op":"replace","path":"a.js","before":"aa","after":"z"}),
                |_| panic!()
            )
            .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), content);
    }
    for text in [
        "a\0b",
        "a\u{202e}b",
        "a\rb",
        &"x".repeat(1801),
        &"\n".repeat(28),
    ] {
        assert!(
            tmp.act(
                json!({"op":"create","path":"b.js","after":text}),
                |_| panic!()
            )
            .is_err()
        );
    }
}

#[test]
fn rejects_escape_devices_case_aliases_and_hard_links() {
    let tmp = Sandbox::new();
    let file = tmp.0.join("main.rs");
    fs::write(&file, "abc").unwrap();
    fs::create_dir(tmp.0.join("src")).unwrap();
    for path in [
        "../evil.js",
        r"a\b.js",
        r"\\server\share\x.js",
        "C:/x.js",
        "/x.js",
        "a//b.js",
        "./b.js",
        "a:/b.js",
        "src /b.js",
        "main.rs:stream.js",
        "NUL.txt",
        "com¹.js",
        "aux .txt",
        ".git/hooks/test.js",
        "MAIN~1.RS",
        "SRC/b.js",
        "run.exe",
        "a\u{202e}.js",
    ] {
        assert!(
            tmp.act(json!({"op":"create","path":path,"after":"x"}), |_| panic!(
                "{path}"
            ))
            .is_err()
        );
    }
    let replace = |name| {
        tmp.act(
            json!({"op":"replace","path":name,"before":"a","after":"x"}),
            |_| panic!(),
        )
    };
    assert!(replace("MAIN.rs").is_err());
    fs::hard_link(&file, tmp.0.join("hard.rs")).unwrap();
    assert!(replace("main.rs").is_err());
}

#[test]
fn directory_junction_cannot_escape_the_project() {
    let tmp = Sandbox::new();
    let outside = Sandbox::new();
    let alias = tmp.0.join("junction");
    let node = PathBuf::from(std::env::var_os("ProgramFiles").unwrap()).join(r"nodejs\node.exe");
    let status = std::process::Command::new(node)
        .arg("-e")
        .arg("require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')")
        .arg(&outside.0)
        .arg(&alias)
        .status()
        .unwrap();
    assert!(status.success());
    let attempt = tmp.act(
        json!({"op":"create","path":"junction/escape.rs","after":"x"}),
        |_| panic!(),
    );
    assert_eq!(attempt, Err(UNSAFE_PATH));
    assert!(!outside.0.join("escape.rs").exists());
    fs::remove_dir(alias).unwrap();
}

#[test]
fn cargo_and_git_execute_from_the_project_root() {
    let tmp = Sandbox::new();
    fs::write(tmp.0.join("Cargo.toml"),"[package]\nname=\"fixture\"\nversion=\"0.1.0\"\nedition=\"2021\"\n[lib]\npath=\"lib.rs\"\ndoctest=false\n").unwrap();
    fs::write(
        tmp.0.join("Cargo.lock"),
        "version = 4\n[[package]]\nname = \"fixture\"\nversion = \"0.1.0\"\n",
    )
    .unwrap();
    fs::write(
        tmp.0.join("lib.rs"),
        "#[test] fn fixture_works() {assert_eq!(1+1,2);}",
    )
    .unwrap();
    for profile in ["cargo-check", "cargo-test"] {
        let result = tmp
            .act(json!({"op":"run","profile":profile}), |_| true)
            .unwrap();
        assert_eq!(result["ok"], true, "{result}");
        if profile == "cargo-test" {
            assert!(result["output"].as_str().unwrap().contains("fixture_works"))
        }
    }
    fs::create_dir_all(tmp.0.join(".git/refs/heads")).unwrap();
    fs::create_dir_all(tmp.0.join(".git/objects")).unwrap();
    fs::write(tmp.0.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    let result = tmp
        .act(json!({"op":"run","profile":"git-status"}), |_| true)
        .unwrap();
    assert_eq!(result["ok"], true, "{result}");
    assert!(result["output"].as_str().unwrap().contains("?? lib.rs"));
}

#[test]
fn strict_protocol_no_extra_arguments_unknown_profiles_or_root() {
    let tmp = Sandbox::new();
    fs::write(tmp.0.join("package.json"), "{}").unwrap();
    for input in [
        r#"{"op":"run","profile":"node-test","args":["x"]}"#,
        r#"{"op":"run","profile":"cmd"}"#,
        r#"{"op":"run","profile":"node-test","root":"C:"}"#,
        r#"{"op":"run","profile":"node-test","profile":"git-status"}"#,
        r#"{"op":"create","path":"a.rs","before":"value","after":"ok"}"#,
    ] {
        assert!(dispatch(&tmp.0, input, |_| panic!()).is_err());
    }
    assert!(
        dispatch(
            Path::new("relative"),
            r#"{"op":"create","path":"a.rs","after":"ok"}"#,
            |_| panic!()
        )
        .is_err()
    );
}

#[test]
fn ffi_rejects_invalid_utf8_and_nulls() {
    for root in [std::ptr::null(), c"invalid".as_ptr()] {
        // SAFETY: both C strings remain alive for the call and never reach the dialog.
        unsafe {
            let ret = lume_project_action(root, c"\xff".as_ptr(), std::ptr::null_mut());
            assert!(!ret.is_null());
            let reply: Value = serde_json::from_slice(CStr::from_ptr(ret).to_bytes()).unwrap();
            assert_eq!(reply["ok"], false);
            lume_project_free(ret);
            lume_project_free(std::ptr::null_mut());
        }
    }
}

#[test]
fn node_profile_executes_only_after_consent_and_bounds_output() {
    let tmp = Sandbox::new();
    fs::write(tmp.0.join("package.json"), "{}").unwrap();
    fs::write(
        tmp.0.join("a.test.js"),
        r#"
        const fs = require('node:fs');
        fs.writeFileSync('ran', 'yes');
        console.log("x".repeat(50000));
        process.exitCode = 2;
    "#,
    )
    .unwrap();
    let action = json!({"op":"run","profile":"node-test"});
    assert_eq!(
        tmp.act(action.clone(), |prompt| {
            assert!(prompt.contains("node.exe") && prompt.contains("--test"));
            false
        }),
        Err(CANCEL)
    );
    assert!(!tmp.0.join("ran").exists());
    let result = tmp.act(action, |_| true).unwrap();
    assert_eq!(result["ok"], false, "{result}");
    assert_ne!(result["exitCode"], 0);
    assert_eq!(result["truncated"], true);
    assert_eq!(result["output"].as_str().unwrap().len(), 24 * 1024);
    assert_eq!(fs::read_to_string(tmp.0.join("ran")).unwrap(), "yes");
}

#[test]
fn npm_profiles_use_installed_cli_and_current_project() {
    let tmp = Sandbox::new();
    fs::write(
        tmp.0.join("package.json"),
        r#"{"name":"lume-fixture","scripts":{"build":"node a.js","test":"node a.js"}}"#,
    )
    .unwrap();
    fs::write(tmp.0.join("a.js"), "console.log('fixture-ok')").unwrap();
    for profile in ["npm-test", "npm-build"] {
        let result = tmp
            .act(json!({"op":"run","profile":profile}), |_| true)
            .unwrap();
        assert_eq!(result["ok"], true, "{result}");
        assert_eq!(result["exitCode"], 0);
        assert!(result["output"].as_str().unwrap().contains("fixture-ok"));
    }
}

#[test]
fn silent_descendant_is_stopped_on_timeout() {
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
    };
    let tmp = Sandbox::new();
    fs::write(tmp.0.join("child.js"), "setInterval(()=>{},10000);").unwrap();
    fs::write(tmp.0.join("parent.js"),r#"
        const child = require('node:child_process').spawn(process.execPath, ['child.js'],{stdio:'inherit'});
        console.log(child.pid);
    "#).unwrap();
    let node = PathBuf::from(std::env::var_os("ProgramFiles").unwrap()).join(r"nodejs\node.exe");
    let result = commands::execute(
        &tmp.0,
        &node,
        "node.exe parent.js",
        std::time::Duration::from_secs(2),
    )
    .unwrap();
    assert_eq!(result["ok"], false);
    assert!(result["exitCode"].is_null());
    let pid = result["output"].as_str().unwrap().trim().parse().unwrap();
    // SAFETY: OpenProcess returns null or one owned waitable handle.
    unsafe {
        let raw = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if !raw.is_null() {
            let child = OwnedHandle::from_raw_handle(raw);
            assert_eq!(
                WaitForSingleObject(child.as_raw_handle(), 2000),
                windows_sys::Win32::Foundation::WAIT_OBJECT_0
            );
        } else {
            assert_eq!(
                windows_sys::Win32::Foundation::GetLastError(),
                windows_sys::Win32::Foundation::ERROR_INVALID_PARAMETER
            );
        }
    }
}
