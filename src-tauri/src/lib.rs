mod app_menu;
mod backend;
mod native_ops;
mod tray;
mod updates;
mod window;

use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

use backend::{get_backend_config, reload_widgets, ManagedBackend};
use native_ops::{
    open_full_disk_access_settings, open_path_in_finder, open_path_in_terminal, open_pull_request,
    pick_attachment_files, pick_workspace_directory, send_native_notification, show_startup_error,
};
use tray::{
    enter_background_mode, focus_main_window, hide_main_window, setup_tray, update_tray_state,
    TrayRenderCache, LAUNCHED_AT_LOGIN_ARG,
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
            app_menu::setup_app_menu(&handle, &Default::default())?;
            setup_tray(&handle)?;
            let backend = ManagedBackend::start(&handle).map_err(|error| {
                show_startup_error(&error);
                std::io::Error::other(error)
            })?;
            app.manage(backend);
            // The window starts hidden (tauri.conf.json) so a login launch stays in the menu bar
            // without appearing in the Dock.
            if std::env::args().any(|arg| arg == LAUNCHED_AT_LOGIN_ARG) {
                enter_background_mode(&handle);
            } else {
                focus_main_window(&handle);
            }
            Ok(())
        })
        .on_menu_event(|app, event| app_menu::handle_menu_event(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            // Closing the window hides it from the Dock and keeps the app in the menu bar, so the
            // widgets and menu bar stay up to date. Quit from the menu bar to stop completely.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    hide_main_window(window.app_handle());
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
            open_pull_request,
            open_full_disk_access_settings,
            pick_workspace_directory,
            pick_attachment_files,
            update_tray_state,
            app_menu::set_menu_shortcuts,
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
