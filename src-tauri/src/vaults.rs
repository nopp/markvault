use markvault_core::vaults::{self as core, VaultsState};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

pub(crate) fn store_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {}", e))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create config directory: {}", e))?;
    Ok(dir.join("vaults.json"))
}

pub(crate) fn find_ssh_key_for_vault(app: &tauri::AppHandle, vault_path: &str) -> Option<String> {
    let store_path = store_file_path(app).ok()?;
    core::find_ssh_key_for_vault_at(&store_path, vault_path)
}

pub(crate) fn sync_window_title(app: &tauri::AppHandle, state: &VaultsState) {
    if let Some(window) = app.get_webview_window("main") {
        let version = app.package_info().version.to_string();
        let active_name = state
            .active_vault_id
            .as_deref()
            .and_then(|id| state.vaults.iter().find(|v| v.id == id))
            .map(|v| v.name.as_str());
        let title = match active_name {
            Some(name) if !name.trim().is_empty() => format!("MarkVault v{} — {}", version, name),
            _ => format!("MarkVault v{}", version),
        };
        let _ = window.set_title(&title);
    }
}

#[tauri::command]
pub fn list_vaults(app: tauri::AppHandle) -> Result<VaultsState, String> {
    let path = store_file_path(&app)?;
    let state = core::list_vaults_at(&path)?;
    sync_window_title(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn register_vault(
    app: tauri::AppHandle,
    path: String,
    name: Option<String>,
    ssh_key_path: Option<String>,
    set_active: Option<bool>,
) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    let state = core::register_vault_at(
        &store_path,
        &path,
        name.as_deref(),
        ssh_key_path.as_deref(),
        set_active.unwrap_or(true),
    )?;
    sync_window_title(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn rename_vault(
    app: tauri::AppHandle,
    id: String,
    name: String,
) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    let state = core::rename_vault_at(&store_path, &id, &name)?;
    sync_window_title(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn set_vault_ssh_key(
    app: tauri::AppHandle,
    id: String,
    ssh_key_path: Option<String>,
) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    core::set_vault_ssh_key_at(&store_path, &id, ssh_key_path.as_deref())
}

#[tauri::command]
pub fn set_vault_sync_settings(
    app: tauri::AppHandle,
    id: String,
    auto_sync_enabled: bool,
    auto_sync_interval_minutes: u32,
    sync_on_open: bool,
) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    core::set_vault_sync_settings_at(
        &store_path,
        &id,
        auto_sync_enabled,
        auto_sync_interval_minutes,
        sync_on_open,
    )
}

#[tauri::command]
pub fn set_active_vault(
    app: tauri::AppHandle,
    id: Option<String>,
) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    let state = core::set_active_vault_at(&store_path, id.as_deref())?;
    sync_window_title(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn remove_vault(app: tauri::AppHandle, id: String) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    let state = core::remove_vault_at(&store_path, &id)?;
    sync_window_title(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn import_legacy_vaults(
    app: tauri::AppHandle,
    paths: Vec<String>,
    active_path: Option<String>,
) -> Result<VaultsState, String> {
    let store_path = store_file_path(&app)?;
    let state = core::import_legacy_vaults_at(&store_path, &paths, active_path.as_deref())?;
    sync_window_title(&app, &state);
    Ok(state)
}
