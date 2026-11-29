mod backend;
mod native_ops;
mod tray;
mod window;

use std::process::Child;
use std::sync::{Arc, Mutex};
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

use backend::{
    get_backend_config, reload_widgets, shutdown_backend, spawn_bun_backend, ManagedBackend,
};
use native_ops::{
    open_full_disk_access_settings, open_path_in_finder, open_path_in_terminal,
    pick_workspace_directory, send_native_notification,
};
use tray::{
    focus_main_window, setup_tray, update_tray_state, TrayRenderCache, LAUNCHED_AT_LOGIN_ARG,
};
use window::{set_always_on_top, set_window_mode, WindowLayoutState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let backend_child_holder: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let shutdown_ref = Arc::clone(&backend_child_holder);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![LAUNCHED_AT_LOGIN_ARG]),
        ))
        .manage(WindowLayoutState::new())
        .manage(TrayRenderCache::default())
        .setup(move |app| {
            let handle = app.handle().clone();
            let backend = spawn_bun_backend(&handle)
                .map_err(|err| std::io::Error::new(std::io::ErrorKind::Other, err))?;

            if let (Ok(mut target), Ok(mut source)) =
                (backend_child_holder.lock(), backend.child.lock())
            {
                *target = source.take();
            }

            app.manage(ManagedBackend {
                base_url: backend.base_url,
                token: backend.token,
                child: Arc::clone(&backend_child_holder),
            });

            setup_tray(&handle)?;
            // The window starts hidden (tauri.conf.json) so a login launch stays in the menu bar.
            if !std::env::args().any(|arg| arg == LAUNCHED_AT_LOGIN_ARG) {
                focus_main_window(&handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps the app in the menu bar, so the widgets stay up to date.
            // Quit from the menu bar or with Cmd+Q.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_backend_config,
            set_window_mode,
            set_always_on_top,
            send_native_notification,
            open_path_in_finder,
            open_path_in_terminal,
            open_full_disk_access_settings,
            pick_workspace_directory,
            update_tray_state,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Agents Office Tauri application");

    app.run(move |app_handle, event| match event {
        // Clicking the Dock icon brings back a closed window.
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => focus_main_window(app_handle),
        RunEvent::Exit => {
            shutdown_backend(&shutdown_ref);
            if reload_widgets() {
                // Leave the host alive briefly while WidgetKit delivers its XPC request.
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
        }
        _ => {}
    });
}
