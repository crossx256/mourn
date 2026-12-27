//! Desktop notifications without the Tauri notification plugin.
//!
//! The plugin pins zbus 5 on Linux (RUSTSEC-2026-0724) while the app only uses
//! it for simple title/body toasts. Linux uses the freedesktop notification
//! helper directly; Windows uses the native WinRT toast API.

#[cfg(target_os = "windows")]
pub const APP_ID: &str = "bio.mourn.desktop";

#[cfg(target_os = "linux")]
pub fn show(title: &str, body: &str) -> Result<(), ()> {
    std::process::Command::new("notify-send")
        .args(["--app-name", "Mourn", title, body])
        .spawn()
        .map(|_| ())
        .map_err(|_| ())
}

#[cfg(target_os = "windows")]
pub fn show(title: &str, body: &str) -> Result<(), ()> {
    winrt_notification::Toast::new(APP_ID)
        .title(title)
        .text1(body)
        .show()
        .map_err(|_| ())
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
pub fn show(_title: &str, _body: &str) -> Result<(), ()> {
    Err(())
}
