use markvault_core::secrets::{self as core, SecretNote};

#[tauri::command]
pub fn has_secret_vault(vault_path: String) -> Result<bool, String> {
    core::has_secret_vault(vault_path)
}

#[tauri::command]
pub fn unlock_secret_notes(
    vault_path: String,
    password: String,
) -> Result<Vec<SecretNote>, String> {
    core::unlock_secret_notes(vault_path, password)
}

#[tauri::command]
pub fn save_secret_notes(
    vault_path: String,
    password: String,
    notes: Vec<SecretNote>,
) -> Result<(), String> {
    core::save_secret_notes(vault_path, password, notes)
}

#[tauri::command]
pub fn change_secret_vault_password(
    vault_path: String,
    current_password: String,
    new_password: String,
) -> Result<(), String> {
    core::change_secret_vault_password(vault_path, current_password, new_password)
}
