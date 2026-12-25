use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Read,
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tiny_http::{Header, Request, Response, Server};
use uuid::Uuid;

pub struct Bridge {
    pub server: Mutex<Option<Server>>,
    pub pending: Mutex<HashMap<String, mpsc::SyncSender<Value>>>,
    pub port: u16,
}
#[tauri::command]
pub fn answer(id: String, result: Value, bridge: State<Bridge>) {
    if let Some(tx) = bridge.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(result);
    }
}
fn forward(app: &AppHandle, req: &mut Request) -> Result<Value, u16> {
    let bridge = app.state::<Bridge>();
    let header = |name: &'static str| {
        req.headers()
            .iter()
            .find(|h| h.field.equiv(name))
            .map(|h| h.value.as_str())
    };
    if header("Host") != Some(format!("127.0.0.1:{}", bridge.port).as_str())
        || header("X-Chess-Mentor") != Some("mcp")
        || header("Origin").is_some()
        || header("Sec-Fetch-Site").is_some()
    {
        return Err(403);
    }
    let path = req.url().to_owned();
    let data = match (req.method().as_str(), path.as_str()) {
        ("GET", "/state") => Value::Null,
        ("POST", "/change" | "/analysis" | "/book" | "/tool") => {
            let mut body = Vec::new();
            req.as_reader()
                .take(800001)
                .read_to_end(&mut body)
                .map_err(|_| 400u16)?;
            if body.len() > 800000 {
                return Err(413);
            }
            serde_json::from_slice(&body).map_err(|_| 400u16)?
        }
        _ => return Err(404),
    };
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::sync_channel(1);
    bridge.pending.lock().unwrap().insert(id.clone(), tx);
    let result = app
        .emit_to(
            "main",
            "board-request",
            json!({"id":id,"path":path,"data":data}),
        )
        .map_err(|_| 503u16)
        .and_then(|_| rx.recv_timeout(Duration::from_secs(38)).map_err(|_| 504u16));
    bridge.pending.lock().unwrap().remove(&id);
    result
}
#[tauri::command]
pub fn ready(app: AppHandle, bridge: State<Bridge>) {
    if let Some(server) = bridge.server.lock().unwrap().take() {
        let server = std::sync::Arc::new(server);
        for _ in 0..6 {
            let server = server.clone();
            let app = app.clone();
            thread::spawn(move || {
                for mut req in server.incoming_requests() {
                    let (status, value) = match forward(&app, &mut req) {
                        Ok(result) if req.url() == "/tool" => (200, result),
                        Ok(result) if result.get("error").is_some() => (400, result),
                        Ok(result) => (200, result["value"].clone()),
                        Err(status) => (status, json!({"error":"Chess Mentor request failed"})),
                    };
                    let _ = req.respond(
                        Response::from_string(value.to_string())
                            .with_status_code(status)
                            .with_header(
                                Header::from_bytes("Content-Type", "application/json").unwrap(),
                            )
                            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap()),
                    );
                }
            });
        }
    }
}
fn executable() -> Result<String, String> {
    let path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("chess-mentor-mcp.exe");
    if !path.is_file() {
        return Err("Положи chess-mentor-mcp.exe рядом с приложением".into());
    }
    Ok(path.display().to_string())
}
#[tauri::command]
pub fn config(toml: bool, bridge: State<Bridge>) -> Result<String, String> {
    let exe = executable()?;
    let port = bridge.port.to_string();
    if toml {
        Ok(format!(
            "[mcp_servers.chess-mentor]\ncommand = {}\nenv = {{ CHESS_PORT = \"{}\" }}",
            json!(exe),
            port
        ))
    } else {
        Ok(serde_json::to_string_pretty(&json!({"mcpServers":{"chess-mentor":{"command":exe,"args":[],"env":{"CHESS_PORT":port}}}})).unwrap())
    }
}
#[tauri::command]
pub async fn connect_codex(bridge: State<'_, Bridge>) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let status = std::process::Command::new("codex")
        .args([
            "mcp",
            "add",
            "chess-mentor",
            "--env",
            &format!("CHESS_PORT={}", bridge.port),
            "--",
            &executable()?,
        ])
        .creation_flags(0x08000000)
        .status();
    if status.is_ok_and(|s| s.success()) {
        Ok(())
    } else {
        Err("Не удалось запустить Codex CLI. Скопируй TOML в меню MCP.".into())
    }
}
