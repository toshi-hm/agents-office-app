pub(crate) mod format;
pub(crate) mod model;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State, Wry};
use tauri_plugin_autostart::ManagerExt;

use format::{is_info_menu_id, render_tray};
#[cfg(target_os = "macos")]
use model::TrayIconStatus;
use model::TrayMenuEntry;
pub use model::{TrayRenderCache, TrayState};

/** Passed by the login item so the app starts in the menu bar without opening its window. */
pub const LAUNCHED_AT_LOGIN_ARG: &str = "--launched-at-login";
pub const HIDE_TO_MENUBAR_ID: &str = "hide-to-menubar";
pub(crate) const LAUNCH_AT_LOGIN_ID: &str = "launch-at-login";

pub fn focus_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// Hides the main window and removes the app from the Dock / Cmd+Tab on macOS so the menu bar
/// icon, backend server, and widgets keep running in the background.
pub fn hide_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
        let _ = win.emit("office:window-hidden", ());
    }
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

#[cfg(target_os = "macos")]
pub fn enter_background_mode(app: &AppHandle) {
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

#[cfg(not(target_os = "macos"))]
pub fn enter_background_mode(_app: &AppHandle) {}

fn build_menu(app: &AppHandle, entries: &[TrayMenuEntry]) -> Result<Menu<Wry>, tauri::Error> {
    let menu = Menu::new(app)?;
    for entry in entries {
        match entry {
            TrayMenuEntry::Separator => {
                let separator = PredefinedMenuItem::separator(app)?;
                menu.append(&separator)?;
            }
            TrayMenuEntry::Item { id, label, enabled } => {
                if id == "quit" {
                    // Read on every rebuild, so the check mark follows changes made elsewhere.
                    let on = app.autolaunch().is_enabled().unwrap_or(false);
                    let login = CheckMenuItem::with_id(
                        app,
                        LAUNCH_AT_LOGIN_ID,
                        "ログイン時に裏で起動",
                        true,
                        on,
                        None::<&str>,
                    )?;
                    menu.append(&login)?;
                }
                let item = MenuItem::with_id(app, id, label, *enabled, None::<&str>)?;
                menu.append(&item)?;
            }
        }
    }
    Ok(menu)
}

#[tauri::command]
pub fn update_tray_state(
    app: AppHandle,
    cache: State<'_, TrayRenderCache>,
    state: TrayState,
) -> Result<(), String> {
    let rendered = render_tray(&state);
    let diff = cache.diff(&rendered);
    if !diff.any_changed() {
        return Ok(());
    }

    if let Some(tray) = app.tray_by_id("main-tray") {
        #[cfg(target_os = "macos")]
        if diff.icon_changed {
            let mask = match rendered.icon {
                TrayIconStatus::Normal => None,
                TrayIconStatus::Approval => {
                    Some(include_bytes!("approval-template.png").as_slice())
                }
                TrayIconStatus::Error => Some(include_bytes!("error-template.png").as_slice()),
            };
            let icon = match mask {
                Some(bytes) => {
                    Some(tauri::image::Image::from_bytes(bytes).map_err(|err| err.to_string())?)
                }
                None => app.default_window_icon().cloned(),
            };
            tray.set_icon_with_as_template(icon, mask.is_some())
                .map_err(|err| err.to_string())?;
        }
        if diff.title_changed {
            tray.set_title(Some(&rendered.title))
                .map_err(|err| err.to_string())?;
        }
        if diff.tooltip_changed {
            tray.set_tooltip(Some(&rendered.tooltip))
                .map_err(|err| err.to_string())?;
        }
        if diff.menu_changed {
            let menu = build_menu(&app, &rendered.entries).map_err(|err| err.to_string())?;
            tray.set_menu(Some(menu)).map_err(|err| err.to_string())?;
        }
    }

    cache.store(rendered);
    Ok(())
}

fn toggle_launch_at_login(app: &AppHandle) {
    let autolaunch = app.autolaunch();
    let result = match autolaunch.is_enabled() {
        Ok(true) => autolaunch.disable(),
        Ok(false) => autolaunch.enable(),
        Err(error) => Err(error),
    };
    if let Err(error) = result {
        eprintln!("Failed to change the login item: {error}");
    }
    // The menu toggled its own check mark; rebuild it so the mark shows the real setting.
    if let (Some(tray), Some(cache)) = (
        app.tray_by_id("main-tray"),
        app.try_state::<TrayRenderCache>(),
    ) {
        if let Some(entries) = cache.entries() {
            if let Ok(menu) = build_menu(app, &entries) {
                let _ = tray.set_menu(Some(menu));
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TrayMenuAction {
    FocusMainWindow,
    ToggleMini,
    NewTask,
    Refresh,
    ToggleLaunchAtLogin,
    Quit,
}

pub(crate) fn resolve_tray_menu_action(id: &str) -> Option<TrayMenuAction> {
    match id {
        "show" => Some(TrayMenuAction::FocusMainWindow),
        id if is_info_menu_id(id) => Some(TrayMenuAction::FocusMainWindow),
        "toggle-mini" => Some(TrayMenuAction::ToggleMini),
        "new-task" => Some(TrayMenuAction::NewTask),
        "refresh" => Some(TrayMenuAction::Refresh),
        LAUNCH_AT_LOGIN_ID => Some(TrayMenuAction::ToggleLaunchAtLogin),
        "quit" => Some(TrayMenuAction::Quit),
        _ => None,
    }
}

pub fn setup_tray(app: &AppHandle) -> Result<(), tauri::Error> {
    let initial = render_tray(&TrayState::Loading);
    let menu = build_menu(app, &initial.entries)?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip(&initial.tooltip)
        .show_menu_on_left_click(true)
        .on_menu_event(
            |app, event| match resolve_tray_menu_action(event.id().as_ref()) {
                Some(TrayMenuAction::FocusMainWindow) => focus_main_window(app),
                Some(TrayMenuAction::ToggleMini) => {
                    focus_main_window(app);
                    let _ = app.emit("office:menu-command", "toggle-mini");
                }
                Some(TrayMenuAction::NewTask) => {
                    focus_main_window(app);
                    let _ = app.emit("office:menu-command", "new-task");
                }
                Some(TrayMenuAction::Refresh) => {
                    let _ = app.emit("office:menu-command", "refresh");
                }
                Some(TrayMenuAction::ToggleLaunchAtLogin) => toggle_launch_at_login(app),
                Some(TrayMenuAction::Quit) => app.exit(0),
                None => {}
            },
        );

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon).icon_as_template(false);
    }

    builder.build(app)?;

    if let Some(cache) = app.try_state::<TrayRenderCache>() {
        cache.store(initial);
    }

    Ok(())
}
