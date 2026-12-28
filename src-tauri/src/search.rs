use markvault_core::search::{self as core, BacklinkMatch, SearchMatch, TagSummary};

#[tauri::command]
pub fn search_vault(
    vault_path: String,
    query: String,
    case_sensitive: Option<bool>,
) -> Result<Vec<SearchMatch>, String> {
    core::search_vault(vault_path, query, case_sensitive)
}

#[tauri::command]
pub fn find_backlinks(
    vault_path: String,
    target_rel_path: String,
) -> Result<Vec<BacklinkMatch>, String> {
    core::find_backlinks(vault_path, target_rel_path)
}

#[tauri::command]
pub fn list_vault_tags(vault_path: String) -> Result<Vec<TagSummary>, String> {
    core::list_vault_tags(vault_path)
}
