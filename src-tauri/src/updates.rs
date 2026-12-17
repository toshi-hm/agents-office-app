use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

async fn find_update(app: &AppHandle) -> Result<Option<Update>, String> {
    // A development build is not an app bundle, so there is nothing to replace.
    if cfg!(debug_assertions) {
        return Ok(None);
    }
    let updater = app.updater().map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

/// The version that can be installed, if a newer one is out.
#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(find_update(&app).await?.map(|update| update.version))
}

/// Replaces this app with the newest version, which runs from the next launch.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = find_update(&app)
        .await?
        .ok_or("新しいバージョンが見つかりませんでした")?;
    let mut received = 0;
    let mut shown = 0;
    update
        .download_and_install(
            |chunk, total| {
                received += chunk as u64;
                let percent = received * 100 / total.unwrap_or(u64::MAX).max(1);
                if percent > shown {
                    shown = percent;
                    let _ = app.emit("office:update-progress", percent);
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("アップデートできませんでした: {e}"))?;
    stop_widget_extensions();
    Ok(())
}

/// Extracts PIDs of extension processes launched from `<bundle>/Contents/PlugIns/`.
#[cfg(any(target_os = "macos", test))]
fn find_plugin_pids(ps_output: &str, bundle: &str) -> Vec<u32> {
    let prefix = format!("{}/Contents/PlugIns/", bundle.trim_end_matches('/'));
    let self_pid = std::process::id();
    ps_output
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim_start();
            let split = trimmed.find(char::is_whitespace)?;
            let pid = trimmed[..split].parse::<u32>().ok()?;
            let command = trimmed[split..].trim_start();
            if pid > 0 && pid != self_pid && command.starts_with(&prefix) {
                Some(pid)
            } else {
                None
            }
        })
        .collect()
}

/// Terminates lingering app-extension processes (e.g. WidgetKit) so macOS chronod launches
/// the updated extension bundle instead of rejecting timelines with a bundle version mismatch.
#[cfg(target_os = "macos")]
fn stop_widget_extensions() {
    let Ok(executable) = std::env::current_exe() else {
        return;
    };
    let Some(bundle) = executable.ancestors().nth(3).and_then(|p| p.to_str()) else {
        return;
    };
    let Ok(output) = Command::new("/bin/ps")
        .args(["-axo", "pid=,command="])
        .output()
    else {
        return;
    };
    if !output.status.success() {
        return;
    }
    let ps_output = String::from_utf8_lossy(&output.stdout);
    for pid in find_plugin_pids(&ps_output, bundle) {
        let _ = Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .status();
    }
}

#[cfg(not(target_os = "macos"))]
fn stop_widget_extensions() {}

#[derive(Default)]
pub struct RestartRequested(AtomicBool);

#[tauri::command]
pub fn restart_app(app: AppHandle, requested: State<'_, RestartRequested>) {
    requested.0.store(true, Ordering::Relaxed);
    app.exit(0);
}

/// Called last on exit. `open` starts the app afresh: unlike Tauri's restart it does not repeat
/// the arguments of a login launch, which would leave the window hidden.
pub fn reopen_if_requested(app: &AppHandle) {
    if !app.state::<RestartRequested>().0.load(Ordering::Relaxed) {
        return;
    }
    if let Ok(executable) = std::env::current_exe() {
        // Agents Office.app/Contents/MacOS/agents-office-app
        if let Some(bundle) = executable.ancestors().nth(3) {
            let _ = Command::new("/usr/bin/open").arg("-n").arg(bundle).status();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::find_plugin_pids;

    #[test]
    fn find_plugin_pids_matches_only_bundle_plugins() {
        let bundle = "/Users/someone/Applications/Agents Office.app";
        let self_pid = std::process::id();
        let ps = format!(
            "  123 /Users/someone/Applications/Agents Office.app/Contents/MacOS/agents-office-app\n\
             34564 /Users/someone/Applications/Agents Office.app/Contents/PlugIns/AgentsOfficeWidget.appex/Contents/MacOS/AgentsOfficeWidget -BSServiceDomains {{}}\n\
               456 grep /Users/someone/Applications/Agents Office.app/Contents/PlugIns/AgentsOfficeWidget.appex\n\
               789 /Applications/Other.app/Contents/PlugIns/OtherWidget.appex/Contents/MacOS/OtherWidget\n\
             {self_pid} /Users/someone/Applications/Agents Office.app/Contents/PlugIns/Self.appex/Contents/MacOS/Self\n"
        );
        assert_eq!(find_plugin_pids(&ps, bundle), vec![34564]);
        assert_eq!(find_plugin_pids(&ps, &format!("{bundle}/")), vec![34564]);
    }
}
