use std::path::PathBuf;
use std::process::Command;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;

const MACOS_OPEN_BIN: &str = "/usr/bin/open";
const FULL_DISK_ACCESS_PANE: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

fn require_directory(path: &str) -> Result<PathBuf, String> {
    let target = PathBuf::from(path);
    if !target.is_dir() {
        return Err(format!("directory does not exist: {path}"));
    }
    Ok(target)
}

#[tauri::command]
pub fn send_native_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| e.to_string())
}

/// Says why the app cannot start. The app is about to exit, so another process shows the alert;
/// the text is passed as an argument, never as script.
pub fn show_startup_error(message: &str) {
    let _ = Command::new("/usr/bin/osascript")
        .args([
            "-e",
            "on run argv",
            "-e",
            "display alert \"Agents Office を起動できませんでした\" message (item 1 of argv)",
            "-e",
            "end run",
            message,
        ])
        .spawn();
}

#[tauri::command]
pub fn open_path_in_finder(path: String) -> Result<(), String> {
    let target = require_directory(&path)?;
    Command::new(MACOS_OPEN_BIN)
        .arg("--")
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn open_path_in_terminal(path: String) -> Result<(), String> {
    let target = require_directory(&path)?;
    Command::new(MACOS_OPEN_BIN)
        .args(["-a", "Terminal", "--"])
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Only web pages: `open` would also launch files and other apps.
fn is_web_url(url: &str) -> bool {
    url.len() > "https://".len()
        && url.starts_with("https://")
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Opens a pull request in the default browser. The app window itself follows no links.
#[tauri::command]
pub async fn open_pull_request(url: String) -> Result<(), String> {
    if !is_web_url(&url) {
        return Err(format!("not a web address: {url}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let status = Command::new(MACOS_OPEN_BIN)
            .arg(&url)
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("open exited with {status}"))
        }
    })
    .await
    .map_err(|e| format!("opening the pull request failed: {e}"))?
}

/// Opens the System Settings pane where the user grants Full Disk Access. The app cannot grant it.
#[tauri::command]
pub async fn open_full_disk_access_settings() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let status = Command::new(MACOS_OPEN_BIN)
            .arg(FULL_DISK_ACCESS_PANE)
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("open exited with {status}"))
        }
    })
    .await
    .map_err(|e| format!("opening System Settings failed: {e}"))?
}

#[tauri::command]
pub async fn pick_workspace_directory(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file();
        if let Some(dir) = default_path {
            let p = PathBuf::from(dir);
            if p.is_dir() {
                builder = builder.set_directory(p);
            }
        }
        builder.blocking_pick_folder().map(|p| p.to_string())
    })
    .await
    .map_err(|e| format!("folder picker task failed: {e}"))
}

/// Files to attach to a request; an empty list when the picker is cancelled.
#[tauri::command]
pub async fn pick_attachment_files(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .map(|p| p.to_string())
            .collect()
    })
    .await
    .map_err(|e| format!("file picker task failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::is_web_url;

    #[test]
    fn opens_only_web_addresses() {
        assert!(is_web_url("https://github.com/org/repo/pull/1"));
        for url in [
            "https://",
            "http://example.com",
            "file:///etc/passwd",
            "/Applications",
            "-a Terminal",
            "https://a b",
        ] {
            assert!(!is_web_url(url), "{url}");
        }
    }
}
