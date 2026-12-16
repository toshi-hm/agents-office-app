mod backend;
mod native_ops;
mod tray;
mod updates;
mod window;

use tauri::{Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

use backend::{get_backend_config, reload_widgets, ManagedBackend};
use native_ops::{
    open_full_disk_access_settings, open_path_in_finder, open_path_in_terminal,
    pick_attachment_files, pick_workspace_directory, send_native_notification,
};
use tray::{
    focus_main_window, setup_tray, update_tray_state, TrayRenderCache, LAUNCHED_AT_LOGIN_ARG,
};
use updates::{
    check_for_update, install_update, reopen_if_requested, restart_app, RestartRequested,
};
use window::{set_always_on_top, set_window_mode, WindowLayoutState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(unix)]
    let mut exit_signals = signal_hook::iterator::Signals::new([
        signal_hook::consts::SIGTERM,
        signal_hook::consts::SIGINT,
    ])
    .expect("failed to register application exit signals");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![LAUNCHED_AT_LOGIN_ARG]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(RestartRequested::default())
        .manage(WindowLayoutState::new())
        .manage(TrayRenderCache::default())
        .setup(|app| {
            let handle = app.handle().clone();
            setup_tray(&handle)?;
            let backend = ManagedBackend::start(&handle).map_err(std::io::Error::other)?;
            app.manage(backend);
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
                    let _ = window.emit("office:window-hidden", ());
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
            pick_attachment_files,
            update_tray_state,
            check_for_update,
            install_update,
            restart_app,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Agents Office Tauri application");

    #[cfg(unix)]
    {
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            if let Some(signal) = exit_signals.forever().next() {
                handle.exit(128 + signal);
            }
        });
    }

    app.run(|app_handle, event| match event {
        // Clicking the Dock icon brings back a closed window.
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => focus_main_window(app_handle),
        RunEvent::Exit => {
            app_handle.state::<ManagedBackend>().shutdown();
            if reload_widgets() {
                // Leave the host alive briefly while WidgetKit delivers its XPC request.
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            reopen_if_requested(app_handle);
        }
        _ => {}
    });
}
