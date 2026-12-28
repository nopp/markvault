use markvault_core::vault::{self as core, FileNode};

#[tauri::command]
pub fn list_vault_tree(vault_path: String) -> Result<Vec<FileNode>, String> {
    core::list_vault_tree(vault_path)
}

#[tauri::command]
pub fn read_note(vault_path: String, rel_path: String) -> Result<String, String> {
    core::read_note(vault_path, rel_path)
}

#[tauri::command]
pub fn write_note(vault_path: String, rel_path: String, content: String) -> Result<(), String> {
    core::write_note(vault_path, rel_path, content)
}

#[tauri::command]
pub fn create_note(
    vault_path: String,
    rel_path: String,
    initial_content: Option<String>,
) -> Result<String, String> {
    core::create_note(vault_path, rel_path, initial_content)
}

#[tauri::command]
pub fn create_folder(vault_path: String, rel_path: String) -> Result<String, String> {
    core::create_folder(vault_path, rel_path)
}

#[tauri::command]
pub fn rename_entry(
    vault_path: String,
    old_rel_path: String,
    new_rel_path: String,
) -> Result<String, String> {
    core::rename_entry(vault_path, old_rel_path, new_rel_path)
}

#[tauri::command]
pub fn delete_entry(vault_path: String, rel_path: String) -> Result<(), String> {
    core::delete_entry(vault_path, rel_path)
}
