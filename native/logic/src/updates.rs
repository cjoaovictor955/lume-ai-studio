//! Rules shared by Pages, Android and Windows. The browser still performs
//! the requests and the installed launcher verifies the download.
use super::*;

const MINUTE: f64 = 60_000.;
const REPO: &str = "cjoaovictor955/lume-ai-studio";
const MAX_PACKAGE: f64 = (64 * 1024 * 1024) as f64;

fn parse(text: &str) -> Option<[u32; 3]> {
    let mut parts = text.split('.');
    let mut version = [0; 3];
    for value in &mut version {
        let next = parts.next()?;
        if !(1..=5).contains(&next.len()) || !next.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        *value = next.parse().ok()?;
    }
    parts.next().is_none().then_some(version)
}

// Only the locally installed build can be a release candidate. The updater
// still accepts downloads exclusively from numeric, stable release tags.
fn installed(text: &str) -> Option<([u32; 3], bool)> {
    let Some((base, sequence)) = text.split_once("-rc.") else {
        return Some((parse(text)?, false));
    };
    if !(1..=5).contains(&sequence.len())
        || sequence.starts_with('0')
        || !sequence.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    Some((parse(base)?, true))
}

#[wasm_bindgen]
pub fn update_due(last: f64, now: f64, foreground: bool, failures: u32) -> bool {
    let minutes = match failures {
        0 if foreground => 1,
        1..=3 => 1 << (failures - 1),
        _ => 5,
    };
    !last.is_finite() || last == 0. || now < last || now - last >= f64::from(minutes) * MINUTE
}

fn invalid() -> JsValue {
    err("Versão inválida.")
}
fn newer(latest: &str, current: &str) -> Result<bool, JsValue> {
    let latest = parse(latest).ok_or_else(invalid)?;
    let (base, candidate) = installed(current).ok_or_else(invalid)?;
    Ok(latest > base || (candidate && latest == base))
}

#[wasm_bindgen]
pub fn site_newer(latest: &JsValue, current: &str) -> Result<bool, JsValue> {
    let latest = latest.as_string().ok_or_else(invalid)?;
    // A locally served preview can report its own version. It must never
    // trigger navigation to a different candidate.
    if latest == current && installed(current).is_some() {
        return Ok(false);
    }
    newer(&latest, current)
}

#[wasm_bindgen]
pub fn release_endpoint() -> String {
    format!("https://api.github.com/repos/{REPO}/releases/latest")
}

fn valid_hash(digest: &str) -> Option<&str> {
    let hash = digest.strip_prefix("sha256:")?;
    (hash.len() == 64
        && hash
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)))
    .then_some(hash)
}

#[wasm_bindgen]
pub fn release_for(data: &JsValue, windows: bool, current: &str) -> Result<JsValue, JsValue> {
    if get(data, "draft") != false || get(data, "prerelease") != false {
        return Err(invalid());
    }
    let tag = get(data, "tag_name").as_string().ok_or_else(invalid)?;
    let next = tag.strip_prefix('v').ok_or_else(invalid)?;
    if !newer(next, current)? {
        return Ok(JsValue::UNDEFINED);
    }
    let bad_asset = || err("Arquivo de atualização inválido.");
    let name = if windows { "Lume.exe" } else { "Lume.apk" };
    // Derive the only acceptable URL independently of the server's assets.
    let url = format!("https://github.com/{REPO}/releases/download/{tag}/{name}");
    let files = get(data, "assets");
    if !Array::is_array(&files) {
        return Err(bad_asset());
    }
    let mut candidates = files
        .unchecked_ref::<Array>()
        .iter()
        .filter(|file| get(file, "name") == name);
    let file = candidates.next().ok_or_else(bad_asset)?;
    let size = get(&file, "size").as_f64().ok_or_else(bad_asset)?;
    if candidates.next().is_some()
        || get(&file, "browser_download_url").as_string().as_ref() != Some(&url)
        || size.fract() != 0.
        || !(1.0..=MAX_PACKAGE).contains(&size)
    {
        return Err(bad_asset());
    }
    let digest = get(&file, "digest").as_string().ok_or_else(bad_asset)?;
    let hash = valid_hash(&digest).ok_or_else(bad_asset)?;
    Ok(obj(&[
        ("version", next.into()),
        ("url", url.into()),
        ("hash", hash.into()),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_compare_numerically_and_reject_non_release_tags() {
        assert!(parse("1.21.0") > parse("1.9.20"));
        for invalid in [
            "",
            "1.2",
            "v1.2.3",
            "1.2.+3",
            "1.2.3/..",
            "1.0.0-rc",
            "1.2.333333",
            "1.2.0\n",
        ] {
            assert_eq!(parse(invalid), None)
        }
    }
    #[test]
    fn installed_candidate_accepts_the_first_stable_of_its_series() {
        assert_eq!(installed("1.23.0-rc.7"), Some(([1, 23, 0], true)));
        assert_eq!(installed("1.23.0"), Some(([1, 23, 0], false)));
        assert!(newer("1.23.0", "1.23.0-rc.7").unwrap());
        assert!(!newer("1.22.1", "1.23.0-rc.7").unwrap());
        assert!(!newer("1.23.0", "1.23.0").unwrap());
        for suffix in ["", "0", "01", "1.rc.2", "+1", "9 ", "123456"] {
            assert!(installed(&format!("1.23.0-rc.{suffix}")).is_none());
        }
        assert_eq!(parse("1.23.0-rc.7"), None);
    }
    #[test]
    fn hashes_have_fixed_case_prefix_and_length() {
        let data = "0a".repeat(32);
        assert_eq!(valid_hash(&format!("sha256:{data}")), Some(data.as_str()));
        assert_eq!(valid_hash(&format!("sha256:{data}0")), None);
        assert_eq!(valid_hash(&format!("sha256:{}", data.to_uppercase())), None);
    }
    #[test]
    fn backoff_is_bounded_even_after_many_failures() {
        assert!(!update_due(1., 300000., true, u32::MAX));
        assert!(update_due(1., 300001., false, u32::MAX));
        assert!(update_due(5000., 4500., false, 0));
    }
}
