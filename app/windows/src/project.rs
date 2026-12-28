//! The only authority for the project root is the native folder picker.
//! Web content supplies one bounded proposal. Approval is never a JSON field.
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    ffi::{CStr, CString, OsStr, c_char},
    fs::{self, File},
    io::{Read, Write},
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf, Prefix},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::HWND,
    Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation},
    Storage::FileSystem::*,
    System::{
        Com::CoCreateGuid,
        Threading::{GetCurrentProcess, OpenProcessToken},
    },
    UI::WindowsAndMessaging::{IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO, MessageBoxW},
};

#[path = "project/commands.rs"]
mod commands;
#[cfg(test)]
#[path = "project/tests.rs"]
mod tests;

type Result<T> = std::result::Result<T, &'static str>;
const MAX_FILE: usize = 1024 * 1024;
const UNSAFE_PATH: &str = "Use um arquivo de texto em uma pasta local, sem atalhos ou vínculos, com a grafia exata do caminho.";
const INVALID: &str = "Proposta inválida ou operação não permitida.";
const CANCEL: &str = "Ação cancelada.";
const STALE: &str = "O arquivo mudou ou está ocupado. Revise a proposta antes de tentar novamente.";

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    Create {
        path: String,
        after: String,
    },
    Replace {
        path: String,
        before: String,
        after: String,
    },
    Run {
        profile: commands::Profile,
    },
}

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain([0]).collect()
}

fn unique() -> Result<String> {
    let mut id = windows_sys::core::GUID::default();
    // SAFETY: CoCreateGuid initializes one GUID and retains no pointer.
    if unsafe { CoCreateGuid(&mut id) } != 0 {
        return Err("Falha ao reservar nome temporário.");
    }
    Ok(format!(
        "{:08x}{:04x}{:04x}{:016x}",
        id.data1,
        id.data2,
        id.data3,
        u64::from_be_bytes(id.data4)
    ))
}

fn ordinary_user() -> bool {
    let mut token = null_mut();
    let mut elevation = TOKEN_ELEVATION::default();
    let mut size = 0;
    // SAFETY: successful OpenProcessToken transfers ownership. The bounded
    // output buffer matches TokenElevation. Any query failure denies the action.
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let token = OwnedHandle::from_raw_handle(token);
        GetTokenInformation(
            token.as_raw_handle(),
            TokenElevation,
            (&raw mut elevation).cast(),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        ) != 0
            && elevation.TokenIsElevated == 0
    }
}

fn invisible(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}'|'\u{61c}'|'\u{200b}'..='\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}')
}

fn validate_path(path: &str) -> Result<()> {
    if path.encode_utf16().count() > 220 || path.split('/').count() > 32 {
        return Err(UNSAFE_PATH);
    }
    for part in path.split('/') {
        let name = part.to_lowercase();
        let stem = name.split('.').next().unwrap_or("").trim_end();
        if part.is_empty()
            || part.trim() != part
            || part.starts_with('.')
            || part.ends_with('.')
            || part.contains(['\\', ':', '<', '>', '|', '?', '*', '"', '~'])
            || part.chars().any(invisible)
            || matches!(
                stem,
                "con"
                    | "prn"
                    | "aux"
                    | "nul"
                    | "conin$"
                    | "conout$"
                    | "node_modules"
                    | "credentials"
                    | "secrets"
                    | "desktop"
                    | "autorun"
            )
            || stem
                .strip_prefix("com")
                .or_else(|| stem.strip_prefix("lpt"))
                .is_some_and(|s| {
                    matches!(
                        s,
                        "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                    )
                })
        {
            return Err(UNSAFE_PATH);
        }
    }
    let ext = Path::new(path)
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "txt"
            | "md"
            | "mdx"
            | "csv"
            | "json"
            | "jsonc"
            | "toml"
            | "yaml"
            | "yml"
            | "xml"
            | "html"
            | "htm"
            | "css"
            | "scss"
            | "sass"
            | "less"
            | "vue"
            | "svelte"
            | "astro"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "ts"
            | "tsx"
            | "mts"
            | "cts"
            | "rs"
            | "py"
            | "rb"
            | "java"
            | "kt"
            | "go"
            | "c"
            | "h"
            | "cpp"
            | "cc"
            | "hpp"
            | "cs"
            | "swift"
            | "lua"
            | "luau"
            | "gd"
            | "php"
            | "sql"
            | "dart"
            | "zig"
            | "ex"
            | "exs"
    ) {
        return Err("Extensão não permitida. Escolha um arquivo de texto ou código-fonte.");
    }
    Ok(())
}

