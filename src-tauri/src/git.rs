use markvault_core::git::{
    self as core, GitCommitInfo, GitFileDiff, GitStatus, GitSyncResult, SshKeyCandidate,
    SshTestResult,
};
use markvault_core::vaults::VaultsState;

use crate::vaults;

async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("Background Git task failed: {}", e))?
}

#[tauri::command]
pub async fn git_status(app: tauri::AppHandle, vault_path: String) -> Result<GitStatus, String> {
    let registered_key = vaults::find_ssh_key_for_vault(&app, &vault_path);
    run_blocking(move || core::git_status_inner(&vault_path, registered_key)).await
}

#[tauri::command]
pub async fn git_init(
    app: tauri::AppHandle,
    vault_path: String,
    remote_url: Option<String>,
    ssh_key_path: Option<String>,
) -> Result<GitStatus, String> {
    let effective_key = ssh_key_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| vaults::find_ssh_key_for_vault(&app, &vault_path));
    run_blocking(move || {
        core::git_init_inner(
            &vault_path,
            remote_url.as_deref(),
            effective_key.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn git_set_remote(
    app: tauri::AppHandle,
    vault_path: String,
    remote_url: String,
) -> Result<GitStatus, String> {
    let registered_key = vaults::find_ssh_key_for_vault(&app, &vault_path);
    run_blocking(move || core::git_set_remote_inner(&vault_path, &remote_url, registered_key)).await
}

#[tauri::command]
pub async fn git_sync(
    app: tauri::AppHandle,
    vault_path: String,
    commit_message: Option<String>,
    ssh_key_path: Option<String>,
) -> Result<GitSyncResult, String> {
    let effective_key = ssh_key_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| vaults::find_ssh_key_for_vault(&app, &vault_path));
    run_blocking(move || {
        core::git_sync_inner(&vault_path, commit_message, effective_key.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_abort_rebase(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<GitStatus, String> {
    let registered_key = vaults::find_ssh_key_for_vault(&app, &vault_path);
    run_blocking(move || core::git_abort_rebase_inner(&vault_path, registered_key)).await
}

#[tauri::command]
pub async fn git_continue_rebase(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<GitStatus, String> {
    let registered_key = vaults::find_ssh_key_for_vault(&app, &vault_path);
    run_blocking(move || core::git_continue_rebase_inner(&vault_path, registered_key)).await
}

#[tauri::command]
pub async fn git_recent_commits(
    vault_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitInfo>, String> {
    run_blocking(move || core::git_recent_commits(vault_path, limit)).await
}

#[tauri::command]
pub async fn git_file_history(
    vault_path: String,
    rel_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitInfo>, String> {
    run_blocking(move || core::git_file_history(vault_path, rel_path, limit)).await
}

#[tauri::command]
pub async fn git_file_diff(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
) -> Result<GitFileDiff, String> {
    run_blocking(move || core::git_file_diff(vault_path, rel_path, commit_hash)).await
}

#[tauri::command]
pub async fn list_ssh_keys() -> Result<Vec<SshKeyCandidate>, String> {
    run_blocking(core::list_ssh_keys).await
}

#[tauri::command]
pub async fn git_test_ssh(
    vault_path: Option<String>,
    remote_url: Option<String>,
    ssh_key_path: Option<String>,
) -> Result<SshTestResult, String> {
    run_blocking(move || core::git_test_ssh(vault_path, remote_url, ssh_key_path)).await
}

#[tauri::command]
pub async fn git_clone_vault(
    app: tauri::AppHandle,
    remote_url: String,
    dest_path: String,
    vault_name: Option<String>,
    ssh_key_path: Option<String>,
) -> Result<VaultsState, String> {
    let store_path = vaults::store_file_path(&app)?;
    let state = run_blocking(move || {
        core::git_clone_vault_at(
            &store_path,
            &remote_url,
            &dest_path,
            vault_name.as_deref(),
            ssh_key_path.as_deref(),
        )
    })
    .await?;
    vaults::sync_window_title(&app, &state);
    Ok(state)
}
