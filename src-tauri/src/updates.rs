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
        .map_err(|e| format!("アップデートできませんでした: {e}"))
}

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
