use markvault_core::backup::{self as core, BackupInspection, BackupResult, RestoreResult};

#[tauri::command]
pub fn backup_vault(
    vault_path: String,
    dest_path: String,
    password: Option<String>,
    include_git: Option<bool>,
) -> Result<BackupResult, String> {
    core::backup_vault(vault_path, dest_path, password, include_git)
}

#[tauri::command]
pub fn inspect_backup(backup_path: String) -> Result<BackupInspection, String> {
    core::inspect_backup(backup_path)
}

#[tauri::command]
pub fn restore_vault(
    backup_path: String,
    dest_vault_path: String,
    password: Option<String>,
) -> Result<RestoreResult, String> {
    core::restore_vault(backup_path, dest_vault_path, password)
}
