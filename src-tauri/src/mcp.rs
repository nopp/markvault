use markvault_core::mcp::{
    self as core, McpAgentActionResult, McpAgentTargetStatus, McpStatus, VaultChangedCallback,
};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager};

pub use markvault_core::mcp::{try_run_stdio_from_args, McpServerState};

fn config_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {}", e))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create config directory: {}", e))?;
    Ok(dir.join("mcp.json"))
}

fn make_emit_callback(app: &tauri::AppHandle) -> VaultChangedCallback {
    let handle = app.clone();
    Arc::new(move |evt| {
        let _ = handle.emit("mcp-vault-changed", evt);
    })
}

pub fn init_mcp_on_startup(app: &tauri::AppHandle) {
    let state = app.state::<McpServerState>();
    let Ok(path) = config_file_path(app) else {
        return;
    };
    core::init_mcp_on_startup_at(&state, &path, Some(make_emit_callback(app)));
}

#[tauri::command]
pub fn get_mcp_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    let path = config_file_path(&app)?;
    core::get_mcp_status_at(&path, &state)
}

#[tauri::command]
pub fn update_mcp_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
    enabled: bool,
    port: u16,
    require_auth: bool,
    allow_write: Option<bool>,
    allowed_write_folders: Option<Vec<String>>,
) -> Result<McpStatus, String> {
    let path = config_file_path(&app)?;
    core::update_mcp_config_at(
        &path,
        &state,
        Some(make_emit_callback(&app)),
        enabled,
        port,
        require_auth,
        allow_write,
        allowed_write_folders,
    )
}

#[tauri::command]
pub fn regenerate_mcp_token(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    let path = config_file_path(&app)?;
    core::regenerate_mcp_token_at(&path, &state)
}

#[tauri::command]
pub fn sync_mcp_context(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
    vault_path: Option<String>,
    locked: bool,
) -> Result<McpStatus, String> {
    let path = config_file_path(&app)?;
    core::sync_mcp_context_at(&path, &state, vault_path, locked)
}

#[tauri::command]
pub fn list_mcp_agent_targets() -> Result<Vec<McpAgentTargetStatus>, String> {
    core::list_mcp_agent_targets()
}

#[tauri::command]
pub fn configure_mcp_agent(
    state: tauri::State<'_, McpServerState>,
    target: String,
    include_rule: Option<bool>,
) -> Result<McpAgentActionResult, String> {
    core::configure_mcp_agent(&state, target, include_rule)
}

#[tauri::command]
pub fn remove_mcp_agent_config(target: String) -> Result<McpAgentActionResult, String> {
    core::remove_mcp_agent_config(target)
}
