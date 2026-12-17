//! The macOS menu bar menus. Items that run an app command send it to the page, which runs it
//! the same way as its keyboard shortcut.

use std::collections::HashMap;

use tauri::menu::{
    AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
    WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Manager, State, Wry};

use crate::tray::{focus_main_window, hide_main_window, HIDE_TO_MENUBAR_ID};

const QUIT_ID: &str = "quit-app";
const OPEN_REPOSITORY_ID: &str = "open-repository";
const OPEN_RELEASES_ID: &str = "open-releases";
const REPOSITORY_URL: &str = "https://github.com/toshi-hm/agents-office-app";
const RELEASES_URL: &str = "https://github.com/toshi-hm/agents-office-app/releases";
/// The tray icon's handler also sees app menu events, so command items get their own ids.
const COMMAND_ID_PREFIX: &str = "app-menu:";

/// Menu items per command, so the page can show the keys the user chose.
#[derive(Default)]
pub struct CommandMenuItems(HashMap<String, MenuItem<Wry>>);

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
    items: &mut CommandMenuItems,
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
                items.0.insert(command.to_string(), item.clone());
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

pub fn setup_app_menu(app: &AppHandle) -> tauri::Result<()> {
    let mut items = CommandMenuItems::default();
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
    app_entries.extend(command_items(app, APP_COMMANDS, &mut items)?);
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

    let mut view = command_items(app, VIEW_COMMANDS, &mut items)?;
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
                command_items(app, REQUEST_COMMANDS, &mut items)?,
            )?,
            &submenu(app, "編集", edit)?,
            &submenu(app, "表示", view)?,
            &submenu(app, "移動", command_items(app, GO_COMMANDS, &mut items)?)?,
            &window,
            &help,
        ],
    )?;
    app.set_menu(menu)?;
    app.manage(items);
    Ok(())
}

pub fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        HIDE_TO_MENUBAR_ID => hide_main_window(app),
        QUIT_ID => app.exit(0),
        OPEN_REPOSITORY_ID => open_url(REPOSITORY_URL),
        OPEN_RELEASES_ID => open_url(RELEASES_URL),
        id => {
            let Some(command) = id.strip_prefix(COMMAND_ID_PREFIX) else {
                return;
            };
            if app
                .try_state::<CommandMenuItems>()
                .is_some_and(|items| items.0.contains_key(command))
            {
                focus_main_window(app);
                let _ = app.emit("office:menu-command", command);
            }
        }
    }
}

fn open_url(url: &str) {
    let _ = std::process::Command::new("open").arg(url).spawn();
}

/// Shows the keys the user chose next to the menu items. A key the menu cannot show is left off;
/// the page still handles it.
#[tauri::command]
pub fn set_menu_shortcuts(
    items: State<'_, CommandMenuItems>,
    shortcuts: HashMap<String, Option<String>>,
) {
    for (command, item) in &items.0 {
        let accelerator = shortcuts.get(command).cloned().flatten();
        if item.set_accelerator(accelerator.as_deref()).is_err() {
            let _ = item.set_accelerator(None::<&str>);
        }
    }
}
