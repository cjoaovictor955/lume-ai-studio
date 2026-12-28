//! The renderer can request a version but cannot select an executable or URL.
use super::*;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{os::windows::fs::OpenOptionsExt, sync::Mutex, time::Duration};

const REPO: &str = "cjoaovictor955/lume-ai-studio";
const MAX: usize = 64 * 1024 * 1024;

unsafe extern "C" {
    fn lume_fetch(path: *const u16, buffer: *mut u8, cap: usize, owner: isize) -> usize;
}

fn fetch(path: &str, max: usize, owner: isize) -> Option<Vec<u8>> {
    let mut bytes = vec![0; max + 1];
    // SAFETY: synchronous read into the exclusive buffer, bounded by its length.
    let n = unsafe { lume_fetch(wide(path).as_ptr(), bytes.as_mut_ptr(), bytes.len(), owner) };
    if n == 0 || n > max {
        return None;
    }
    bytes.truncate(n);
    Some(bytes)
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<serde_json::Value>,
}

fn numeric(text: &str) -> Option<u64> {
    let parts = text.split('.').collect::<Vec<_>>();
    if parts.len() != 3 {
        return None;
    }
    let mut n = 0u64;
    for item in parts {
        let value = item.parse::<u16>().ok()?;
        if value.to_string() != item {
            return None;
        }
        n = (n << 16) | u64::from(value);
    }
    Some(n << 16)
}

struct Offer {
    path: String,
    hash: String,
    size: usize,
    version: u64,
}
fn offer(request: &str, json: &[u8], current: u64) -> Option<Offer> {
    let (next, hash) = request.split_once(':')?;
    let version = numeric(next)?;
    if version <= current || hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let release = serde_json::from_slice::<Release>(json).ok()?;
    if release.draft || release.prerelease || release.tag_name != format!("v{next}") {
        return None;
    }
    let mut candidates = release.assets.iter().filter(|a| a["name"] == "Lume.exe");
    let a = candidates.next()?;
    let path = format!("/{REPO}/releases/download/v{next}/Lume.exe");
    let size = usize::try_from(a["size"].as_u64()?).ok()?;
    if candidates.next().is_some()
        || a["state"] != "uploaded"
        || a["browser_download_url"] != format!("https://github.com{path}")
        || a["digest"] != format!("sha256:{hash}")
        || !(1..=MAX).contains(&size)
    {
        return None;
    }
    Some(Offer {
        path,
        hash: hash.into(),
        size,
        version,
    })
}

fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write;
    Sha256::digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}
fn valid(bytes: &[u8], expected: &Offer) -> bool {
    bytes.len() == expected.size && digest(bytes) == expected.hash
}

struct Package {
    request: String,
    portable: bool,
    path: PathBuf,
    lock: Option<fs::File>,
}
impl Drop for Package {
    fn drop(&mut self) {
        self.lock.take();
        if fs::remove_file(&self.path).is_ok()
            && let Some(dir) = self.path.parent()
        {
            let _ = fs::remove_dir(dir);
        }
    }
}
static READY: Mutex<Option<Package>> = Mutex::new(None);
static CLOSING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[unsafe(no_mangle)]
extern "C" fn lume_cancel_upgrade() {
    CLOSING.store(true, std::sync::atomic::Ordering::Release);
    if let Ok(mut slot) = READY.try_lock() {
        slot.take();
    }
}

fn stage(dir: &Path, request: &str, bytes: &[u8], offer: &Offer) -> Option<Package> {
    use std::io::Write;
    if !valid(bytes, offer) {
        return None;
    }
    let folder = dir.join(format!(".lume-update-{}", process::id()));
    fs::create_dir(&folder).ok()?;
    let path = folder.join("Lume.exe");
    let mut item = Package {
        request: request.into(),
        portable: false,
        path,
        lock: None,
    };
    let mut out = match fs::File::create_new(&item.path) {
        Ok(f) => f,
        Err(_) => {
            item.path.clear();
            return None;
        }
    };
    out.write_all(bytes).ok()?;
    out.sync_all().ok()?;
    drop(out);
    // Deny writes and deletion while verifying the actual file and launching.
    let file = fs::File::options()
        .read(true)
        .share_mode(1)
        .open(&item.path)
        .ok()?;
    if file.metadata().ok()?.len() != offer.size as u64
        || !ordinary(&item.path).ok()?
        || !valid(&fs::read(&item.path).ok()?, offer)
        || version(&item.path) != offer.version
    {
        return None;
    }
    item.lock = Some(file);
    Some(item)
}