// Pin each ancestor without FILE_SHARE_DELETE. Open reparse points themselves,
// never their targets. Comparing the normalized handle path rejects 8.3 aliases.
fn pin_dirs(dir: &Path) -> Result<Vec<File>> {
    let mut parts = dir.components();
    let (Some(Component::Prefix(prefix)), Some(Component::RootDir)) = (parts.next(), parts.next())
    else {
        return Err(UNSAFE_PATH);
    };
    let Prefix::Disk(drive) = prefix.kind() else {
        return Err(UNSAFE_PATH);
    };
    let mut path = PathBuf::from(format!("{}:\\", drive as char));
    // SAFETY: a NUL-terminated local drive root lives through the call. DRIVE_FIXED = 3.
    if unsafe { GetDriveTypeW(wide(&path).as_ptr()) } != 3 {
        return Err(UNSAFE_PATH);
    }
    let mut guards = Vec::new();
    for part in parts {
        let Component::Normal(name) = part else {
            return Err(UNSAFE_PATH);
        };
        path.push(name);
        let file = File::options()
            .read(true)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .open(&path)
            .map_err(|_| UNSAFE_PATH)?;
        check_handle(&file, &path, true)?;
        guards.push(file);
    }
    if guards.is_empty() || path.as_os_str() != dir.as_os_str() {
        return Err(UNSAFE_PATH);
    }
    Ok(guards)
}

fn check_handle(file: &File, path: &Path, directory: bool) -> Result<BY_HANDLE_FILE_INFORMATION> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let mut name = [0; 1024];
    // SAFETY: the borrowed handle is open, both buffers are writable and the
    // returned UTF-16 length is checked before slicing.
    let size = unsafe {
        if GetFileInformationByHandle(file.as_raw_handle(), &mut info) == 0 {
            return Err(UNSAFE_PATH);
        }
        GetFinalPathNameByHandleW(
            file.as_raw_handle(),
            name.as_mut_ptr(),
            name.len() as u32,
            FILE_NAME_NORMALIZED,
        )
    } as usize;
    let flags = info.dwFileAttributes;
    if size == 0
        || size >= name.len()
        || !name[..size]
            .iter()
            .copied()
            .eq(r"\\?\".encode_utf16().chain(path.as_os_str().encode_wide()))
        || flags & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || (flags & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
    {
        return Err(UNSAFE_PATH);
    }
    Ok(info)
}

#[derive(PartialEq)]
struct Snapshot {
    body: String,
    id: (u32, u32, u32),
    modified: (u32, u32),
}

fn read_snapshot(path: &Path) -> Result<(File, Snapshot)> {
    let file = File::options()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
        .open(path)
        .map_err(|_| STALE)?;
    let meta = check_handle(&file, path, false)?;
    if meta.nNumberOfLinks != 1
        || meta.dwFileAttributes
            & (FILE_ATTRIBUTE_READONLY
                | FILE_ATTRIBUTE_HIDDEN
                | FILE_ATTRIBUTE_SYSTEM
                | FILE_ATTRIBUTE_ENCRYPTED)
            != 0
    {
        return Err(UNSAFE_PATH);
    }
    let mut body = String::new();
    let msg = "Use texto UTF-8 de até 1 MiB, sem bytes nulos.";
    (&file)
        .take((MAX_FILE + 1) as u64)
        .read_to_string(&mut body)
        .map_err(|_| msg)?;
    if body.len() > MAX_FILE || body.contains('\0') {
        return Err(msg);
    }
    Ok((
        file,
        Snapshot {
            body,
            id: (
                meta.dwVolumeSerialNumber,
                meta.nFileIndexHigh,
                meta.nFileIndexLow,
            ),
            modified: (
                meta.ftLastWriteTime.dwHighDateTime,
                meta.ftLastWriteTime.dwLowDateTime,
            ),
        },
    ))
}

fn ensure_missing(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err("O destino já existe ou está inacessível. Nenhum arquivo foi criado."),
    }
}

