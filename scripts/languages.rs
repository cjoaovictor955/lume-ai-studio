use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::{env, fs, thread};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const START: &str = "<!-- languages:start -->";
const END: &str = "<!-- languages:end -->";
const GIT_ERROR: &str = "Falha no Git. Confira o índice e as referências fornecidas.";

fn git(args: &[&str], input: Option<String>) -> Result<String> {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .env("GIT_NO_LAZY_FETCH", "1")
        .stderr(Stdio::null());
    let output = if let Some(data) = input {
        let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
        let mut stdin = child.stdin.take().ok_or(GIT_ERROR)?;
        // Drain stdout while sending IDs, even when both pipes exceed their capacity.
        let writer = thread::spawn(move || stdin.write_all(data.as_bytes()));
        let result = child.wait_with_output();
        writer.join().map_err(|_| GIT_ERROR)??;
        result?
    } else {
        cmd.output()?
    };
    if !output.status.success() {
        return Err(GIT_ERROR.into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn language(path: &str) -> Option<&'static str> {
    if path.starts_with("docs/")
        || path.starts_with("native/generated/")
        || path == "native/modules.ts"
    {
        return None;
    }
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "ts" | "tsx" => "TypeScript",
        "css" => "CSS",
        "js" | "mjs" => "JavaScript",
        "rs" => "Rust",
        "cpp" | "hpp" => "C++",
        "c" | "h" => "C",
        "java" => "Java",
        "ps1" => "PowerShell",
        "cmd" => "Batch",
        "html" => "HTML",
        _ => return None,
    })
}

fn files(listing: &str) -> Result<Vec<(&str, &'static str)>> {
    let mut files = Vec::new();
    for record in listing.split_terminator('\0') {
        let (header, path) = record.split_once('\t').ok_or(GIT_ERROR)?;
        let mut parts = header.split(' ');
        let mode = parts.next().ok_or(GIT_ERROR)?;
        let oid = parts.next().ok_or(GIT_ERROR)?;
        if parts.next() != Some("0") {
            return Err("Verifique se há conflitos no índice Git.".into());
        }
        if mode.starts_with("100") {
            if let Some(name) = language(path) {
                files.push((oid, name));
            }
        }
    }
    if files.is_empty() {
        return Err("Nenhum arquivo de código encontrado.".into());
    }
    Ok(files)
}

fn bytes(n: u64) -> String {
    if n < 1000 {
        n.to_string()
    } else {
        format!("{}.{:03}", bytes(n / 1000), n % 1000)
    }
}

fn render(files: &[(&str, &str)], sizes: &str) -> Result<String> {
    let mut totals = BTreeMap::new();
    let mut total = 0u64;
    let mut sizes = sizes.lines();
    let invalid = "Tamanhos Git inválidos.";
    for &(_, name) in files {
        let size = sizes
            .next()
            .and_then(|s| s.parse::<u64>().ok())
            .ok_or(invalid)?;
        total = total.checked_add(size).ok_or(invalid)?;
        *totals.entry(name).or_insert(0u64) += size;
    }
    if sizes.next().is_some() {
        return Err(invalid.into());
    }
    if total == 0 {
        return Err("Os arquivos de código estão vazios.".into());
    }
    let mut rows: Vec<_> = totals.into_iter().collect();
    rows.sort_by_key(|&(_, size)| std::cmp::Reverse(size));
    let mut table = String::from("| Linguagem | Bytes | Participação |\n| --- | ---: | ---: |");
    for (name, size) in rows {
        // Match toFixed(2) even for exact halfway values such as 3.125%.
        let percent = 100.0 * size as f64 / total as f64;
        let floor = (percent * 100.0).floor();
        let hundredths = floor as u64 + u64::from(percent.mul_add(100.0, -floor) >= 0.5);
        table.push_str(&format!(
            "\n| {name} | {} | {},{:02}% |",
            bytes(size),
            hundredths / 100,
            hundredths % 100
        ));
    }
    table.push_str(&format!(
        "\n| **Total** | **{}** | **100%** |",
        bytes(total)
    ));
    Ok(table)
}

fn table(reference: Option<&str>) -> Result<String> {
    let listing = match reference {
        Some(name) => {
            let tree = git(
                &[
                    "rev-parse",
                    "--verify",
                    "--end-of-options",
                    &format!("{name}^{{tree}}"),
                ],
                None,
            )?;
            git(
                &[
                    "ls-tree",
                    "-r",
                    "-z",
                    "--format=%(objectmode) %(objectname) 0%x09%(path)",
                    tree.trim(),
                ],
                None,
            )?
        }
        None => git(&["ls-files", "-s", "-z"], None)?,
    };
    let files = files(&listing)?;
    let ids = files.iter().map(|(oid, _)| format!("{oid}\n")).collect();
    let sizes = git(&["cat-file", "--batch-check=%(objectsize)"], Some(ids))?;
    render(&files, &sizes)
}

