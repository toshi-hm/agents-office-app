//! The macOS menu bar menus. Items that run an app command send it to the page, which runs it
//! the same way as its keyboard shortcut.

use std::collections::HashMap;

use tauri::menu::{
    AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
    WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Wry};

use crate::tray::{focus_main_window, hide_main_window, HIDE_TO_MENUBAR_ID};

const QUIT_ID: &str = "quit-app";
const OPEN_REPOSITORY_ID: &str = "open-repository";
const OPEN_RELEASES_ID: &str = "open-releases";
const REPOSITORY_URL: &str = "https://github.com/toshi-hm/agents-office-app";
const RELEASES_URL: &str = "https://github.com/toshi-hm/agents-office-app/releases";
/// The tray icon's handler also sees app menu events, so command items get their own ids.
const COMMAND_ID_PREFIX: &str = "app-menu:";

/// The keys the page chose per command, in Tauri's accelerator form such as `Cmd+Shift+M`.
type Shortcuts = HashMap<String, Option<String>>;

/// One menu entry: an app command, or a separator when the command is empty.
type Entry = (&'static str, &'static str);
const SEPARATOR: Entry = ("", "");

const APP_COMMANDS: &[Entry] = &[
    ("open-settings", "設定…"),
    ("open-shortcuts", "キーボードショートカット…"),
];

const REQUEST_COMMANDS: &[Entry] = &[
    ("ask-president", "社長に依頼"),
    ("new-task", "仕事を依頼…"),
    ("new-agent", "社員を追加…"),
    SEPARATOR,
    ("open-schedules", "定期依頼…"),
    ("open-daily-report", "日報…"),
];

const VIEW_COMMANDS: &[Entry] = &[
    ("toggle-mini", "小さなオフィスと切り替え"),
    ("toggle-pin", "最前面に固定"),
    ("cycle-theme", "テーマを切り替え"),
    SEPARATOR,
    ("open-palette", "コマンドパレット…"),
    ("refresh", "再読み込み"),
];

const GO_COMMANDS: &[Entry] = &[
    ("show-agents", "社員の一覧"),
    ("show-tasks", "仕事の一覧"),
    ("search-tasks", "仕事を検索"),
    SEPARATOR,
    ("next-agent", "次の社員"),
    ("previous-agent", "前の社員"),
    SEPARATOR,
    ("show-approval", "承認待ち"),
];

fn command_items(
    app: &AppHandle,
    entries: &[Entry],
    shortcuts: &Shortcuts,
) -> tauri::Result<Vec<Box<dyn IsMenuItem<Wry>>>> {
    entries
        .iter()
        .map(
            |&(command, label)| -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
                if command.is_empty() {
                    return Ok(Box::new(PredefinedMenuItem::separator(app)?));
                }
                let id = format!("{COMMAND_ID_PREFIX}{command}");
                let item = MenuItem::with_id(app, id, label, true, None::<&str>)?;
                // A key the menu cannot show stays page-only.
                if let Some(accelerator) = shortcuts.get(command).cloned().flatten() {
                    let _ = item.set_accelerator(Some(accelerator));
                }
                Ok(Box::new(item))
            },
        )
        .collect()
}

fn submenu(
    app: &AppHandle,
    title: &str,
    items: Vec<Box<dyn IsMenuItem<Wry>>>,
) -> tauri::Result<Submenu<Wry>> {
    let refs: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|item| item.as_ref()).collect();
    Submenu::with_items(app, title, true, &refs)
}

fn boxed<T: IsMenuItem<Wry> + 'static>(item: T) -> Box<dyn IsMenuItem<Wry>> {
    Box::new(item)
}

