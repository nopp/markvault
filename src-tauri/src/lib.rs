mod git;
mod search;
mod vault;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let version = app.package_info().version.to_string();
                let _ = window.set_title(&format!("MarkVault v{}", version));
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = window.set_icon(icon);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault::list_vault_tree,
            vault::read_note,
            vault::write_note,
            vault::create_note,
            vault::create_folder,
            vault::rename_entry,
            vault::delete_entry,
            search::search_vault,
            git::git_status,
            git::git_init,
            git::git_set_remote,
            git::git_sync,
            git::git_abort_rebase,
            git::git_continue_rebase,
            git::git_recent_commits,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MarkVault");
}