fn edit(
    root: &Path,
    path: &str,
    before: Option<&str>,
    after: &str,
    approve: impl FnOnce(&str) -> bool,
) -> Result<Value> {
    validate_path(path)?;
    let texts = [before.unwrap_or_default(), after];
    if texts
        .iter()
        .map(|s| s.encode_utf16().count())
        .sum::<usize>()
        > 1800
        || texts
            .iter()
            .filter(|s| !s.is_empty())
            .map(|s| s.matches('\n').count() + 1)
            .sum::<usize>()
            > 28
        || texts.iter().any(|s| {
            s.replace("\r\n", "\n")
                .chars()
                .any(|c| !matches!(c, '\n' | '\t') && invisible(c))
        })
    {
        return Err("A edição deve ser visível e ter no máximo 1.800 unidades UTF-16 e 28 linhas.");
    }
    let target = root.join(path.replace('/', "\\"));
    let parent = target.parent().ok_or(UNSAFE_PATH)?;
    let _directories = pin_dirs(parent)?;
    let (original, content, prompt) = match before {
        Some(old) => {
            if old.is_empty() || old == after {
                return Err(INVALID);
            }
            let (_, snapshot) = read_snapshot(&target)?;
            let text = &snapshot.body;
            let err =
                "O trecho deve ocorrer exatamente uma vez, incluindo espaços e quebras de linha.";
            let start = text.find(old).ok_or(err)?;
            if text.rfind(old) != Some(start) {
                return Err(err);
            }
            let next = text.replacen(old, after, 1);
            if next.len() > MAX_FILE {
                return Err("O resultado ultrapassa 1 MiB.");
            }
            let line = text[..start].matches('\n').count() + 1;
            (
                Some(snapshot),
                next,
                format!(
                    "Substituir na linha {line} e guardar cópia do original\n\nAntes\n{old:?}\n\nDepois\n{after:?}"
                ),
            )
        }
        None => {
            ensure_missing(&target)?;
            (
                None,
                after.to_owned(),
                format!("Criar arquivo com este conteúdo\n\n{after:?}"),
            )
        }
    };
    if !approve(&format!("Arquivo\n{}\n\n{prompt}", target.display())) {
        return Err(CANCEL);
    }
    save(root, &target, content.as_bytes(), original)
}

// A failed rename may leave the stage behind. Never delete a file solely by
// name after releasing its handle, as another writer could have reused it.
fn remove_stage(path: &Path, expected: &BY_HANDLE_FILE_INFORMATION) -> Result<()> {
    let file = match File::options()
        .access_mode(DELETE | FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .share_mode(0)
        .open(path)
    {
        Ok(handle) => handle,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        _ => return Err(STALE),
    };
    let info = check_handle(&file, path, false)?;
    if info.dwVolumeSerialNumber != expected.dwVolumeSerialNumber
        || info.nFileIndexHigh != expected.nFileIndexHigh
        || info.nFileIndexLow != expected.nFileIndexLow
    {
        return Err(STALE);
    }
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: the exclusive handle has DELETE access. The information
    // class, structure and byte length match and are borrowed synchronously.
    if unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            (&raw const disposition).cast(),
            size_of_val(&disposition) as u32,
        )
    } == 0
    {
        return Err(STALE);
    }
    Ok(())
}

fn save(root: &Path, path: &Path, bytes: &[u8], original: Option<Snapshot>) -> Result<Value> {
    let temp = path.with_file_name(format!(".lume-{}.tmp", unique()?));
    let fail = "Não foi possível gravar o arquivo temporário.";
    let mut file = File::options()
        .write(true)
        .create_new(true)
        .share_mode(0)
        .open(&temp)
        .map_err(|_| fail)?;
    let stage = check_handle(&file, &temp, false)?;
    let result = (|| {
        file.write_all(bytes)
            .and_then(|()| file.sync_all())
            .map_err(|_| fail)?;
        drop(file);
        let dest = wide(path);
        let source = wide(&temp);
        if let Some(expected) = original {
            let backup = path.with_file_name(format!(".lume-{}.bak", unique()?));
            let relative = backup.strip_prefix(root).map_err(|_| UNSAFE_PATH)?;
            ensure_missing(&backup)?;
            // Keep writes excluded from the final content check through the
            // same-volume replacement. Windows moves the actual original into
            // the backup and preserves its ACL/streams on the new file.
            let (_guard, current) = read_snapshot(path)?;
            if current != expected {
                return Err(STALE);
            }
            // SAFETY: all three paths are live NUL-terminated strings.
            if unsafe {
                ReplaceFileW(
                    dest.as_ptr(),
                    source.as_ptr(),
                    wide(&backup).as_ptr(),
                    0,
                    null(),
                    null(),
                )
            } == 0
            {
                return if backup.exists() {
                    Ok(
                        json!({"ok":false,"message":"Falha na substituição. Confira a cópia do original antes de continuar.","backup":relative}),
                    )
                } else {
                    Err(STALE)
                };
            }
            if !matches!(read_snapshot(&backup), Ok((_,actual)) if actual.id == expected.id && actual.body == expected.body)
            {
                return Ok(
                    json!({"ok":false,"message":"O arquivo foi substituído, mas houve uma alteração concorrente. Confira a cópia.","backup":relative}),
                );
            }
            Ok(
                json!({"ok":true,"message":"Trecho substituído. Cópia do original salva.","backup":relative}),
            )
        } else {
            // SAFETY: no MOVEFILE_REPLACE_EXISTING. If another writer won the
            // race after approval, Windows fails without touching its file.
            if unsafe { MoveFileExW(source.as_ptr(), dest.as_ptr(), MOVEFILE_WRITE_THROUGH) } == 0 {
                return Err(STALE);
            }
            Ok(json!({"ok":true,"message":"Arquivo criado."}))
        }
    })();
    if (result.is_err() || result.as_ref().is_ok_and(|value| value["ok"] == false))
        && remove_stage(&temp, &stage).is_err()
    {
        let mut reply = result.unwrap_or_else(|message| json!({"ok":false,"message":message}));
        reply["message"] = format!(
            "{} Confira se há um arquivo .lume-*.tmp na pasta.",
            reply["message"].as_str().unwrap_or(STALE)
        )
        .into();
        return Ok(reply);
    }
    result
}