fn prepare(request: &str, owner: isize) -> Option<i32> {
    let dir = folder(0).ok()?.join(r"Programs\Lume");
    let source = env::current_exe().ok()?;
    let portable = source != dir.join("Lume.exe");
    if portable {
        fs::create_dir_all(&dir).ok()?;
    }
    if fs::symlink_metadata(&dir).ok()?.file_attributes() & 0x400 != 0 {
        return None;
    }
    if READY
        .try_lock()
        .ok()?
        .as_ref()
        .is_some_and(|p| p.request == request)
    {
        return Some(if portable { 2 } else { 1 });
    }
    let json = fetch(&format!("/repos/{REPO}/releases/latest"), 1024 * 1024, 0)?;
    let target = offer(request, &json, numeric(env!("CARGO_PKG_VERSION"))?)?;
    let bytes = fetch(&target.path, target.size, owner)?;
    let mut slot = READY.try_lock().ok()?;
    if CLOSING.load(std::sync::atomic::Ordering::Acquire) {
        return None;
    }
    slot.take();
    let mut package = stage(&dir, request, &bytes, &target)?;
    package.portable = portable;
    *slot = Some(package);
    drop(slot);
    if CLOSING.load(std::sync::atomic::Ordering::Acquire) {
        lume_cancel_upgrade();
        return None;
    }
    Some(if portable { 2 } else { 1 })
}

fn launch_mode(portable: bool, restart: bool) -> Option<&'static str> {
    match (portable, restart) {
        (true, false) => None,
        (true, true) => Some("--setup"),
        (false, false) => Some("--update-on-exit"),
        (false, true) => Some("--finish-update"),
    }
}

fn handoff(request: Option<&str>) -> Option<i32> {
    let mut slot = READY.try_lock().ok()?;
    let item = slot.as_ref()?;
    if request.is_some_and(|value| item.request != value) {
        return None;
    }
    Command::new(&item.path)
        .arg(launch_mode(item.portable, request.is_some())?)
        .current_dir(item.path.parent()?)
        .spawn()
        .ok()?;
    // The child owns the staging file until the installed process can clean it.
    if let Some(mut handed) = slot.take() {
        handed.lock.take();
        handed.path.clear();
    }
    Some(1)
}

#[unsafe(no_mangle)]
extern "C" fn lume_upgrade_on_close() {
    let _ = std::panic::catch_unwind(|| handoff(None));
}

#[unsafe(no_mangle)]
unsafe extern "C" fn lume_upgrade(data: *const u8, len: usize, owner: isize, apply: i32) -> i32 {
    std::panic::catch_unwind(|| {
        if len == 0 || len > 96 || data.is_null() {
            return None;
        }
        // SAFETY: C++ passes a live ASCII string for the duration of the call.
        let request = std::str::from_utf8(unsafe { std::slice::from_raw_parts(data, len) }).ok()?;
        if apply == 0 {
            prepare(request, owner)
        } else {
            handoff(Some(request))
        }
    })
    .ok()
    .flatten()
    .unwrap_or_default()
}

fn apply(source: &Path, dest: &Path) -> io::Result<u32> {
    let dir = dest
        .parent()
        .ok_or_else(|| io::Error::other("Sem destino."))?;
    let id = source
        .parent()
        .and_then(Path::file_name)
        .and_then(OsStr::to_str)
        .and_then(|s| s.strip_prefix(".lume-update-"))
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| io::Error::other("Origem de atualização inválida."))?;
    if source != dir.join(format!(".lume-update-{id}")).join("Lume.exe")
        || !ordinary(dest)?
        || version(dest) == 0
        || version(dest) > version(source)
    {
        return Err(io::Error::other(
            "A instalação mudou. Baixe a versão atual.",
        ));
    }
    replace_when_free(source, dest)?;
    Ok(id)
}

