//! Run only fixed development profiles. Project scripts execute as the user,
//! so the native prompt must explicitly identify this trust boundary.
use super::*;
use std::{
    io::{PipeReader, pipe},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{
        ERROR_BROKEN_PIPE, GetLastError, HANDLE_FLAG_INHERIT, SetHandleInformation, WAIT_OBJECT_0,
        WAIT_TIMEOUT,
    },
    System::{JobObjects::*, Pipes::PeekNamedPipe, Threading::*},
    UI::Shell::{CSIDL_PROFILE, CSIDL_PROGRAM_FILES, CSIDL_WINDOWS, SHGetFolderPathW},
};

const START_ERROR: &str =
    "Não foi possível iniciar o comando com os limites de execução do Windows.";
const READ_ERROR: &str = "Falha ao capturar a saída do comando.";
const MISSING: &str = "Ferramenta ausente ou em um caminho não permitido. Use a instalação padrão de Node.js, Git ou Rustup.";
const MAX_OUTPUT: usize = 24 * 1024;
const TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Profile {
    CargoCheck,
    CargoTest,
    NodeTest,
    NpmTest,
    NpmBuild,
    GitStatus,
}

fn folder(kind: u32) -> Result<PathBuf> {
    let mut buf = [0u16; 260];
    // SAFETY: SHGetFolderPathW writes at most MAX_PATH units.
    if unsafe { SHGetFolderPathW(null_mut(), kind as i32, null_mut(), 0, buf.as_mut_ptr()) } != 0 {
        return Err(MISSING);
    }
    let end = buf.iter().position(|&x| x == 0).ok_or(MISSING)?;
    String::from_utf16(&buf[..end])
        .map(PathBuf::from)
        .map_err(|_| MISSING)
}

fn lock_tool(path: &Path, guards: &mut Vec<File>) -> Result<()> {
    guards.extend(pin_dirs(path.parent().ok_or(MISSING)?).map_err(|_| MISSING)?);
    let handle = File::options()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|_| MISSING)?;
    check_handle(&handle, path, false).map_err(|_| MISSING)?;
    guards.push(handle);
    Ok(())
}

pub(super) fn run(
    root: &Path,
    profile: Profile,
    approve: impl FnOnce(&str) -> bool,
) -> Result<Value> {
    let mut guards = pin_dirs(root)?;
    let program = folder(CSIDL_PROGRAM_FILES)?;
    let home = folder(CSIDL_PROFILE)?;
    let (executable, arguments, marker) = match profile {
        Profile::CargoCheck | Profile::CargoTest => (
            home.join(r".cargo\bin\cargo.exe"),
            if matches!(profile, Profile::CargoCheck) {
                "check --frozen"
            } else {
                "test --frozen"
            }
            .to_owned(),
            "Cargo.toml",
        ),
        Profile::GitStatus => (
            program.join(r"Git\cmd\git.exe"),
            "--no-optional-locks -c core.fsmonitor=false status --short --ignore-submodules=all ."
                .to_owned(),
            ".git",
        ),
        Profile::NodeTest => (
            program.join(r"nodejs\node.exe"),
            "--test".to_owned(),
            "package.json",
        ),
        Profile::NpmTest | Profile::NpmBuild => {
            let cli = program.join(r"nodejs\node_modules\npm\bin\npm-cli.js");
            lock_tool(&cli, &mut guards)?;
            let script = if matches!(profile, Profile::NpmTest) {
                "test"
            } else {
                "run build"
            };
            (
                program.join(r"nodejs\node.exe"),
                format!("\"{}\" {script} --offline", cli.display()),
                "package.json",
            )
        }
    };
    let check_marker = || {
        let msg = "Escolha a raiz local do projeto com Cargo.toml, package.json ou uma pasta .git, conforme o comando.";
        let meta = fs::symlink_metadata(root.join(marker)).map_err(|_| msg)?;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || if marker == ".git" {
                !meta.is_dir()
            } else {
                !meta.is_file()
            }
        {
            return Err(msg);
        }
        Ok(())
    };
    check_marker()?;
    lock_tool(&executable, &mut guards)?;
    let line = format!("\"{}\" {arguments}", executable.display());
    let prompt = format!(
        "Pasta\n{}\n\nComando\n{line}\n\nO projeto pode executar scripts com suas permissões, alterar arquivos, acessar dados e usar a rede. Prossiga apenas se confiar nele. Limite de 120 segundos.",
        root.display()
    );
    if !approve(&prompt) {
        return Err(CANCEL);
    }
    check_marker()?;
    execute(root, &executable, &line, TIMEOUT)
}

