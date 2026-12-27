//! Opens the small set of trusted external pages the frontend may hand us.
//!
//! The Tauri opener plugin pulled a D-Bus client stack into the desktop build
//! for a feature we never used (revealing files in a file manager). Keep the
//! one operation we do need here, with the host restricted to Mourn's own
//! domain and no shell interpolation.

use std::process::Command;

fn validate_url(url: &str) -> Result<&str, &'static str> {
    let url = url.trim();
    if url.is_empty() || url.len() > 512 {
        return Err("invalid external url");
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("invalid external url");
    }
    let Some(rest) = url.strip_prefix("https://") else {
        return Err("only https urls may be opened");
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if !matches!(host, "mourn.live" | "www.mourn.live") {
        return Err("external url host is not allowed");
    }
    if !url
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"-._~:/?#[]@!$&'()*+,;=%".contains(&b))
    {
        return Err("invalid external url characters");
    }
    Ok(url)
}

#[cfg(target_os = "linux")]
fn launch(url: &str) -> Result<(), String> {
    Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "failed to open external url".into())
}

#[cfg(target_os = "windows")]
fn launch(url: &str) -> Result<(), String> {
    Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()
        .map(|_| ())
        .map_err(|_| "failed to open external url".into())
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn launch(_url: &str) -> Result<(), String> {
    Err("opening external urls is unsupported on this platform".into())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let url = validate_url(&url).map_err(str::to_string)?;
    launch(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_trusted_https_pages_are_allowed() {
        assert!(validate_url("https://mourn.live/download").is_ok());
        assert!(validate_url("https://www.mourn.live/download?from=app").is_ok());
        assert!(validate_url("http://mourn.live/download").is_err());
        assert!(validate_url("https://evil.example/mourn.live").is_err());
        assert!(validate_url("https://mourn.live.evil.example/").is_err());
        assert!(validate_url("https://mourn.live/download\n--flag").is_err());
        assert!(validate_url("javascript:alert(1)").is_err());
    }
}
