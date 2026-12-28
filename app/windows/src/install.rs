//! Per-user Windows launcher. Never open or change the WebView data directory.
mod update;
use std::{
    env,
    ffi::{OsStr, OsString},
    fs,
    io::{self, Read},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::MetadataExt,
    },
    path::{Path, PathBuf},
    process::{self, Command},
};

unsafe extern "C" {
    fn lume_folder(id: u32, path: *mut u16, capacity: u32) -> i32;
    fn lume_setup(path: *const u16, update: i32, test: i32) -> i32;
    fn lume_setup_notice(text: *const u16, warning: i32);
    fn lume_link(path: *const u16, target: *const u16, dir: *const u16, create: i32) -> i32;
    fn lume_product_version(path: *const u16) -> u64;
    fn lume_publish_new(staged: *const u16, target: *const u16) -> i32;
    fn lume_wait_active(installed: *const u16, wait: i32) -> i32;
}

fn active(dest: &Path, wait: bool) -> io::Result<bool> {
    // SAFETY: the native function only borrows this UTF-16 string during the call.
    match unsafe { lume_wait_active(wide(dest).as_ptr(), i32::from(wait)) } {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(io::Error::other(
            "O Windows não conseguiu consultar a sessão atual.",
        )),
    }
}

fn install_when_closed(source: &Path, dest: &Path) -> io::Result<()> {
    let previous = version(dest);
    if !ordinary(dest)? || previous == 0 || previous >= version(source) {
        return Err(io::Error::other("A versão instalada mudou."));
    }
    active(dest, true)?;
    if !ordinary(dest)? || version(dest) != previous {
        return Ok(());
    }
    update::replace_when_free(source, dest)
}

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain([0]).collect()
}

fn folder(id: u32) -> io::Result<PathBuf> {
    let mut buf = vec![0u16; 32768];
    // SAFETY: writable buffer and matching length, no pointer escapes.
    let n = unsafe { lume_folder(id, buf.as_mut_ptr(), buf.len() as u32) };
    if n <= 0 || n as usize >= buf.len() {
        return Err(io::Error::other("Pasta do Windows indisponível."));
    }
    Ok(OsString::from_wide(&buf[..n as usize]).into())
}

fn version(path: &Path) -> u64 {
    // SAFETY: all native calls synchronously borrow NUL-terminated strings.
    unsafe { lume_product_version(wide(path).as_ptr()) }
}

fn notice(message: &str, warning: bool) {
    // SAFETY: the message is valid through the modal call.
    unsafe { lume_setup_notice(wide(message).as_ptr(), i32::from(warning)) }
}

fn equal_files(a: &Path, b: &Path) -> io::Result<bool> {
    let (mut a, mut b) = (fs::File::open(a)?, fs::File::open(b)?);
    if a.metadata()?.len() != b.metadata()?.len() {
        return Ok(false);
    }
    let mut left = vec![0; 65536];
    let mut right = vec![0; 65536];
    loop {
        let n = a.read(&mut left)?;
        if n == 0 {
            return Ok(b.read(&mut right[..1])? == 0);
        }
        b.read_exact(&mut right[..n])?;
        if left[..n] != right[..n] {
            return Ok(false);
        }
    }
}

