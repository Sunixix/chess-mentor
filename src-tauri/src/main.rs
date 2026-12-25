#![windows_subsystem = "windows"]
mod bridge;
mod storage;
use bridge::*;
use std::{path::PathBuf, sync::Mutex};
use storage::*;
use tauri::{
    menu::{Menu, MenuItem, SubmenuBuilder},
    Emitter, Manager,
};

fn menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item =
        |id: &str, title: &str, key: &str| MenuItem::with_id(app, id, title, true, Some(key));
    let game = SubmenuBuilder::new(app, "Партия")
        .item(&item("new", "Новая партия", "Ctrl+N")?)
        .item(&item("file-open", "Открыть PGN или FEN…", "Ctrl+O")?)
        .item(&item("file-save", "Сохранить как…", "Ctrl+Shift+S")?)
        .item(&item("save", "Сохранить партию…", "Ctrl+S")?)
        .item(&item("save-position", "Сохранить позицию…", "Ctrl+Alt+S")?)
        .item(&item("library", "Библиотека", "Ctrl+L")?)
        .separator()
        .text("exit", "Выйти")
        .build()?;
    let edit = SubmenuBuilder::new(app, "Правка")
        .undo_with_text("Отменить")
        .redo_with_text("Повторить")
        .separator()
        .cut_with_text("Вырезать")
        .copy_with_text("Копировать")
        .paste_with_text("Вставить")
        .select_all_with_text("Выделить всё")
        .build()?;
    let board = SubmenuBuilder::new(app, "Доска")
        .item(&item("flip", "Перевернуть", "Ctrl+F")?)
        .item(&item("toggle", "Анализ Stockfish", "Ctrl+E")?)
        .item(&item("clear", "Убрать стрелки", "Ctrl+Backspace")?)
        .text("book", "Справочник дебютов")
        .check("pin", "Поверх других окон")
        .item(&item("fullscreen", "Полный экран", "F11")?)
        .build()?;
    let mcp = SubmenuBuilder::new(app, "MCP")
        .text("connect", "Подключить Codex…")
        .text("config-toml", "Скопировать TOML для Codex")
        .text("config-json", "Скопировать JSON для других клиентов")
        .item(&item("copy", "Скопировать позицию", "Ctrl+Shift+C")?)
        .build()?;
    Menu::with_items(app, &[&game, &edit, &board, &mcp])
}
fn main() {
    let profile = std::env::var_os("CHESS_MENTOR_PROFILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("APPDATA").unwrap()).join("Chess Mentor")
        });
    let port = std::env::var("CHESS_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(37842);
    let Ok(server) = tiny_http::Server::http(("127.0.0.1", port)) else {
        rfd::MessageDialog::new()
            .set_title("Chess Mentor")
            .set_description("Порт доски уже занят. Закрой другую копию Chess Mentor.")
            .show();
        return;
    };
    let result = tauri::Builder::default()
        .manage(Profile(profile))
        .manage(Bridge {
            server: Mutex::new(Some(server)),
            pending: Mutex::default(),
            port,
        })
        .menu(menu)
        .on_menu_event(|app, event| {
            if let Some(window) = app.get_webview_window("main") {
                match event.id().as_ref() {
                    "exit" => app.exit(0),
                    "pin" => {
                        let _ =
                            window.set_always_on_top(!window.is_always_on_top().unwrap_or(false));
                    }
                    "fullscreen" => {
                        let _ = window.set_fullscreen(!window.is_fullscreen().unwrap_or(false));
                    }
                    id => {
                        let _ = window.emit("menu-action", id);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            storage::load_board,
            storage::electron_legacy,
            storage::save_board,
            storage::list_library,
            storage::save_item,
            storage::read_item,
            storage::contains,
            storage::open_folder,
            storage::file_open,
            storage::file_save,
            bridge::answer,
            bridge::ready,
            bridge::config,
            bridge::connect_codex
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        rfd::MessageDialog::new()
            .set_title("Chess Mentor")
            .set_description(e.to_string())
            .show();
    }
}