// Explicit environment. Do not forward provider keys, NODE_OPTIONS, custom
// wrappers, GIT_DIR or a PATH with writable working-directory entries.
fn environment() -> Result<Vec<u16>> {
    let windows = folder(CSIDL_WINDOWS)?;
    let home = folder(CSIDL_PROFILE)?;
    let programs = folder(CSIDL_PROGRAM_FILES)?;
    let path = std::env::join_paths([
        windows.join("System32"),
        windows.clone(),
        programs.join("nodejs"),
        programs.join(r"Git\cmd"),
        home.join(r".cargo\bin"),
    ])
    .map_err(|_| START_ERROR)?;
    let mut entries = Vec::new();
    for (key, value) in [
        ("APPDATA", home.join(r"AppData\Roaming")),
        ("CI", "true".into()),
        ("ComSpec", windows.join(r"System32\cmd.exe")),
        ("GIT_TERMINAL_PROMPT", "0".into()),
        ("LOCALAPPDATA", home.join(r"AppData\Local")),
        ("PATH", PathBuf::from(path)),
        ("PATHEXT", ".COM;.EXE;.BAT;.CMD".into()),
        ("ProgramFiles", programs),
        ("SystemRoot", windows.clone()),
        ("TEMP", std::env::temp_dir()),
        ("TMP", std::env::temp_dir()),
        ("USERPROFILE", home),
        ("windir", windows),
    ] {
        entries.extend(key.encode_utf16());
        entries.push('=' as u16);
        entries.extend(wide(value));
    }
    entries.push(0);
    Ok(entries)
}

fn new_job() -> Result<OwnedHandle> {
    // SAFETY: job is private and non-inheritable. On success OwnedHandle
    // closes it on all return paths, including read errors and timeouts.
    unsafe {
        let job = CreateJobObjectW(null(), null());
        if job.is_null() {
            return Err(START_ERROR);
        }
        let job = OwnedHandle::from_raw_handle(job);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of_val(&limits) as u32,
        ) == 0
        {
            return Err(START_ERROR);
        }
        Ok(job)
    }
}

struct Attributes(Vec<usize>);
impl Drop for Attributes {
    fn drop(&mut self) {
        // SAFETY: constructed only after successful initialization. Storage
        // and the two arrays passed to UpdateProcThreadAttribute are still live.
        unsafe { DeleteProcThreadAttributeList(self.0.as_mut_ptr().cast()) }
    }
}