pub(super) fn replace_when_free(source: &Path, dest: &Path) -> io::Result<()> {
    for attempt in 0..41 {
        match install(source, dest) {
            Ok(()) => break,
            Err(e) if attempt < 40 && matches!(e.raw_os_error(), Some(5 | 32 | 33)) => {
                std::thread::sleep(Duration::from_millis(250))
            }
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

pub(super) fn finish(source: &Path, dest: &Path) -> io::Result<()> {
    let id = apply(source, dest)?;
    Command::new(dest)
        .arg(format!("--updated={id}"))
        .current_dir(
            dest.parent()
                .ok_or_else(|| io::Error::other("Sem destino."))?,
        )
        .spawn()?;
    Ok(())
}
pub(super) fn cleanup(source: &Path, id: u32) {
    let Some(dir) = source.parent() else { return };
    let temp = dir.join(format!(".lume-update-{id}"));
    let file = temp.join("Lume.exe");
    if fs::symlink_metadata(&temp).is_ok_and(|m| m.file_attributes() & 0x400 == 0)
        && ordinary(&file).unwrap_or(false)
        && equal_files(&file, source).unwrap_or(false)
    {
        for _ in 0..10 {
            if fs::remove_file(&file).is_ok() {
                let _ = fs::remove_dir(&temp);
                break;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    }
}

// After an update on exit there is deliberately no relaunch. Only reclaim
// our numbered staging folders containing an exact copy of this installed EXE.
pub(super) fn cleanup_previous(source: &Path) {
    let Some(dir) = source.parent() else { return };
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if let Some(id) = name
            .to_str()
            .and_then(|s| s.strip_prefix(".lume-update-"))
            .and_then(|s| s.parse::<u32>().ok())
        {
            cleanup(source, id);
        }
    }
}

pub(super) fn smoke(source: &Path, root: &Path) -> io::Result<()> {
    let bytes = fs::read(source)?;
    let tag = env!("CARGO_PKG_VERSION");
    let hash = digest(&bytes);
    let request = format!("{tag}:{hash}");
    let asset = serde_json::json!({"name":"Lume.exe","size":bytes.len(),"state":"uploaded","digest":format!("sha256:{hash}"),
        "browser_download_url":format!("https://github.com/{REPO}/releases/download/v{tag}/Lume.exe")});
    let mut json = serde_json::json!({"tag_name":format!("v{tag}"),"draft":false,"prerelease":false,"assets":[asset.clone()]});
    let release = json.to_string();
    let problem = || io::Error::other("Falha no teste de atualização.");
    let target = offer(&request, release.as_bytes(), 0).ok_or_else(problem)?;
    if offer(&request, release.as_bytes(), version(source)).is_some()
        || offer(&format!("{tag}:{}", "0".repeat(64)), release.as_bytes(), 0).is_some()
        || valid(&bytes[1..], &target)
        || handoff(Some(&request)).is_some()
        || handoff(None).is_some()
        || launch_mode(true, false).is_some()
        || launch_mode(true, true) != Some("--setup")
        || launch_mode(false, false) != Some("--update-on-exit")
        || launch_mode(false, true) != Some("--finish-update")
    {
        return Err(problem());
    }
    json["assets"]
        .as_array_mut()
        .ok_or_else(problem)?
        .push(asset);
    if offer(&request, json.to_string().as_bytes(), 0).is_some() {
        return Err(problem());
    }
    let mut item = stage(root, &request, &bytes, &target).ok_or_else(problem)?;
    if fs::File::options().write(true).open(&item.path).is_ok() {
        return Err(problem());
    }
    // Exercise the same swap as a live upgrade. Hold a Windows read lock
    // briefly to reproduce the previous process taking time to exit.
    let prior = root.join("Lume.exe");
    let mut different = bytes.clone();
    different.push(0);
    fs::write(&prior, &different)?;
    if active(&prior, false)? || active(&prior, true)? {
        return Err(problem());
    }
    let hold = fs::File::options().read(true).share_mode(1).open(&prior)?;
    let unlock = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(350));
        drop(hold)
    });
    let id = apply(&item.path, &prior)?;
    unlock.join().map_err(|_| problem())?;
    if id != process::id() || !equal_files(&prior, source)? {
        return Err(problem());
    }
    item.lock.take();
    cleanup_previous(&prior);
    if item.path.exists() || !prior.exists() {
        return Err(problem());
    }
    drop(item);
    fs::remove_file(prior)?;
    Ok(())
}
