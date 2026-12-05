use std::net::TcpListener;
use std::process::Child;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use super::process::{shutdown_backend, wait_for_backend, BackendLauncher};
use super::BackendConfig;
use crate::native_ops::send_native_notification;

const POLL_INTERVAL: Duration = Duration::from_millis(250);
const STABLE_UPTIME: Duration = Duration::from_secs(60);
const MAX_RESTARTS: u32 = 5;

fn restart_delay(attempts: u32, uptime: Duration) -> Option<(u32, Duration)> {
    let attempts = if uptime >= STABLE_UPTIME { 0 } else { attempts };
    (attempts < MAX_RESTARTS).then(|| (attempts + 1, Duration::from_secs(1 << attempts)))
}

struct BackendState {
    config: Option<BackendConfig>,
    stopping: bool,
}

struct SharedBackend {
    state: Mutex<BackendState>,
    wake: Condvar,
}

impl SharedBackend {
    fn stopping(&self) -> bool {
        self.state.lock().unwrap().stopping
    }

    fn wait_for_stop(&self, duration: Duration) -> bool {
        let state = self.state.lock().unwrap();
        let (state, _) = self
            .wake
            .wait_timeout_while(state, duration, |state| !state.stopping)
            .unwrap();
        state.stopping
    }
}

pub struct ManagedBackend {
    shared: Arc<SharedBackend>,
    monitor: Mutex<Option<JoinHandle<()>>>,
}

impl ManagedBackend {
    pub fn start(app: &AppHandle) -> Result<Self, String> {
        let handle = app.clone();
        Self::start_monitor(BackendLauncher::new(app)?, move || {
            let _ = send_native_notification(
                handle,
                "Agents Office".into(),
                "バックエンドの再起動を中止しました。復旧するにはアプリを開き直してください。"
                    .into(),
            );
        })
    }

    fn start_monitor(
        launcher: BackendLauncher,
        notify: impl FnOnce() + Send + 'static,
    ) -> Result<Self, String> {
        let (child, config) = wait_for_backend(launcher.spawn()?, || false)?;
        let shared = Arc::new(SharedBackend {
            state: Mutex::new(BackendState {
                config: Some(config),
                stopping: false,
            }),
            wake: Condvar::new(),
        });
        let monitor_state = Arc::clone(&shared);
        let monitor = thread::spawn(move || supervise(&monitor_state, &launcher, child, notify));
        Ok(Self {
            shared,
            monitor: Mutex::new(Some(monitor)),
        })
    }

    pub fn config(&self) -> Result<BackendConfig, String> {
        self.shared
            .state
            .lock()
            .unwrap()
            .config
            .clone()
            .ok_or_else(|| "バックエンドに接続できません".to_string())
    }

    pub fn shutdown(&self) {
        {
            let mut state = self.shared.state.lock().unwrap();
            state.stopping = true;
            state.config = None;
            self.shared.wake.notify_all();
        }
        if let Some(monitor) = self.monitor.lock().unwrap().take() {
            let _ = monitor.join();
        }
    }
}

