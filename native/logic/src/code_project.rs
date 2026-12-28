//! In-memory index of user-selected source files. Only the UI holds the original
//! text. No absolute paths, file handles or disk access cross this boundary.
use wasm_bindgen::prelude::*;

const MAX_FILE: usize = 1024 * 1024;
const MAX_PROJECT: usize = MAX_FILE * 12;
const MAX_FILES: usize = 512;

fn language(path: &str) -> Option<&'static str> {
    if path.is_empty()
        || path.len() > 1024
        || path.contains(['\\', ':'])
        || path.chars().any(|c| {
            c.is_control() || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return None;
    }
    let mut parts = path.split('/');
    let file = parts.next_back()?;
    if parts.any(|part| {
        part.is_empty()
            || part.starts_with('.')
            || matches!(
                part,
                "node_modules"
                    | "dist"
                    | "build"
                    | "vendor"
                    | "target"
                    | "coverage"
                    | "out"
                    | "bin"
                    | "obj"
                    | "__pycache__"
                    | "venv"
                    | "generated"
                    | "cache"
                    | "secrets"
                    | "credentials"
            )
    }) || file.starts_with('.')
        || file.starts_with("id_rsa")
        || file.starts_with("id_ed25519")
        || [
            "secret",
            "credential",
            "service-account",
            "service_account",
            "serviceaccount",
            "private_key",
            "private-key",
            "apikey",
            "api-key",
            "api_key",
            "password",
            "token.",
            ".min.",
            ".generated.",
            ".bundle.",
        ]
        .iter()
        .any(|part| file.contains(part))
        || matches!(
            file,
            "package-lock.json"
                | "pnpm-lock.yaml"
                | "composer.lock"
                | "google-services.json"
                | "env.json"
        )
    {
        return None;
    }

    match file {
        "dockerfile" => return Some("Dockerfile"),
        "makefile" => return Some("Makefile"),
        "cmakelists.txt" => return Some("CMake"),
        _ => {}
    }
    Some(match file.rsplit_once('.')?.1 {
        "rs" => "Rust",
        "c" | "h" => "C",
        "cpp" | "cxx" | "cc" | "hpp" | "hxx" => "C++",
        "cs" => "C#",
        "go" => "Go",
        "js" | "mjs" | "cjs" => "JavaScript",
        "ts" | "mts" | "cts" => "TypeScript",
        "tsx" => "TSX",
        "jsx" => "JSX",
        "vue" => "Vue",
        "svelte" => "Svelte",
        "html" | "htm" => "HTML",
        "css" | "scss" | "sass" | "less" => "CSS",
        "py" | "pyi" => "Python",
        "rb" => "Ruby",
        "php" => "PHP",
        "java" => "Java",
        "kt" | "kts" => "Kotlin",
        "dart" => "Dart",
        "swift" => "Swift",
        "gd" => "GDScript",
        "lua" => "Lua",
        "luau" => "Luau",
        "sql" => "SQL",
        "sh" | "bash" | "zsh" => "Shell",
        "ps1" | "psm1" => "PowerShell",
        "json" | "jsonc" => "JSON",
        "yaml" | "yml" => "YAML",
        "toml" => "TOML",
        "xml" => "XML",
        "md" | "mdx" => "Markdown",
        "txt" => "TXT",
        _ => return None,
    })
}

// Conservative preflight, not proof that arbitrary code contains no private data.
fn sensitive(text: &str) -> bool {
    // Keep delimiters in the Wasm data segment. Adjacent token prefixes in
    // the constant pool can look like a real credential to release scanners.
    const MARKERS: &str = concat!(
        "private key-----|bearer |github_pat_|ghp_|gho_|gsk_|",
        "sk-proj-|sk-live-|sk_live_|xoxb-|xoxp-|-----begin pgp private"
    );
    if MARKERS.split('|').any(|marker| text.contains(marker)) {
        return true;
    }
    if text.split("://").skip(1).any(|url| {
        url.split(['/', ' ', '\n', '"', '\''])
            .next()
            .is_some_and(|host| host.contains('@') && host.contains(':'))
    }) {
        return true;
    }
    text.split_inclusive([':', '=', '\n']).any(|part| {
        let Some(lhs) = part.strip_suffix([':', '=']) else {
            return false;
        };
        let key = lhs
            .trim_end_matches([' ', '\t', '"', '\'', ']', ')'])
            .rsplit([' ', '\t', '{', ',', '(', '.'])
            .next()
            .unwrap_or_default();
        [
            "password",
            "passwd",
            "pwd",
            "apikey",
            "api_key",
            "api-key",
            "secret",
            "token",
            "private_key",
            "privatekey",
            "access_key",
            "authkey",
            "auth_key",
            "database_url",
            "authorization",
            "connectionstring",
        ]
        .iter()
        .any(|suffix| key.ends_with(suffix))
    }) || text
        .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_'))
        .any(|word| {
            word.len() >= 20
                && ["sk-", "akia", "asia", "aiza", "eyj"]
                    .iter()
                    .any(|prefix| word.starts_with(prefix))
        })
}

#[derive(Default)]
#[wasm_bindgen]
pub struct ProjectIndex {
    files: Vec<(String, String)>,
    bytes: usize,
}

