use rmcp::{model::*, service::RequestContext, ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::json;
use std::time::Duration;

struct Mentor;
impl ServerHandler for Mentor {
    fn get_info(&self) -> ServerInfo {
        let mut info = ServerInfo::default();
        info.capabilities = ServerCapabilities::builder().enable_tools().build();
        info.server_info.name = "chess-mentor".into();
        info
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(
            serde_json::from_str(include_str!("../../tools.json"))
                .expect("SDK generated tool list"),
        )
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let response = tokio::task::spawn_blocking(move || {
            let client: ureq::Agent = ureq::Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .timeout_global(Some(Duration::from_secs(42)))
                .build()
                .into();
            let port = std::env::var("CHESS_PORT")
                .ok()
                .and_then(|v| v.parse::<u16>().ok())
                .unwrap_or(37842);
            let args = json!({"name":request.name,"args":request.arguments.unwrap_or_default()});
            let mut reply = client
                .post(format!("http://127.0.0.1:{port}/tool"))
                .header("X-Chess-Mentor", "mcp")
                .send_json(args)?;
            reply.body_mut().read_json::<serde_json::Value>()
        })
        .await;
        Ok(match response {
            Ok(Ok(value)) if value.get("error").is_some() => {
                CallToolResult::error(vec![Content::text(
                    value["error"].as_str().unwrap_or("Ошибка доски").to_owned(),
                )])
            }
            Ok(Ok(value)) => {
                CallToolResult::success(vec![Content::text(value["value"].to_string())])
            }
            _ => CallToolResult::error(vec![Content::text(
                "Открой Chess Mentor (Tauri) и проверь локальное подключение",
            )]),
        })
    }
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    Mentor
        .serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}