impl Drop for ManagedBackend {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn supervise(
    shared: &SharedBackend,
    launcher: &BackendLauncher,
    mut child: Child,
    notify: impl FnOnce(),
) {
    let mut attempts = 0;
    loop {
        let ready_at = Instant::now();
        while !shared.wait_for_stop(POLL_INTERVAL) {
            match child.try_wait() {
                Ok(None) => continue,
                Ok(Some(status)) => eprintln!("Bun backend exited: {status}"),
                Err(error) => eprintln!("Failed to check Bun backend status: {error}"),
            }
            break;
        }
        let previous = shared.state.lock().unwrap().config.take();
        shutdown_backend(child);
        if shared.stopping() {
            return;
        }
        let mut uptime = ready_at.elapsed();
        loop {
            let Some((next_attempt, delay)) = restart_delay(attempts, uptime) else {
                if !shared.stopping() {
                    notify();
                }
                return;
            };
            attempts = next_attempt;
            uptime = Duration::ZERO;
            if shared.wait_for_stop(delay) {
                return;
            }

            // Keep the previous port out of the OS's ephemeral allocation during startup.
            let previous_address = previous
                .as_ref()
                .and_then(|config| config.base_url.strip_prefix("http://"));
            let _reserved_port =
                previous_address.and_then(|address| TcpListener::bind(address).ok());
            let spawned = {
                let state = shared.state.lock().unwrap();
                if state.stopping {
                    return;
                }
                launcher.spawn()
            };
            match spawned.and_then(|process| wait_for_backend(process, || shared.stopping())) {
                Ok((next_child, config)) => {
                    let mut state = shared.state.lock().unwrap();
                    if state.stopping {
                        drop(state);
                        shutdown_backend(next_child);
                        return;
                    }
                    if config.base_url.strip_prefix("http://") == previous_address {
                        drop(state);
                        shutdown_backend(next_child);
                        eprintln!("Bun backend reused its previous port");
                        continue;
                    }
                    state.config = Some(config);
                    child = next_child;
                    break;
                }
                Err(error) => eprintln!("Failed to restart Bun backend: {error}"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    #[ignore = "requires Bun and workspace dependencies"]
    fn restarts_bun_and_cancels_a_pending_restart_on_shutdown() {
        use std::fs;
        use std::io::{Read, Write};
        use std::net::TcpStream;

        fn backend_pid(config: &BackendConfig) -> String {
            let address = config.base_url.strip_prefix("http://").unwrap();
            let mut stream = TcpStream::connect(address).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            write!(
                stream,
                "GET /api/health HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).unwrap();
            let (_, body) = response.split_once("\r\n\r\n").unwrap();
            serde_json::from_str::<serde_json::Value>(body).unwrap()["pid"].to_string()
        }

        fn kill(pid: &str) {
            assert!(std::process::Command::new("/bin/kill")
                .args(["-KILL", pid])
                .status()
                .unwrap()
                .success());
        }

        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        let result = std::panic::catch_unwind(|| {
            let backend =
                ManagedBackend::start_monitor(BackendLauncher::for_test(&dir), || {}).unwrap();
            let first = backend.config().unwrap();
            let first_pid = backend_pid(&first);
            kill(&first_pid);

            let deadline = Instant::now() + Duration::from_secs(5);
            let second = loop {
                if let Ok(config) = backend.config() {
                    if config.base_url != first.base_url {
                        break config;
                    }
                }
                assert!(Instant::now() < deadline, "backend did not restart");
                thread::sleep(Duration::from_millis(20));
            };
            assert!(first.token != second.token);
            let second_pid = backend_pid(&second);
            assert_ne!(first_pid, second_pid);
            kill(&second_pid);

            let deadline = Instant::now() + Duration::from_secs(1);
            while backend.config().is_ok() {
                assert!(Instant::now() < deadline, "backend exit went unnoticed");
                thread::sleep(Duration::from_millis(20));
            }
            backend.shutdown();
            let log = fs::read_to_string(dir.join("server.log")).unwrap();
            assert_eq!(log.matches("test backend starting").count(), 2);
            assert!(!log.contains(&first.token));
            assert!(!log.contains(&second.token));
        });
        fs::remove_dir_all(dir).unwrap();
        if let Err(error) = result {
            std::panic::resume_unwind(error);
        }
    }

    #[test]
    fn increases_delay_and_stops_after_five_attempts() {
        for (attempt, delay) in [1, 2, 4, 8, 16].into_iter().enumerate() {
            assert_eq!(
                restart_delay(attempt as u32, Duration::ZERO),
                Some((attempt as u32 + 1, Duration::from_secs(delay)))
            );
        }
        assert_eq!(
            restart_delay(5, STABLE_UPTIME - Duration::from_millis(1)),
            None
        );
    }

    #[test]
    fn resets_attempts_after_stable_uptime() {
        assert_eq!(
            restart_delay(5, STABLE_UPTIME),
            Some((1, Duration::from_secs(1)))
        );
    }
}
