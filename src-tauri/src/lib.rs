mod backup;
mod git;
pub mod mcp;
mod search;
mod secrets;
mod security;
mod vault;
mod vaults;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(mcp::McpServerState::new())
        .setup(|app| {
            mcp::init_mcp_on_startup(app.handle());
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
            vaults::list_vaults,
            vaults::register_vault,
            vaults::rename_vault,
            vaults::set_vault_ssh_key,
            vaults::set_vault_sync_settings,
            vaults::set_active_vault,
            vaults::remove_vault,
            vaults::import_legacy_vaults,
            search::search_vault,
            search::find_backlinks,
            search::list_vault_tags,
            git::git_status,
            git::git_init,
            git::git_set_remote,
            git::git_sync,
            git::git_abort_rebase,
            git::git_continue_rebase,
            git::git_recent_commits,
            git::git_file_history,
            git::git_file_diff,
            git::list_ssh_keys,
            git::git_test_ssh,
            git::git_clone_vault,
            security::get_lock_status,
            security::set_app_password,
            security::verify_app_password,
            security::disable_app_password,
            security::set_auto_lock_minutes,
            backup::backup_vault,
            backup::inspect_backup,
            backup::restore_vault,
            secrets::has_secret_vault,
            secrets::unlock_secret_notes,
            secrets::save_secret_notes,
            secrets::change_secret_vault_password,
            mcp::get_mcp_status,
            mcp::update_mcp_config,
            mcp::regenerate_mcp_token,
            mcp::sync_mcp_context,
            mcp::list_mcp_agent_targets,
            mcp::configure_mcp_agent,
            mcp::remove_mcp_agent_config,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MarkVault");
}