#[wasm_bindgen]
impl ProjectIndex {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    // File.size is a JS number and can be larger than u32.
    pub fn accepts(&self, path: &str, size: f64) -> bool {
        size.fract() == 0.
            && size > 0.
            && size <= MAX_FILE as f64
            && self.bytes + size as usize <= MAX_PROJECT
            && self.files.len() < MAX_FILES
            && path.len() <= 1024
            && language(&path.to_ascii_lowercase()).is_some()
    }

    pub fn insert(&mut self, path: &str, text: &str) -> Option<String> {
        if !self.accepts(path, text.len() as f64)
            || text
                .bytes()
                .any(|b| b < 32 && !matches!(b, b'\r' | b'\n' | b'\t'))
        {
            return None;
        }
        let path = path.to_lowercase();
        let label = language(&path)?;
        if self.files.iter().any(|(name, _)| name == &path) {
            return None;
        }
        let folded = text.to_lowercase();
        if sensitive(&folded) {
            return None;
        }
        self.files.push((path, folded));
        self.bytes += text.len();
        Some(label.to_owned())
    }

    /// Pairs of zero-based file ID and first one-based hit line. Zero means path only.
    pub fn search(&self, query: &str) -> Vec<u32> {
        let needle = query.trim().to_lowercase();
        let mut results = Vec::new();
        for (id, (name, text)) in self.files.iter().enumerate() {
            let line = if needle.is_empty() {
                0
            } else if let Some(at) = text.find(&needle) {
                1 + text[..at].bytes().filter(|&b| b == b'\n').count() as u32
            } else if name.contains(&needle) {
                0
            } else {
                continue;
            };
            results.extend([id as u32, line]);
        }
        results
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_sensitive_unsafe_generated_and_non_source_paths_before_reading() {
        let index = ProjectIndex::new();
        for path in [
            "/root/Main.ts",
            "C:/Main.ts",
            "a/../b.rs",
            "a\\b.py",
            "a\nb.ts",
            "a//b.ts",
            "app/.env.local.ts",
            "app/.git/config.json",
            "private/id_rsa.pub",
            "Secrets.js",
            "app/credentials.json",
            "proj/service-account.json",
            "a/KEY.pem",
            "src/node_modules/a.js",
            "app/Dist/foo.ts",
            "target/a.rs",
            "coverage/report.html",
            "out.js.map",
            "a.min.js",
            "my-app/package-lock.json",
            "binary.png",
            "a\u{202e}txt.rs",
        ] {
            assert!(!index.accepts(path, 10.), "{path}");
        }
    }

    #[test]
    fn skips_binary_or_sensitive_source_and_keeps_ids_aligned() {
        let mut index = ProjectIndex::new();
        for text in [
            "a\0b",
            "abc\u{1b}",
            "-----BEGIN OPENSSH PRIVATE KEY-----",
            "const apiKey = 'example-value'",
            r#"{"password": "example"}"#,
            "export CLIENT_SECRET=example",
            "Authorization: Bearer example",
            "const token = 'gsk_example'",
            "const temp = 'sk-proj-example'",
            "const url = 'https://user:example@example.org';",
        ] {
            assert_eq!(index.insert("src/main.ts", text), None);
        }
        assert_eq!(
            index.insert("src/main.ts", "const key = 1"),
            Some("TypeScript".into())
        );
        assert_eq!(index.insert("src/main.ts", "dup"), None);
        assert_eq!(index.search(""), vec![0, 0]);
    }

    #[test]
    fn identifies_language_and_searches_names_or_first_matching_line() {
        let mut index = ProjectIndex::new();
        for (path, text, language) in [
            ("app/MAIN.RS", "fn main() {}", "Rust"),
            ("src/Olá.tsx", "\n\r\nAçÃO\nação", "TSX"),
            ("Dockerfile", "FROM scratch", "Dockerfile"),
            ("src/a.lua", "-- main", "Lua"),
        ] {
            assert_eq!(index.insert(path, text), Some(language.into()));
        }
        assert_eq!(index.search(" ação "), vec![1, 3]);
        assert_eq!(index.search("OLÁ"), vec![1, 0]);
        assert_eq!(index.search("main"), vec![0, 1, 3, 1]);
        assert_eq!(index.search("unmatched"), Vec::<u32>::new());
    }

    #[test]
    fn enforces_bounds_in_bytes_and_number_of_files() {
        let mut index = ProjectIndex::new();
        for size in [0., -1., f64::NAN, f64::INFINITY, (MAX_FILE + 1) as f64] {
            assert!(!index.accepts("a.rs", size));
        }
        assert!(index.accepts("a.rs", MAX_FILE as f64));
        assert_eq!(index.insert("a.txt", &"á".repeat(MAX_FILE / 2 + 1)), None);
        for n in 0..MAX_FILES {
            assert!(index.insert(&format!("{n}.py"), "x").is_some());
        }
        assert!(!index.accepts("more.py", 1.));
        let mut full = ProjectIndex::new();
        full.bytes = MAX_PROJECT - 1;
        assert_eq!(full.insert("b.txt", "á"), None);
        assert!(full.insert("a.txt", "z").is_some());
        assert!(!full.accepts("b.txt", 1.));
    }
}
