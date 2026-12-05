mod locate;
mod log;
mod process;
mod ready_reader;
mod supervisor;
mod widget_reload;

use serde::Serialize;
use tauri::State;

pub use supervisor::ManagedBackend;
pub use widget_reload::reload_widgets;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendConfig {
    pub base_url: String,
    pub token: String,
    pub platform: &'static str,
}

#[tauri::command]
pub fn get_backend_config(backend: State<'_, ManagedBackend>) -> Result<BackendConfig, String> {
    backend.config()
}