/// Builds the whole menu again when the keys change: muda cannot take a key off an item.
pub fn setup_app_menu(app: &AppHandle, shortcuts: &Shortcuts) -> tauri::Result<()> {
    let info = app.package_info();
    let name = info.name.clone();
    let about = AboutMetadata {
        name: Some(name.clone()),
        version: Some(info.version.to_string()),
        copyright: app.config().bundle.copyright.clone(),
        ..Default::default()
    };

    let mut app_entries = vec![
        boxed(PredefinedMenuItem::about(
            app,
            Some(&format!("{name} について")),
            Some(about),
        )?),
        boxed(PredefinedMenuItem::separator(app)?),
    ];
    app_entries.extend(command_items(app, APP_COMMANDS, shortcuts)?);
    app_entries.extend([
        boxed(PredefinedMenuItem::separator(app)?),
        boxed(PredefinedMenuItem::services(app, Some("サービス"))?),
        boxed(PredefinedMenuItem::separator(app)?),
        boxed(PredefinedMenuItem::hide(
            app,
            Some(&format!("{name} を隠す")),
        )?),
        boxed(PredefinedMenuItem::hide_others(app, Some("ほかを隠す"))?),
        boxed(PredefinedMenuItem::show_all(app, Some("すべてを表示"))?),
        boxed(PredefinedMenuItem::separator(app)?),
        // Cmd+Q keeps the menu bar icon, backend, and widgets running; quitting is a separate item.
        boxed(MenuItem::with_id(
            app,
            HIDE_TO_MENUBAR_ID,
            "メニューバーに常駐",
            true,
            Some("CmdOrCtrl+Q"),
        )?),
        boxed(MenuItem::with_id(
            app,
            QUIT_ID,
            format!("{name} を終了"),
            true,
            None::<&str>,
        )?),
    ]);

    let edit = vec![
        boxed(PredefinedMenuItem::undo(app, Some("取り消す"))?),
        boxed(PredefinedMenuItem::redo(app, Some("やり直す"))?),
        boxed(PredefinedMenuItem::separator(app)?),
        boxed(PredefinedMenuItem::cut(app, Some("カット"))?),
        boxed(PredefinedMenuItem::copy(app, Some("コピー"))?),
        boxed(PredefinedMenuItem::paste(app, Some("ペースト"))?),
        boxed(PredefinedMenuItem::select_all(app, Some("すべてを選択"))?),
    ];

    let mut view = command_items(app, VIEW_COMMANDS, shortcuts)?;
    view.extend([
        boxed(PredefinedMenuItem::separator(app)?),
        boxed(PredefinedMenuItem::fullscreen(
            app,
            Some("フルスクリーンにする"),
        )?),
    ]);

    let window = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        "ウインドウ",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("しまう"))?,
            &PredefinedMenuItem::maximize(app, Some("拡大／縮小"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, Some("ウインドウを閉じる"))?,
        ],
    )?;

    let help = Submenu::with_id_and_items(
        app,
        HELP_SUBMENU_ID,
        "ヘルプ",
        true,
        &[
            &MenuItem::with_id(
                app,
                OPEN_REPOSITORY_ID,
                "使い方（README）",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, OPEN_RELEASES_ID, "リリースノート", true, None::<&str>)?,
        ],
    )?;

    let menu = Menu::with_items(
        app,
        &[
            &submenu(app, &name, app_entries)?,
            &submenu(
                app,
                "依頼",
                command_items(app, REQUEST_COMMANDS, shortcuts)?,
            )?,
            &submenu(app, "編集", edit)?,
            &submenu(app, "表示", view)?,
            &submenu(app, "移動", command_items(app, GO_COMMANDS, shortcuts)?)?,
            &window,
            &help,
        ],
    )?;
    app.set_menu(menu)?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AppMenuAction<'a> {
    HideToMenubar,
    Quit,
    OpenUrl(&'static str),
    Command(&'a str),
}

pub(crate) fn resolve_app_menu_action(id: &str) -> Option<AppMenuAction<'_>> {
    match id {
        HIDE_TO_MENUBAR_ID => Some(AppMenuAction::HideToMenubar),
        QUIT_ID => Some(AppMenuAction::Quit),
        OPEN_REPOSITORY_ID => Some(AppMenuAction::OpenUrl(REPOSITORY_URL)),
        OPEN_RELEASES_ID => Some(AppMenuAction::OpenUrl(RELEASES_URL)),
        id => {
            let command = id.strip_prefix(COMMAND_ID_PREFIX)?;
            let known = [APP_COMMANDS, REQUEST_COMMANDS, VIEW_COMMANDS, GO_COMMANDS]
                .concat()
                .iter()
                .any(|&(known, _)| !known.is_empty() && known == command);
            known.then_some(AppMenuAction::Command(command))
        }
    }
}

pub fn handle_menu_event(app: &AppHandle, id: &str) {
    match resolve_app_menu_action(id) {
        Some(AppMenuAction::HideToMenubar) => hide_main_window(app),
        Some(AppMenuAction::Quit) => app.exit(0),
        Some(AppMenuAction::OpenUrl(url)) => open_url(url),
        Some(AppMenuAction::Command(command)) => {
            focus_main_window(app);
            let _ = app.emit("office:menu-command", command);
        }
        None => {}
    }
}

fn open_url(url: &'static str) {
    // Waits on a worker thread so the finished `open` does not stay behind as a zombie.
    tauri::async_runtime::spawn_blocking(move || {
        let _ = std::process::Command::new("/usr/bin/open")
            .arg(url)
            .status();
    });
}

