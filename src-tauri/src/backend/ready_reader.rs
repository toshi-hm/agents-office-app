use serde::Deserialize;
use std::io::{BufRead, BufReader};
use std::process::{Child, ChildStdout};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use super::widget_reload::reload_widgets;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackendLine {
    #[serde(rename = "type")]
    kind: String,
    base_url: Option<String>,
    message: Option<String>,
}

pub fn spawn_ready_reader(stdout: ChildStdout) -> Receiver<Result<String, String>> {
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    std::thread::spawn(move || {
        read_stdout(BufReader::new(stdout), tx, || {
            reload_widgets();
        })
    });
    rx
}

fn read_stdout(reader: impl BufRead, tx: mpsc::Sender<Result<String, String>>, reload: impl Fn()) {
    let mut announced = false;
    for line_result in reader.split(b'\n') {
        match line_result {
            Ok(line) => {
                if let Ok(parsed) = serde_json::from_slice::<BackendLine>(&line) {
                    match parsed.kind.as_str() {
                        "ready" if !announced => {
                            if let Some(url) = parsed.base_url {
                                announced = true;
                                let _ = tx.send(Ok(url));
                            }
                        }
                        "fatal" if !announced => {
                            announced = true;
                            let _ = tx.send(Err(parsed.message.unwrap_or_default()));
                        }
                        "widget-reload" if announced => {
                            reload();
                        }
                        _ => {}
                    }
                }
            }
            Err(err) => {
                if !announced {
                    let _ = tx.send(Err(format!("error reading backend stdout: {err}")));
                }
                break;
            }
        }
    }
    if !announced {
        let _ = tx.send(Err(
            "Bun backend exited before announcing readiness".to_string()
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn reads_reload_events_after_ready_until_eof() {
        let stdout = b"startup log\n{\"type\":\"widget-reload\"}\n\
            {\"type\":\"ready\",\"baseUrl\":\"http://localhost:1234\"}\n\
            {\"type\":\"widget-reload\"}\nunrelated log\xFF\n{\"type\":\"widget-reload\"}\n";
        let (tx, rx) = mpsc::channel();
        let reloads = Cell::new(0);
        read_stdout(&stdout[..], tx, || reloads.set(reloads.get() + 1));
        assert_eq!(rx.recv().unwrap().unwrap(), "http://localhost:1234");
        assert!(rx.try_recv().is_err());
        assert_eq!(reloads.get(), 2);
    }

    #[test]
    fn passes_on_why_the_backend_refused_to_start() {
        let stdout = "{\"type\":\"fatal\",\"message\":\"使用中です\"}\n".as_bytes();
        let (tx, rx) = mpsc::channel();
        read_stdout(stdout, tx, || {});
        assert_eq!(rx.recv().unwrap().unwrap_err(), "使用中です");
        assert!(rx.recv().is_err());
    }
}

pub fn wait_for_ready_url(
    child: &mut Child,
    rx: Receiver<Result<String, String>>,
    stopping: impl Fn() -> bool,
) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        if stopping() {
            return Err("Bun backend startup cancelled".to_string());
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err("timed out waiting for Bun backend ready handshake".to_string());
        }
        match rx.recv_timeout(remaining.min(Duration::from_millis(250))) {
            Ok(result) => return result,
            Err(RecvTimeoutError::Timeout) => {
                if let Ok(Some(status)) = child.try_wait() {
                    return Err(format!("Bun backend exited early with status {status}"));
                }
            }
            Err(RecvTimeoutError::Disconnected) => {
                return Err("Bun backend stdout closed before ready".to_string());
            }
        }
    }
}