fn dispatch(root: &Path, text: &str, approve: impl FnOnce(&str) -> bool) -> Result<Value> {
    if text.len() > 32 * 1024
        || root.as_os_str().encode_wide().count() > 480
        || root.to_str().is_none_or(|s| s.chars().any(invisible))
    {
        return Err(INVALID);
    }
    let action: Action = serde_json::from_str(text).map_err(|_| INVALID)?;
    match action {
        Action::Create { path, after } => edit(root, &path, None, &after, approve),
        Action::Replace {
            path,
            before,
            after,
        } => edit(root, &path, Some(&before), &after, approve),
        Action::Run { profile } => commands::run(root, profile, approve),
    }
}

fn confirm(owner: HWND, prompt: &str) -> bool {
    if owner.is_null() {
        return false;
    }
    // Keep long single-line edits readable even on a small display. Require
    // the final distinct approval after any preceding pages.
    let mut pages = vec![String::new()];
    let mut column = 0;
    let mut row = 0;
    for c in prompt.chars() {
        if row == 12 {
            pages.push(String::new());
            row = 0;
        }
        let page = pages.last_mut().expect("initialized with one page");
        page.push(c);
        column += 1;
        if c == '\n' || column == 60 {
            if c != '\n' {
                page.push('\n')
            }
            column = 0;
            row += 1;
        }
    }
    pages.iter().enumerate().all(|(i, page)| {
        let last = i + 1 == pages.len();
        let title = if last {
            "Lume — Autorizar ação local?"
        } else {
            "Lume — Ler próxima página?"
        };
        let question = if last {
            "Autorizar esta ação?"
        } else {
            "Continuar a revisão?"
        };
        let body = format!("{} / {}\n\n{page}\n\n{question}", i + 1, pages.len());
        // SAFETY: valid owner supplied for the synchronous modal window,
        // neither of the two live UTF-16 strings is retained.
        unsafe {
            MessageBoxW(
                owner,
                wide(body).as_ptr(),
                wide(title).as_ptr(),
                MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
            ) == IDYES
        }
    })
}

/// # Safety
/// C++ retains two immutable NUL-terminated UTF-8 strings and the window for
/// this synchronous worker call. The returned UTF-8 JSON must be released once
/// by lume_project_free. A null result indicates an internal failure.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lume_project_action(
    root: *const c_char,
    action: *const c_char,
    owner: HWND,
) -> *mut c_char {
    std::panic::catch_unwind(|| {
        let result = (|| {
            if root.is_null() || action.is_null() {
                return Err(INVALID);
            }
            // SAFETY: both C strings are borrowed only for the duration of this call.
            let (root, action) = unsafe { (CStr::from_ptr(root), CStr::from_ptr(action)) };
            let root = root.to_str().map_err(|_| INVALID)?;
            let action = action.to_str().map_err(|_| INVALID)?;
            if !ordinary_user() {
                return Err(
                    "Abra o Lume sem privilégios de administrador para executar ações locais.",
                );
            }
            dispatch(Path::new(root), action, |prompt| confirm(owner, prompt))
        })()
        .unwrap_or_else(|message| json!({"ok":false,"message":message}));
        CString::new(result.to_string()).map_or(null_mut(), CString::into_raw)
    })
    .unwrap_or(null_mut())
}

/// # Safety
/// Accepts null or a unique unmodified pointer returned by lume_project_action.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lume_project_free(response: *mut c_char) {
    if !response.is_null() {
        // SAFETY: ownership returns to the allocator that created the CString.
        unsafe { drop(CString::from_raw(response)) }
    }
}
