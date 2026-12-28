use markvault_core::security::{self as core, LockStatus};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

fn config_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {}", e))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create config directory: {}", e))?;
    Ok(dir.join("security.json"))
}

#[tauri::command]
pub fn get_lock_status(app: tauri::AppHandle) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    core::get_lock_status_at(&path)
}

#[tauri::command]
pub fn set_app_password(
    app: tauri::AppHandle,
    current_password: Option<String>,
    new_password: String,
    auto_lock_minutes: Option<u32>,
) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    core::set_password_at(
        &path,
        current_password.as_deref(),
        &new_password,
        auto_lock_minutes,
    )
}

#[tauri::command]
pub fn verify_app_password(app: tauri::AppHandle, password: String) -> Result<bool, String> {
    let path = config_file_path(&app)?;
    core::verify_password_at(&path, &password)
}

#[tauri::command]
pub fn disable_app_password(
    app: tauri::AppHandle,
    current_password: String,
) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    core::disable_password_at(&path, &current_password)
}

#[tauri::command]
pub fn set_auto_lock_minutes(app: tauri::AppHandle, minutes: u32) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    core::set_auto_lock_minutes_at(&path, minutes)
}