fn spawn(
    root: &Path,
    exe: &Path,
    line: &str,
    job: &OwnedHandle,
) -> Result<(OwnedHandle, PipeReader)> {
    let env = environment()?;
    let (stdin, unused) = pipe().map_err(|_| START_ERROR)?;
    drop(unused);
    let (reader, writer) = pipe().map_err(|_| START_ERROR)?;
    let streams = [stdin.as_raw_handle(), writer.as_raw_handle()];
    let jobs = [job.as_raw_handle()];
    let mut size = 0;
    // SAFETY: only the two stdio handles are inherited. Both attribute
    // arrays, aligned list storage, UTF-16 buffers and environment remain
    // live until CreateProcessW returns. Attach the job at creation so even a
    // child that immediately spawns grandchildren cannot outrun assignment.
    unsafe {
        for &stream in &streams {
            if SetHandleInformation(stream, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) == 0 {
                return Err(START_ERROR);
            }
        }
        InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
        if size == 0 {
            return Err(START_ERROR);
        }
        let mut storage = vec![0usize; size.div_ceil(size_of::<usize>())];
        let attrs = storage.as_mut_ptr().cast();
        if InitializeProcThreadAttributeList(attrs, 2, 0, &mut size) == 0 {
            return Err(START_ERROR);
        }
        let _storage = Attributes(storage);
        for (key, values) in [
            (PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &streams[..]),
            (PROC_THREAD_ATTRIBUTE_JOB_LIST, &jobs[..]),
        ] {
            if UpdateProcThreadAttribute(
                attrs,
                0,
                key as usize,
                values.as_ptr().cast(),
                size_of_val(values),
                null_mut(),
                null(),
            ) == 0
            {
                return Err(START_ERROR);
            }
        }
        let mut start = STARTUPINFOEXW::default();
        start.StartupInfo.cb = size_of_val(&start) as u32;
        start.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        start.StartupInfo.hStdInput = streams[0];
        start.StartupInfo.hStdOutput = streams[1];
        start.StartupInfo.hStdError = streams[1];
        start.lpAttributeList = attrs;
        let mut child = PROCESS_INFORMATION::default();
        if CreateProcessW(
            wide(exe).as_ptr(),
            wide(line).as_mut_ptr(),
            null(),
            null(),
            1,
            CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            env.as_ptr().cast(),
            wide(root).as_ptr(),
            &start.StartupInfo,
            &mut child,
        ) == 0
        {
            return Err(START_ERROR);
        }
        drop(OwnedHandle::from_raw_handle(child.hThread));
        Ok((OwnedHandle::from_raw_handle(child.hProcess), reader))
    }
}

fn collect(reader: &mut PipeReader, output: &mut Vec<u8>) -> Result<bool> {
    let mut available = 0;
    // SAFETY: single reader, no competing consumers. Read only bytes already
    // present so that a silent child cannot circumvent the timeout.
    unsafe {
        if PeekNamedPipe(
            reader.as_raw_handle(),
            null_mut(),
            0,
            null_mut(),
            &mut available,
            null_mut(),
        ) == 0
        {
            return if GetLastError() == ERROR_BROKEN_PIPE {
                Ok(false)
            } else {
                Err(READ_ERROR)
            };
        }
    }
    if available == 0 {
        return Ok(false);
    }
    let mut buffer = [0; 8192];
    let limit = buffer.len().min(available as usize);
    let n = reader.read(&mut buffer[..limit]).map_err(|_| READ_ERROR)?;
    output.extend_from_slice(&buffer[..n.min(MAX_OUTPUT + 1 - output.len())]);
    Ok(n > 0)
}

pub(super) fn execute(root: &Path, exe: &Path, line: &str, timeout: Duration) -> Result<Value> {
    let job = new_job()?;
    let (process, mut reader) = spawn(root, exe, line, &job)?;
    let deadline = Instant::now() + timeout;
    let mut output = Vec::new();
    let mut code = 0;
    let timed_out = loop {
        let busy = collect(&mut reader, &mut output)?;
        if Instant::now() >= deadline {
            break true;
        }
        // SAFETY: the process handle is owned here and remains open through
        // both calls. GetExitCodeProcess is used only for a signalled process.
        unsafe {
            match WaitForSingleObject(process.as_raw_handle(), if busy { 0 } else { 15 }) {
                WAIT_OBJECT_0 => {
                    if GetExitCodeProcess(process.as_raw_handle(), &mut code) == 0 {
                        return Err(READ_ERROR);
                    }
                    break false;
                }
                WAIT_TIMEOUT => {}
                _ => return Err(READ_ERROR),
            }
        }
    };
    drop(job);
    while output.len() <= MAX_OUTPUT && collect(&mut reader, &mut output)? {}
    let truncated = output.len() > MAX_OUTPUT;
    output.truncate(MAX_OUTPUT);
    let message = if timed_out {
        "Tempo esgotado. Comando interrompido."
    } else if code == 0 {
        "Comando concluído."
    } else {
        "O comando retornou um erro."
    };
    let mut reply = json!({"ok":!timed_out && code==0, "message":message,
        "truncated":truncated,"output":String::from_utf8_lossy(&output)});
    if !timed_out {
        reply["exitCode"] = code.into()
    }
    Ok(reply)
}