fn replace_table(doc: &str, table: &str) -> Result<String> {
    let invalid = "Marcadores inválidos na seção de linguagens.";
    if doc.matches(START).count() != 1 || doc.matches(END).count() != 1 {
        return Err(invalid.into());
    }
    let (before, rest) = doc.split_once(START).ok_or(invalid)?;
    let (_, after) = rest.split_once(END).ok_or(invalid)?;
    let eol = if doc.contains("\r\n") { "\r\n" } else { "\n" };
    let body = table.replace('\n', eol);
    Ok(format!("{before}{START}{eol}{body}{eol}{END}{after}"))
}

fn run() -> Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let root = git(&["rev-parse", "--show-toplevel"], None)?;
    env::set_current_dir(root.trim_end_matches(['\n', '\r']))?;
    match args.as_slice() {
        [] => println!("{}", table(None)?),
        [mode] if mode == "--write" || mode == "--check" => {
            let doc = fs::read_to_string("README.md")?;
            let next = replace_table(&doc, &table(None)?)?;
            if doc != next {
                if mode == "--check" {
                    return Err("Tabela desatualizada. Execute languages --write.".into());
                }
                fs::write("README.md", next)?;
            }
        }
        [mode, refs @ ..]
            if mode == "--compare"
                && (1..=2).contains(&refs.len())
                && refs.iter().all(|r| !r.is_empty()) =>
        {
            let second = refs.get(1).map(String::as_str);
            println!("{}\n{}", refs[0], table(Some(&refs[0]))?);
            println!("{}\n{}", second.unwrap_or("Índice Git"), table(second)?);
        }
        _ => return Err("Use languages [--write | --check | --compare REF [REF]].".into()),
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_are_nul_delimited_and_only_regular_source_files_count() {
        let listing = "100755 a 0\ttests/ação\t💡\n.TSX\0\
                       100644 b 0\tdocs/site.js\0\
                       100644 c 0\tnative/modules.ts\0\
                       100644 h 0\tnative/generated/logic.js\0\
                       100644 i 0\tnative/generated/logic.d.ts\0\
                       120000 d 0\tlink.rs\0\
                       160000 e 0\tmodule.c\0\
                       100644 f 0\tbench/sample.cpp\0\
                       100644 g 0\tother/docs/site.js\0";
        assert_eq!(
            files(listing).unwrap(),
            [("a", "TypeScript"), ("f", "C++"), ("g", "JavaScript")]
        );
    }

    #[test]
    fn conflicts_even_outside_code_and_missing_sizes_fail() {
        assert!(files("100644 a 1\tREADME.md\0").is_err());
        assert!(files("100644 a 0\tdocs/index.html\0").is_err());
        for sizes in ["", "a missing\n", "0\n", "1\n2\n"] {
            assert!(render(&[("a", "Rust")], sizes).is_err());
        }
    }

    #[test]
    fn repeated_blobs_count_per_path_and_size_ties_sort_by_name() {
        let rows = [("a", "Rust"), ("a", "Rust"), ("b", "CSS"), ("c", "C")];
        assert_eq!(render(&rows, "500\n500\n1000\n6000\n").unwrap(),
            "| Linguagem | Bytes | Participação |\n| --- | ---: | ---: |\n| C | 6.000 | 75,00% |\n| CSS | 1.000 | 12,50% |\n| Rust | 1.000 | 12,50% |\n| **Total** | **8.000** | **100%** |");
        assert_eq!(bytes(12_345_678), "12.345.678");
        assert!(render(&[("a", "Rust"), ("b", "C")], "1\n31\n")
            .unwrap()
            .contains("3,13%"));
    }

    #[test]
    fn preserves_crlf_and_unicode_around_unique_ordered_markers() {
        let doc = format!("á\r\n{START}\r\nold\r\n{END}\r\n🔥");
        let next = replace_table(&doc, "a\nb").unwrap();
        assert_eq!(next, doc.replace("old", "a\r\nb"));
        assert_eq!(replace_table(&next, "a\nb").unwrap(), next);
        for invalid in [
            format!("{END}{START}"),
            format!("{doc}{END}"),
            START.to_owned(),
        ] {
            assert!(replace_table(&invalid, "").is_err());
        }
    }
}