fn ordinary(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && meta.file_attributes() & 0x400 == 0 => Ok(true),
        Ok(_) => Err(io::Error::other(
            "Destino ocupado por uma pasta ou um vínculo.",
        )),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

// Stage on the same volume. Never truncate an existing executable or shortcut.
fn publish(
    target: &Path,
    replace: bool,
    write: impl FnOnce(&Path) -> io::Result<()>,
) -> io::Result<()> {
    let parent = target
        .parent()
        .ok_or_else(|| io::Error::other("Destino inválido."))?;
    let temp = parent.join(format!(
        ".lume-{}-{}",
        process::id(),
        target.extension().unwrap_or_default().to_string_lossy()
    ));
    fs::create_dir(&temp)?;
    let staged = temp.join(
        target
            .file_name()
            .ok_or_else(|| io::Error::other("Nome inválido."))?,
    );
    let result = write(&staged).and_then(|()| {
        if replace {
            return fs::rename(&staged, target);
        }
        // SAFETY: both paths stay alive during the synchronous move.
        if unsafe { lume_publish_new(wide(&staged).as_ptr(), wide(target).as_ptr()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    });
    if result.is_err() {
        let _ = fs::remove_file(staged);
    }
    let _ = fs::remove_dir(temp);
    result
}

fn install(source: &Path, dest: &Path) -> io::Result<()> {
    let dir = dest
        .parent()
        .ok_or_else(|| io::Error::other("Pasta de instalação inválida."))?;
    fs::create_dir_all(dir)?;
    if fs::symlink_metadata(dir)?.file_attributes() & 0x400 != 0 {
        return Err(io::Error::other("O destino é uma pasta redirecionada."));
    }
    let current = version(source);
    if current == 0 {
        return Err(io::Error::other("Versão do instalador inválida."));
    }
    let exists = ordinary(dest)?;
    if exists {
        let previous = version(dest);
        if previous == 0 {
            return Err(io::Error::other(
                "Já existe outro arquivo chamado Lume.exe no destino.",
            ));
        }
        if previous > current {
            return Err(io::Error::other(
                "Já existe uma versão mais recente do Lume.",
            ));
        }
        if previous == current && equal_files(source, dest)? {
            return Ok(());
        }
    }
    publish(dest, exists, |temp| {
        fs::copy(source, temp)?;
        if !equal_files(source, temp)? || version(temp) != current {
            return Err(io::Error::other("Falha na verificação da cópia do Lume."));
        }
        Ok(())
    })
}

fn shortcut(folder: &Path, target: &Path) -> io::Result<()> {
    let name = folder.join("Lume.lnk");
    let dir = target
        .parent()
        .ok_or_else(|| io::Error::other("Pasta inválida."))?;
    let check = |path: &Path, create: bool| {
        // SAFETY: the shell does not retain the buffers after this call.
        unsafe {
            lume_link(
                wide(path).as_ptr(),
                wide(target).as_ptr(),
                wide(dir).as_ptr(),
                i32::from(create),
            ) != 0
        }
    };
    if ordinary(&name)? {
        if check(&name, false) {
            return Ok(());
        }
        return Err(io::Error::other("Já existe outro atalho com esse nome."));
    }
    publish(&name, false, |temp| {
        if !check(temp, true) {
            return Err(io::Error::other(
                "Não foi possível verificar o novo atalho.",
            ));
        }
        Ok(())
    })
}

fn run(arg: &str) -> io::Result<Option<i32>> {
    let source = env::current_exe()?;
    if arg == "--test-install" {
        return smoke(&source).map(|_| Some(0));
    }
    let directory = folder(0)?.join(r"Programs\Lume");
    let dest = directory.join("Lume.exe");
    let installed =
        source == dest || (dest.try_exists()? && source.canonicalize()? == dest.canonicalize()?);
    if arg == "--finish-update" {
        return update::finish(&source, &dest).map(|_| Some(0));
    }
    if arg == "--update-on-exit" {
        return install_when_closed(&source, &dest).map(|_| Some(0));
    }
    if installed && let Some(id) = arg.strip_prefix("--updated=").and_then(|s| s.parse().ok()) {
        update::cleanup(&source, id);
    }
    if installed && arg != "--setup" && arg != "--install" {
        update::cleanup_previous(&source);
        return Ok(None);
    }
    let deferred = !installed
        && arg != "--install"
        && version(&dest) > 0
        && version(&dest) < version(&source)
        && active(&dest, false)?;
    let action = if arg == "--install" {
        7
    } else {
        let mode = if deferred {
            3
        } else if !dest.try_exists()? {
            0
        } else if version(&dest) < version(&source) {
            1
        } else {
            2
        };
        // SAFETY: the path remains live throughout the native dialog.
        unsafe { lume_setup(wide(&directory).as_ptr(), mode, 0) }
    };
    match action {
        0 => return Ok(Some(0)),
        1 => return Ok(None),
        4..=7 => {}
        _ => return Err(io::Error::other("Não foi possível abrir o instalador.")),
    }
    if deferred {
        return install_when_closed(&source, &dest).map(|_| Some(0));
    }
    install(&source, &dest)?;
    let mut errors = Vec::new();
    for (bit, label) in [(1, "Área de Trabalho"), (2, "Menu Iniciar")] {
        if action & bit != 0
            && let Err(e) = folder(bit as u32).and_then(|dir| shortcut(&dir, &dest))
        {
            errors.push(format!("{label} — {e}"))
        }
    }
    if arg == "--install" {
        return Ok(Some(if errors.is_empty() { 0 } else { 2 }));
    }
    if !errors.is_empty() {
        notice(
            &format!(
                "O Lume foi instalado, mas faltaram atalhos.\n\n{}",
                errors.join("\n")
            ),
            true,
        );
    }
    if installed {
        return Ok(None);
    }
    Command::new(&dest).current_dir(directory).spawn()?;
    Ok(Some(0))
}

pub fn start(arg: &str) -> Option<i32> {
    match run(arg) {
        Ok(status) => status,
        Err(err) => {
            if !matches!(arg, "--install" | "--test-install" | "--update-on-exit") {
                notice(
                    &format!("Não foi possível concluir a instalação.\n\n{err}"),
                    false,
                );
            }
            Some(1)
        }
    }
}

// Exercise the packaged PE and real shell links in an isolated directory.
fn smoke(source: &Path) -> io::Result<()> {
    for (mode, expected) in [(1, 7), (2, 6), (3, 1), (4, 0), (5, 4), (6, 4)] {
        // SAFETY: the modal test consumes the path before returning.
        let choice = unsafe {
            lume_setup(
                wide(source).as_ptr(),
                if mode == 2 {
                    2
                } else if mode == 5 {
                    1
                } else if mode == 6 {
                    3
                } else {
                    0
                },
                mode,
            )
        };
        if choice != expected {
            return Err(io::Error::other("Falha nos controles de instalação."));
        }
    }
    let root = env::temp_dir().join(format!("Lume teste ç {}", process::id()));
    fs::create_dir(&root)?;
    let dest = root.join(r"app\Lume.exe");
    let link = root.join("Lume.lnk");
    let result = (|| {
        update::smoke(source, &root)?;
        install(source, &dest)?;
        install(source, &dest)?;
        shortcut(&root, &dest)?;
        shortcut(&root, &dest)?;
        if !equal_files(source, &dest)? {
            return Err(io::Error::other("Cópia diferente."));
        }
        fs::write(&link, b"keep")?;
        fs::write(&dest, b"keep")?;
        if install(source, &dest).is_ok()
            || shortcut(&root, &dest).is_ok()
            || fs::read(&link)? != b"keep"
            || fs::read(&dest)? != b"keep"
        {
            return Err(io::Error::other("Conflito de destino."));
        }
        Ok(())
    })();
    let _ = fs::remove_file(link);
    let _ = fs::remove_file(dest);
    let _ = fs::remove_dir(root.join("app"));
    let _ = fs::remove_dir(root);
    result
}