/// Shows the keys the user chose next to the menu items.
#[tauri::command]
pub fn set_menu_shortcuts(app: AppHandle, shortcuts: Shortcuts) -> Result<(), String> {
    setup_app_menu(&app, &shortcuts).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tray::format::render_tray;
    use crate::tray::model::{TrayAgentItem, TrayMenuEntry, TrayState, TraySummary, TrayTaskItem};
    use crate::tray::{resolve_tray_menu_action, TrayMenuAction, LAUNCH_AT_LOGIN_ID};

    #[test]
    fn app_menu_ids_resolve_cleanly_and_never_trigger_tray_handler() {
        assert_eq!(
            resolve_app_menu_action(HIDE_TO_MENUBAR_ID),
            Some(AppMenuAction::HideToMenubar)
        );
        assert_eq!(resolve_app_menu_action(QUIT_ID), Some(AppMenuAction::Quit));
        assert_eq!(
            resolve_app_menu_action(OPEN_REPOSITORY_ID),
            Some(AppMenuAction::OpenUrl(REPOSITORY_URL))
        );
        assert_eq!(
            resolve_app_menu_action(OPEN_RELEASES_ID),
            Some(AppMenuAction::OpenUrl(RELEASES_URL))
        );

        let mut all_ids = vec![
            HIDE_TO_MENUBAR_ID.to_string(),
            QUIT_ID.to_string(),
            OPEN_REPOSITORY_ID.to_string(),
            OPEN_RELEASES_ID.to_string(),
        ];
        for &(command, _) in [APP_COMMANDS, REQUEST_COMMANDS, VIEW_COMMANDS, GO_COMMANDS]
            .concat()
            .iter()
        {
            if command.is_empty() {
                continue;
            }
            let id = format!("{COMMAND_ID_PREFIX}{command}");
            assert_eq!(
                resolve_app_menu_action(&id),
                Some(AppMenuAction::Command(command)),
                "app menu command id {id} should resolve"
            );
            all_ids.push(id);
        }

        for id in &all_ids {
            assert_eq!(
                resolve_tray_menu_action(id),
                None,
                "app menu id {id} must not be handled by the tray menu listener"
            );
        }

        assert_eq!(resolve_app_menu_action("app-menu:unknown"), None);
        assert_eq!(resolve_app_menu_action(""), None);
    }

    #[test]
    fn tray_menu_ids_resolve_cleanly_and_never_trigger_app_menu_handler() {
        let ready = TrayState::Ready {
            summary: TraySummary {
                slots_used: 1,
                slots_total: 4,
                running_count: 1,
                pending_approvals: 0,
                error_count: 0,
                running_tasks: 1,
                queued_tasks: 0,
                waiting_approval_tasks: 0,
            },
            active_tasks: vec![TrayTaskItem {
                agent_name: "社長".to_string(),
                title: "確認".to_string(),
                status_label: "実行中".to_string(),
            }],
            hidden_active_task_count: 1,
            agents: vec![TrayAgentItem {
                display_name: "社長".to_string(),
                activity_label: "実行中".to_string(),
            }],
        };

        let states = [
            TrayState::Loading,
            TrayState::Reconnecting,
            TrayState::Offline,
            ready,
        ];
        for state in &states {
            for entry in render_tray(state).entries {
                let TrayMenuEntry::Item { id, enabled, .. } = entry else {
                    continue;
                };
                assert_eq!(
                    resolve_app_menu_action(&id),
                    None,
                    "tray menu id {id} must not be handled by the app menu listener"
                );
                if enabled {
                    assert!(
                        resolve_tray_menu_action(&id).is_some(),
                        "enabled tray menu id {id} should have a tray action"
                    );
                } else {
                    assert_eq!(
                        resolve_tray_menu_action(&id),
                        None,
                        "disabled tray header id {id} should not resolve to an action"
                    );
                }
            }
        }

        assert_eq!(
            resolve_tray_menu_action("show"),
            Some(TrayMenuAction::FocusMainWindow)
        );
        assert_eq!(
            resolve_tray_menu_action("toggle-mini"),
            Some(TrayMenuAction::ToggleMini)
        );
        assert_eq!(
            resolve_tray_menu_action("new-task"),
            Some(TrayMenuAction::NewTask)
        );
        assert_eq!(
            resolve_tray_menu_action("refresh"),
            Some(TrayMenuAction::Refresh)
        );
        assert_eq!(
            resolve_tray_menu_action(LAUNCH_AT_LOGIN_ID),
            Some(TrayMenuAction::ToggleLaunchAtLogin)
        );
        assert_eq!(resolve_tray_menu_action("quit"), Some(TrayMenuAction::Quit));
        assert_eq!(resolve_app_menu_action(LAUNCH_AT_LOGIN_ID), None);
    }

    #[test]
    fn info_plist_declares_japanese_localization() {
        let plist = include_str!("../Info.plist");
        assert!(plist.contains("<key>CFBundleDevelopmentRegion</key>"));
        assert!(plist.contains("<key>CFBundleLocalizations</key>"));
        assert!(plist.contains("<string>ja</string>"));
    }
}
