use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use super::locate::{build_enriched_path, bundled_bun, find_bun_binary, resolve_server_entry};
use super::log::open_server_log;
use super::ready_reader::{spawn_ready_reader, wait_for_ready_url};
use super::BackendConfig;

#[cfg(unix)]
const GRACEFUL_SHUTDOWN_TIMEOUT: Duration = Duration::from_millis(1500);

pub struct BackendLauncher {
    bun: PathBuf,
    entry: PathBuf,
    cwd: PathBuf,
    data_dir: PathBuf,
    log_dir: PathBuf,
}

impl BackendLauncher {
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        let (entry, cwd) = resolve_server_entry(app)?;
        let data_dir = match std::env::var_os("AGENTS_OFFICE_DATA_DIR") {
            Some(dir) if !dir.is_empty() => PathBuf::from(dir),
            _ => app
                .path()
                .app_data_dir()
                .map_err(|e| format!("failed to resolve app data dir: {e}"))?,
        };
        std::fs::create_dir_all(&data_dir)
            .map_err(|e| format!("failed to create app data dir: {e}"))?;
        let log_dir = app
            .path()
            .home_dir()
            .map_err(|e| format!("failed to resolve home dir: {e}"))?
            .join("Library/Logs/AgentsOffice");
        Ok(Self {
            bun: bundled_bun(app).unwrap_or_else(find_bun_binary),
            entry,
            cwd,
            data_dir,
            log_dir,
        })
    }

    #[cfg(all(test, unix))]
    pub(super) fn for_test(dir: &std::path::Path) -> Self {
        let cwd = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap();
        let server = cwd.join("apps/server/src/index.ts");
        let entry = dir.join("backend.ts");
        let server = serde_json::to_string(server.to_str().unwrap()).unwrap();
        std::fs::write(
            &entry,
            format!("console.error('test backend starting');\nawait import({server});"),
        )
        .unwrap();
        Self {
            bun: find_bun_binary(),
            entry,
            cwd: cwd.to_path_buf(),
            data_dir: dir.to_path_buf(),
            log_dir: dir.to_path_buf(),
        }
    }

    pub fn spawn(&self) -> Result<(Child, String), String> {
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let log = open_server_log(&self.log_dir)
            .map_err(|e| format!("failed to open Bun backend log: {e}"))?;
        let child = Command::new(&self.bun)
            .arg("run")
            .arg(&self.entry)
            .current_dir(&self.cwd)
            .env("PATH", build_enriched_path())
            .env("AGENTS_OFFICE_PORT", "0")
            .env("AGENTS_OFFICE_TOKEN", &token)
            .env("AGENTS_OFFICE_DATA_DIR", &self.data_dir)
            .env("AGENTS_OFFICE_PARENT_PID", std::process::id().to_string())
            .stdout(Stdio::piped())
            .stderr(log)
            .spawn()
            .map_err(|e| format!("failed to spawn Bun backend ({}): {e}", self.bun.display()))?;
        Ok((child, token))
    }
}

pub fn wait_for_backend(
    (mut child, token): (Child, String),
    stopping: impl Fn() -> bool,
) -> Result<(Child, BackendConfig), String> {
    let ready = child
        .stdout
        .take()
        .ok_or_else(|| "failed to capture Bun backend stdout".to_string())
        .and_then(|stdout| wait_for_ready_url(&mut child, spawn_ready_reader(stdout), stopping));
    match ready {
        Ok(base_url) => Ok((
            child,
            BackendConfig {
                base_url,
                token,
                platform: "macos",
            },
        )),
        Err(error) => {
            shutdown_backend(child);
            Err(error)
        }
    }
}

#[cfg(unix)]
fn send_sigterm(child: &Child) {
    let _ = Command::new("/bin/kill")
        .args(["-TERM", &child.id().to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

pub fn shutdown_backend(mut child: Child) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        return;
    }
    #[cfg(unix)]
    {
        send_sigterm(&child);
        let deadline = Instant::now() + GRACEFUL_SHUTDOWN_TIMEOUT;
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}
