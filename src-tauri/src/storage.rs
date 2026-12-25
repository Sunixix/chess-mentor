use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;
use uuid::Uuid;

pub struct Profile(pub PathBuf);
type Result<T> = std::result::Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}

#[tauri::command]
pub fn load_board(profile: State<Profile>) -> Result<Value> {
    let file = profile.0.join("board/board.json");
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(err),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(err(e)),
    }
}
#[tauri::command]
pub fn save_board(profile: State<Profile>, state: Value) -> Result<()> {
    let dir = profile.0.join("board");
    fs::create_dir_all(&dir).map_err(err)?;
    let tmp = dir.join("board.json.tmp");
    fs::write(&tmp, state.to_string()).map_err(err)?;
    fs::rename(tmp, dir.join("board.json")).map_err(err)
}

fn folder(profile: &Profile, kind: &str) -> Result<PathBuf> {
    if !matches!(kind, "games" | "positions") {
        return Err("Нет такого раздела".into());
    }
    let dir = profile.0.join("library").join(kind);
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir)
}
fn extension(kind: &str) -> &'static str {
    if kind == "games" {
        ".json"
    } else {
        ".fen"
    }
}
fn files(profile: &Profile, kind: &str) -> Result<Vec<Value>> {
    let mut result = vec![];
    for file in fs::read_dir(folder(profile, kind)?).map_err(err)? {
        let file = file.map_err(err)?;
        if !file.file_type().map_err(err)?.is_file() {
            continue;
        }
        let Ok(id) = file.file_name().into_string() else {
            continue;
        };
        let Some(stem) = id.strip_suffix(extension(kind)) else {
            continue;
        };
        let Some((prefix, name)) = stem.split_once(' ') else {
            continue;
        };
        let Some((date, key)) = prefix.split_once('-') else {
            continue;
        };
        if date.len() != 13 || key.len() != 8 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        if let Ok(date) = date.parse::<u64>() {
            result.push(json!({"kind":kind,"id":id,"name":name,"date":date}));
        }
    }
    result.sort_by_key(|e| std::cmp::Reverse(e["date"].as_u64()));
    Ok(result)
}
#[tauri::command]
pub fn list_library(profile: State<Profile>) -> Result<Value> {
    Ok(json!({"games":files(&profile,"games")?,"positions":files(&profile,"positions")?}))
}
#[tauri::command]
pub fn open_folder(profile: State<Profile>, kind: String) -> Result<()> {
    std::process::Command::new("explorer.exe")
        .arg(folder(&profile, &kind)?)
        .spawn()
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
pub fn save_item(
    profile: State<Profile>,
    kind: String,
    name: String,
    item: Value,
) -> Result<Value> {
    let dir = folder(&profile, &kind)?;
    let safe = name
        .trim()
        .replace(|c: char| c.is_control() || r#"<>:"/\|?*"#.contains(c), "_");
    if safe.is_empty() || safe.chars().count() > 100 {
        return Err("Введи название".into());
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(err)?
        .as_millis();
    let key = Uuid::new_v4().simple().to_string();
    let file = dir.join(format!(
        "{}-{} {}{}",
        stamp,
        &key[..8],
        safe,
        extension(&kind)
    ));
    let text = if kind == "games" {
        json!({"start":item["start"],"nodes":item["nodes"],"path":item["path"],"index":item["index"]}).to_string()
    } else {
        item["fen"].as_str().ok_or("Нет FEN")?.to_owned()
    };
    fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(file)
        .map_err(err)?
        .write_all(text.as_bytes())
        .map_err(err)?;
    Ok(json!({"name":safe}))
}
fn read(profile: &Profile, kind: &str, id: &str) -> Result<Value> {
    let text = fs::read_to_string(folder(profile, kind)?.join(id)).map_err(err)?;
    if kind == "games" {
        serde_json::from_str(&text).map_err(err)
    } else {
        Ok(json!({"start":text.trim(),"nodes":[null],"path":[],"index":0}))
    }
}
#[tauri::command]
pub fn read_item(profile: State<Profile>, kind: String, id: String) -> Result<Value> {
    if !files(&profile, &kind)?.iter().any(|e| e["id"] == id) {
        return Err("Файл отсутствует в библиотеке".into());
    }
    read(&profile, &kind, &id)
}
#[tauri::command]
pub fn contains(profile: State<Profile>, item: Value) -> Result<bool> {
    for kind in ["games", "positions"] {
        if kind == "positions" && item["nodes"].as_array().map(Vec::len) != Some(1) {
            continue;
        }
        for entry in files(&profile, kind)? {
            if let Ok(v) = read(&profile, kind, entry["id"].as_str().unwrap()) {
                if v["start"] == item["start"] && v["nodes"] == item["nodes"] {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}
#[tauri::command]
pub async fn file_open() -> Result<Option<String>> {
    let Some(f) = rfd::AsyncFileDialog::new()
        .add_filter("Шахматы", &["pgn", "fen"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    if f.path().metadata().map_err(err)?.len() > 180000 {
        return Err("Выбери файл до 180 КБ".into());
    }
    let text = fs::read_to_string(f.path()).map_err(err)?;
    if text.trim().is_empty() {
        return Err("Файл пуст".into());
    }
    Ok(Some(text.trim().to_owned()))
}
#[tauri::command]
pub async fn file_save(fen: String, pgn: String) -> Result<()> {
    if let Some(f) = rfd::AsyncFileDialog::new()
        .add_filter("Партия", &["pgn"])
        .add_filter("Позиция", &["fen"])
        .set_file_name("Chess Mentor.pgn")
        .save_file()
        .await
    {
        let position = f
            .path()
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("fen"));
        fs::write(f.path(), if position { fen } else { pgn }).map_err(err)?;
    }
    Ok(())
}

// Chromium stores Local Storage strings as Latin-1 (1) or UTF-16LE (0).
fn decode_string(bytes: &[u8]) -> Option<String> {
    let (&encoding, text) = bytes.split_first()?;
    match encoding {
        1 => Some(text.iter().copied().map(char::from).collect()),
        0 if text.len() % 2 == 0 => String::from_utf16(
            &text
                .chunks_exact(2)
                .map(|p| u16::from_le_bytes([p[0], p[1]]))
                .collect::<Vec<_>>(),
        )
        .ok(),
        _ => None,
    }
}
#[tauri::command]
pub fn electron_legacy(profile: State<Profile>) -> Result<Value> {
    let source = profile.0.join("Local Storage/leveldb");
    if !source.is_dir() {
        return Ok(Value::Null);
    }
    // Never open the original Electron database for writing, recovery or compaction.
    let copy = tempfile::tempdir().map_err(err)?;
    for file in fs::read_dir(source).map_err(err)? {
        let file = file.map_err(err)?;
        let name = file.file_name();
        let Some(text) = name.to_str() else { continue };
        if file.file_type().map_err(err)?.is_file()
            && (text == "CURRENT"
                || text.starts_with("MANIFEST-")
                || [".ldb", ".log", ".sst"].iter().any(|e| text.ends_with(e)))
        {
            fs::copy(file.path(), copy.path().join(name)).map_err(err)?;
        }
    }
    let opts = rusty_leveldb::Options {
        create_if_missing: false,
        ..Default::default()
    };
    let mut db = rusty_leveldb::DB::open(copy.path(), opts).map_err(err)?;
    let mut values = json!({});
    for key in ["games", "meter"] {
        let id = format!("_http://127.0.0.1:37842\0\x01{key}");
        if let Some(raw) = db.get(id.as_bytes()) {
            if let Some(text) = decode_string(&raw) {
                values[key] = Value::String(text)
            }
        }
    }
    Ok(values)
}
