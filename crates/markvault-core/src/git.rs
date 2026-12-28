use chrono::Local;
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::vaults::{self, VaultsState};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitInfo {
    pub full_hash: String,
    pub hash: String,
    pub date: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileDiff {
    pub commit_hash: String,
    pub diff: String,
    pub content_at_commit: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub git_available: bool,
    pub is_repo: bool,
    pub branch: String,
    pub remote_url: Option<String>,
    pub ssh_key_path: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub changed_files: Vec<GitFileChange>,
    pub conflicted_files: Vec<String>,
    pub is_rebasing: bool,
    pub last_commit: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncResult {
    pub success: bool,
    pub summary: String,
    pub committed: bool,
    pub pulled: bool,
    pub pushed: bool,
    pub has_conflicts: bool,
    pub conflicted_files: Vec<String>,
    pub logs: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKeyCandidate {
    pub name: String,
    pub path: String,
    pub display_path: String,
    pub key_type: Option<String>,
    pub comment: Option<String>,
    pub permissions_ok: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTestResult {
    pub success: bool,
    pub message: String,
    pub details: Option<String>,
    pub permissions_warning: Option<String>,
}

struct CmdOut {
    success: bool,
    stdout: String,
    stderr: String,
}

fn user_home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
}

pub fn expand_home_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" {
        if let Some(home) = user_home_dir() {
            return home;
        }
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        if let Some(home) = user_home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

pub fn contract_home_path(path: &Path) -> String {
    if let Some(home) = user_home_dir() {
        if let Ok(rel) = path.strip_prefix(&home) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str.is_empty() {
                return "~".to_string();
            }
            return format!("~/{}", rel_str);
        }
    }
    path.to_string_lossy().to_string()
}

pub fn validate_ssh_key_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("SSH key path cannot be empty.".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\n' | '\r' | '\0')) {
        return Err("SSH key path contains invalid control characters.".to_string());
    }

    let path = expand_home_path(trimmed);
    if path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("pub"))
        .unwrap_or(false)
    {
        return Err(
            "Selected file is a public key (.pub). Please choose the corresponding private key file instead (without .pub)."
                .to_string(),
        );
    }

    if !path.exists() {
        return Err(format!("SSH key file not found: {}", path.display()));
    }
    if !path.is_file() {
        return Err(format!("SSH key path is not a file: {}", path.display()));
    }

    Ok(path)
}

fn check_ssh_key_permissions(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path)
            .map(|m| (m.permissions().mode() & 0o077) == 0)
            .unwrap_or(true)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        true
    }
}

pub fn build_ssh_command(
    key_path: &Path,
    for_non_interactive: bool,
    batch_mode: bool,
) -> Result<String, String> {
    let raw = key_path.to_string_lossy();
    if raw.chars().any(|c| matches!(c, '\n' | '\r' | '\0')) {
        return Err("SSH key path contains invalid characters.".to_string());
    }

    #[cfg(windows)]
    let normalized = raw.replace('\\', "/");
    #[cfg(not(windows))]
    let normalized = raw.to_string();

    let escaped = normalized.replace('\'', "'\\''");
    let mut cmd = format!("ssh -i '{}' -o IdentitiesOnly=yes", escaped);
    if for_non_interactive {
        cmd.push_str(" -o StrictHostKeyChecking=accept-new");
    }
    if batch_mode {
        cmd.push_str(" -o BatchMode=yes -o ConnectTimeout=10");
    }
    Ok(cmd)
}

pub fn extract_ssh_key_from_command(cmd: &str) -> Option<String> {
    let chars: Vec<char> = cmd.chars().collect();
    let len = chars.len();
    let mut i = 0;

    while i < len {
        if chars[i] == '-'
            && i + 1 < len
            && chars[i + 1] == 'i'
            && (i == 0 || chars[i - 1].is_whitespace())
            && (i + 2 < len && chars[i + 2].is_whitespace())
        {
            let mut j = i + 2;
            while j < len && chars[j].is_whitespace() {
                j += 1;
            }
            if j >= len {
                return None;
            }
            if chars[j] == '\'' {
                j += 1;
                let mut val = String::new();
                while j < len {
                    if chars[j] == '\'' {
                        if j + 3 < len
                            && chars[j + 1] == '\\'
                            && chars[j + 2] == '\''
                            && chars[j + 3] == '\''
                        {
                            val.push('\'');
                            j += 4;
                            continue;
                        }
                        break;
                    }
                    val.push(chars[j]);
                    j += 1;
                }
                if !val.is_empty() {
                    return Some(val);
                }
            } else if chars[j] == '"' {
                j += 1;
                let mut val = String::new();
                while j < len && chars[j] != '"' {
                    if chars[j] == '\\' && j + 1 < len {
                        j += 1;
                    }
                    val.push(chars[j]);
                    j += 1;
                }
                if !val.is_empty() {
                    return Some(val);
                }
            } else {
                let start = j;
                while j < len && !chars[j].is_whitespace() {
                    j += 1;
                }
                let val: String = chars[start..j].iter().collect();
                if !val.is_empty() {
                    return Some(val);
                }
            }
        }
        i += 1;
    }

    None
}

fn run_git_with_ssh(
    vault_root: &Path,
    args: &[&str],
    ssh_key_path: Option<&str>,
    batch_mode: bool,
) -> Result<CmdOut, String> {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(vault_root)
        .stdin(Stdio::null())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true");

    if let Some(raw_key) = ssh_key_path.map(str::trim).filter(|s| !s.is_empty()) {
        let key_path = validate_ssh_key_path(raw_key)?;
        let ssh_cmd = build_ssh_command(&key_path, true, batch_mode)?;
        cmd.env("GIT_SSH_COMMAND", ssh_cmd);
    } else if batch_mode {
        cmd.env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new",
        );
    }

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run git: {}", e))?;

    Ok(CmdOut {
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

fn run_git(vault_root: &Path, args: &[&str]) -> Result<CmdOut, String> {
    run_git_with_ssh(vault_root, args, None, false)
}

fn is_git_available() -> bool {
    let mut cmd = Command::new("git");
    cmd.arg("--version").stdin(Stdio::null());

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn is_rebase_in_progress(vault_root: &Path) -> bool {
    let git_dir = vault_root.join(".git");
    git_dir.join("rebase-merge").exists()
        || git_dir.join("rebase-apply").exists()
        || git_dir.join("MERGE_HEAD").exists()
}

pub fn inspect_repo_summary(vault_root: &Path) -> (bool, Option<String>, Option<String>) {
    if !is_git_available() {
        return (false, None, None);
    }
    let Ok(check) = run_git(vault_root, &["rev-parse", "--is-inside-work-tree"]) else {
        return (false, None, None);
    };
    if !check.success || check.stdout.trim() != "true" {
        return (false, None, None);
    }

    let remote_url = run_git(vault_root, &["remote", "get-url", "origin"])
        .ok()
        .filter(|o| o.success && !o.stdout.trim().is_empty())
        .map(|o| o.stdout.trim().to_string());

    let ssh_key = run_git(vault_root, &["config", "--local", "--get", "core.sshCommand"])
        .ok()
        .filter(|o| o.success && !o.stdout.trim().is_empty())
        .and_then(|o| extract_ssh_key_from_command(o.stdout.trim()));

    (true, remote_url, ssh_key)
}

pub fn apply_repo_ssh_key(vault_root: &Path, ssh_key_path: Option<&str>) -> Result<(), String> {
    if !is_git_available() {
        return Ok(());
    }
    let check = run_git(vault_root, &["rev-parse", "--is-inside-work-tree"])?;
    if !check.success || check.stdout.trim() != "true" {
        return Ok(());
    }

    match ssh_key_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => {
            let key_path = validate_ssh_key_path(raw)?;
            let ssh_cmd = build_ssh_command(&key_path, false, false)?;
            let res = run_git(vault_root, &["config", "--local", "core.sshCommand", &ssh_cmd])?;
            if !res.success {
                return Err(format!(
                    "Failed to configure repository SSH key: {}",
                    res.stderr.trim()
                ));
            }
            Ok(())
        }
        None => {
            let _ = run_git(vault_root, &["config", "--local", "--unset", "core.sshCommand"]);
            Ok(())
        }
    }
}

fn parse_porcelain(stdout: &str) -> (Vec<GitFileChange>, Vec<String>) {
    let mut changed = Vec::new();
    let mut conflicted = Vec::new();

    for line in stdout.lines() {
        if line.len() < 4 {
            continue;
        }
        let code = &line[0..2];
        let raw_path = line[3..].trim();
        let path = raw_path.trim_matches('"').to_string();

        let is_conflict = matches!(code, "UU" | "AA" | "DD" | "AU" | "UA" | "DU" | "UD");
        if is_conflict {
            conflicted.push(path.clone());
        }

        let status = if is_conflict {
            "conflicted"
        } else if code == "??" {
            "untracked"
        } else if code.contains('D') {
            "deleted"
        } else if code.contains('A') {
            "added"
        } else if code.contains('R') {
            "renamed"
        } else {
            "modified"
        };

        changed.push(GitFileChange {
            path,
            status: status.to_string(),
        });
    }

    (changed, conflicted)
}

fn ensure_default_gitignore(vault_root: &Path) -> Result<(), String> {
    let path = vault_root.join(".gitignore");
    if path.exists() {
        return Ok(());
    }
    let defaults = "\
# OS generated files
.DS_Store
Thumbs.db
Desktop.ini

# Editor temporary files
*.swp
*.swo
*~

# Volatile Obsidian workspace files (if sharing vault)
.obsidian/workspace.json
.obsidian/workspace-mobile.json
.obsidian/cache
";
    fs::write(&path, defaults).map_err(|e| format!("Failed to create .gitignore: {}", e))
}

fn format_ssh_error_hint(stderr: &str, ssh_key_path: Option<&str>) -> String {
    let base = stderr.trim();
    if base.contains("Permission denied (publickey)") {
        if let Some(key) = ssh_key_path {
            return format!(
                "{} (Check that the public key for '{}' is added to your Git host, and if it has a passphrase, load it with `ssh-add`.)",
                base, key
            );
        }
        return format!(
            "{} (Configure a specific SSH key for this vault in Settings -> Vaults or Git Sync.)",
            base
        );
    }
    if base.contains("UNPROTECTED PRIVATE KEY FILE") || base.contains("bad permissions") {
        if let Some(key) = ssh_key_path {
            return format!("{} (Fix key permissions with: chmod 600 '{}')", base, key);
        }
    }
    base.to_string()
}

pub fn git_status_inner(
    vault_path: &str,
    registered_ssh_key: Option<String>,
) -> Result<GitStatus, String> {
    let root = PathBuf::from(vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }

    if !is_git_available() {
        return Ok(GitStatus {
            git_available: false,
            is_repo: false,
            branch: String::new(),
            remote_url: None,
            ssh_key_path: registered_ssh_key,
            ahead: 0,
            behind: 0,
            changed_files: Vec::new(),
            conflicted_files: Vec::new(),
            is_rebasing: false,
            last_commit: None,
        });
    }

    let check = run_git(&root, &["rev-parse", "--is-inside-work-tree"])?;
    if !check.success || check.stdout.trim() != "true" {
        return Ok(GitStatus {
            git_available: true,
            is_repo: false,
            branch: String::new(),
            remote_url: None,
            ssh_key_path: registered_ssh_key,
            ahead: 0,
            behind: 0,
            changed_files: Vec::new(),
            conflicted_files: Vec::new(),
            is_rebasing: false,
            last_commit: None,
        });
    }

    let branch_out = run_git(&root, &["symbolic-ref", "--short", "HEAD"])?;
    let branch = if branch_out.success && !branch_out.stdout.trim().is_empty() {
        branch_out.stdout.trim().to_string()
    } else {
        let rev = run_git(&root, &["rev-parse", "--short", "HEAD"])?;
        if rev.success && !rev.stdout.trim().is_empty() {
            format!("detached@{}", rev.stdout.trim())
        } else {
            "main".to_string()
        }
    };

    let remote_out = run_git(&root, &["remote", "get-url", "origin"])?;
    let remote_url = if remote_out.success && !remote_out.stdout.trim().is_empty() {
        Some(remote_out.stdout.trim().to_string())
    } else {
        None
    };

    let repo_ssh_key = run_git(&root, &["config", "--local", "--get", "core.sshCommand"])
        .ok()
        .filter(|o| o.success && !o.stdout.trim().is_empty())
        .and_then(|o| extract_ssh_key_from_command(o.stdout.trim()));

    let ssh_key_path = registered_ssh_key
        .filter(|s| !s.trim().is_empty())
        .or(repo_ssh_key);

    let porcelain = run_git(&root, &["status", "--porcelain"])?;
    let (changed_files, conflicted_files) = parse_porcelain(&porcelain.stdout);

    let (mut ahead, mut behind) = (0usize, 0usize);
    if let Ok(ab) = run_git(&root, &["rev-list", "--left-right", "--count", "HEAD...@{u}"]) {
        if ab.success {
            let parts: Vec<&str> = ab.stdout.split_whitespace().collect();
            if parts.len() == 2 {
                ahead = parts[0].parse().unwrap_or(0);
                behind = parts[1].parse().unwrap_or(0);
            }
        }
    }

    let last_commit = run_git(&root, &["log", "-1", "--format=%h %s (%cr)"])
        .ok()
        .filter(|o| o.success && !o.stdout.trim().is_empty())
        .map(|o| o.stdout.trim().to_string());

    Ok(GitStatus {
        git_available: true,
        is_repo: true,
        branch,
        remote_url,
        ssh_key_path,
        ahead,
        behind,
        changed_files,
        conflicted_files,
        is_rebasing: is_rebase_in_progress(&root),
        last_commit,
    })
}

pub fn git_init_inner(
    vault_path: &str,
    remote_url: Option<&str>,
    ssh_key_path: Option<&str>,
) -> Result<GitStatus, String> {
    let root = PathBuf::from(vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }

    let init = run_git(&root, &["init", "-b", "main"])?;
    if !init.success {
        let fallback = run_git(&root, &["init"])?;
        if !fallback.success {
            return Err(format!("git init failed: {}", fallback.stderr.trim()));
        }
    }

    ensure_default_gitignore(&root)?;

    if let Some(url) = remote_url.map(str::trim).filter(|s| !s.is_empty()) {
        let existing = run_git(&root, &["remote", "get-url", "origin"])?;
        let res = if existing.success {
            run_git(&root, &["remote", "set-url", "origin", url])?
        } else {
            run_git(&root, &["remote", "add", "origin", url])?
        };
        if !res.success {
            return Err(format!("Failed to set remote origin: {}", res.stderr.trim()));
        }
    }

    if let Some(key) = ssh_key_path.map(str::trim).filter(|s| !s.is_empty()) {
        apply_repo_ssh_key(&root, Some(key))?;
    }

    git_status_inner(vault_path, ssh_key_path.map(str::to_string))
}

pub fn git_set_remote_inner(
    vault_path: &str,
    remote_url: &str,
    registered_ssh_key: Option<String>,
) -> Result<GitStatus, String> {
    let root = PathBuf::from(vault_path);
    let url = remote_url.trim();
    if url.is_empty() {
        return Err("Remote URL cannot be empty".to_string());
    }

    let existing = run_git(&root, &["remote", "get-url", "origin"])?;
    let res = if existing.success {
        run_git(&root, &["remote", "set-url", "origin", url])?
    } else {
        run_git(&root, &["remote", "add", "origin", url])?
    };

    if !res.success {
        return Err(format!("Failed to set remote origin: {}", res.stderr.trim()));
    }

    git_status_inner(vault_path, registered_ssh_key)
}

pub fn git_sync_inner(
    vault_path: &str,
    commit_message: Option<String>,
    ssh_key_path: Option<&str>,
) -> Result<GitSyncResult, String> {
    let root = PathBuf::from(vault_path);
    let mut logs: Vec<String> = Vec::new();

    let status_before = git_status_inner(vault_path, ssh_key_path.map(str::to_string))?;
    if !status_before.git_available {
        return Err("Git is not installed or not in PATH.".to_string());
    }
    if !status_before.is_repo {
        return Err("This vault is not a Git repository yet. Initialize Git first.".to_string());
    }
    if status_before.is_rebasing || !status_before.conflicted_files.is_empty() {
        return Ok(GitSyncResult {
            success: false,
            summary: "Resolve existing Git conflicts before syncing.".to_string(),
            committed: false,
            pulled: false,
            pushed: false,
            has_conflicts: true,
            conflicted_files: status_before.conflicted_files,
            logs: vec!["Repository is currently in a rebase/merge conflict state.".to_string()],
        });
    }

    let effective_ssh_key = ssh_key_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| status_before.ssh_key_path.clone());

    if let Some(ref key) = effective_ssh_key {
        let key_name = Path::new(key)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| key.clone());
        logs.push(format!("Using SSH key: {}", key_name));
    }

    let mut committed = false;
    let mut pulled = false;
    let mut pushed = false;

    if !status_before.changed_files.is_empty() {
        let add = run_git(&root, &["add", "-A"])?;
        if !add.success {
            return Err(format!("git add failed: {}", add.stderr.trim()));
        }
        logs.push(format!(
            "Staged {} change(s)",
            status_before.changed_files.len()
        ));

        let msg = commit_message
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| format!("vault sync: {}", Local::now().format("%Y-%m-%d %H:%M:%S")));

        let commit = run_git(&root, &["commit", "-m", &msg])?;
        if commit.success {
            committed = true;
            logs.push(format!("Committed: {}", msg));
        } else if !commit.stdout.contains("nothing to commit") {
            return Err(format!(
                "git commit failed: {} {}",
                commit.stderr.trim(),
                commit.stdout.trim()
            ));
        }
    }

    if status_before.remote_url.is_none() {
        let summary = if committed {
            "Changes committed locally (no remote configured)".to_string()
        } else {
            "Working tree clean (no remote configured)".to_string()
        };
        return Ok(GitSyncResult {
            success: true,
            summary,
            committed,
            pulled: false,
            pushed: false,
            has_conflicts: false,
            conflicted_files: Vec::new(),
            logs,
        });
    }

    let branch = status_before.branch.clone();

    let fetch = run_git_with_ssh(
        &root,
        &["fetch", "origin"],
        effective_ssh_key.as_deref(),
        false,
    )?;
    if !fetch.success {
        return Err(format!(
            "git fetch origin failed: {}",
            format_ssh_error_hint(&fetch.stderr, effective_ssh_key.as_deref())
        ));
    }
    logs.push("Fetched origin".to_string());

    let remote_ref = format!("refs/remotes/origin/{}", branch);
    let remote_exists = run_git(&root, &["show-ref", "--verify", "--quiet", &remote_ref])?;
    if remote_exists.success {
        let pull = run_git_with_ssh(
            &root,
            &["pull", "--rebase", "--autostash", "origin", &branch],
            effective_ssh_key.as_deref(),
            false,
        )?;
        if !pull.success {
            let after = git_status_inner(vault_path, effective_ssh_key.clone())?;
            if after.is_rebasing || !after.conflicted_files.is_empty() {
                logs.push("Merge conflict detected during pull --rebase.".to_string());
                return Ok(GitSyncResult {
                    success: false,
                    summary: format!(
                        "Sync paused: conflict in {} file(s)",
                        after.conflicted_files.len().max(1)
                    ),
                    committed,
                    pulled: false,
                    pushed: false,
                    has_conflicts: true,
                    conflicted_files: after.conflicted_files,
                    logs,
                });
            }
            return Err(format!(
                "git pull --rebase failed: {} {}",
                format_ssh_error_hint(&pull.stderr, effective_ssh_key.as_deref()),
                pull.stdout.trim()
            ));
        }
        pulled = true;
        logs.push(format!("Pulled & rebased origin/{}", branch));
    }

    let has_head = run_git(&root, &["rev-parse", "--verify", "HEAD"])?;
    if has_head.success {
        let push = run_git_with_ssh(
            &root,
            &["push", "-u", "origin", &branch],
            effective_ssh_key.as_deref(),
            false,
        )?;
        if !push.success {
            return Err(format!(
                "git push failed: {}",
                format_ssh_error_hint(&push.stderr, effective_ssh_key.as_deref())
            ));
        }
        pushed = true;
        logs.push(format!("Pushed to origin/{}", branch));
    }

    let summary = match (committed, pulled, pushed) {
        (true, _, true) => "Committed, synced, and pushed to remote".to_string(),
        (false, true, true) => "Synced with remote".to_string(),
        (false, false, true) => "Pushed to remote".to_string(),
        _ => "Already up to date".to_string(),
    };

    Ok(GitSyncResult {
        success: true,
        summary,
        committed,
        pulled,
        pushed,
        has_conflicts: false,
        conflicted_files: Vec::new(),
        logs,
    })
}

pub fn git_abort_rebase_inner(
    vault_path: &str,
    registered_ssh_key: Option<String>,
) -> Result<GitStatus, String> {
    let root = PathBuf::from(vault_path);
    let git_dir = root.join(".git");
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        let out = run_git(&root, &["rebase", "--abort"])?;
        if !out.success {
            return Err(format!("git rebase --abort failed: {}", out.stderr.trim()));
        }
    } else if git_dir.join("MERGE_HEAD").exists() {
        let out = run_git(&root, &["merge", "--abort"])?;
        if !out.success {
            return Err(format!("git merge --abort failed: {}", out.stderr.trim()));
        }
    }
    git_status_inner(vault_path, registered_ssh_key)
}

pub fn git_continue_rebase_inner(
    vault_path: &str,
    registered_ssh_key: Option<String>,
) -> Result<GitStatus, String> {
    let root = PathBuf::from(vault_path);
    let add = run_git(&root, &["add", "-A"])?;
    if !add.success {
        return Err(format!("git add failed: {}", add.stderr.trim()));
    }
    let git_dir = root.join(".git");
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        let cont = run_git(&root, &["rebase", "--continue"])?;
        if !cont.success {
            return Err(format!(
                "git rebase --continue failed (check remaining conflicts): {}",
                cont.stderr.trim()
            ));
        }
    } else if git_dir.join("MERGE_HEAD").exists() {
        let cont = run_git(&root, &["commit", "--no-edit"])?;
        if !cont.success {
            return Err(format!("git commit failed: {}", cont.stderr.trim()));
        }
    }
    git_status_inner(vault_path, registered_ssh_key)
}

pub fn git_recent_commits(
    vault_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitInfo>, String> {
    let root = PathBuf::from(&vault_path);
    let n = limit.unwrap_or(12).min(50).to_string();
    let out = run_git(&root, &["log", "-n", &n, "--format=%H%x1f%h%x1f%cr%x1f%s"])?;
    if !out.success {
        return Ok(Vec::new());
    }

    let commits = out
        .stdout
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\x1f');
            let full_hash = parts.next()?.to_string();
            let hash = parts.next()?.to_string();
            let date = parts.next()?.to_string();
            let message = parts.next()?.to_string();
            Some(GitCommitInfo {
                full_hash,
                hash,
                date,
                message,
            })
        })
        .collect();

    Ok(commits)
}

fn is_valid_commit_hash(hash: &str) -> bool {
    (4..=40).contains(&hash.len()) && hash.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn git_file_history(
    vault_path: String,
    rel_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitInfo>, String> {
    let root = PathBuf::from(&vault_path);
    let trimmed = rel_path.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let n = limit.unwrap_or(30).min(100).to_string();
    let out = run_git(
        &root,
        &[
            "log",
            "-n",
            &n,
            "--follow",
            "--format=%H%x1f%h%x1f%cr%x1f%s",
            "--",
            trimmed,
        ],
    )?;
    if !out.success {
        return Ok(Vec::new());
    }

    let commits = out
        .stdout
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\x1f');
            let full_hash = parts.next()?.to_string();
            let hash = parts.next()?.to_string();
            let date = parts.next()?.to_string();
            let message = parts.next()?.to_string();
            Some(GitCommitInfo {
                full_hash,
                hash,
                date,
                message,
            })
        })
        .collect();

    Ok(commits)
}

pub fn git_file_diff(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
) -> Result<GitFileDiff, String> {
    let root = PathBuf::from(&vault_path);
    let trimmed_hash = commit_hash.trim();
    if !is_valid_commit_hash(trimmed_hash) {
        return Err("Invalid commit hash.".to_string());
    }
    let trimmed_path = rel_path.trim().trim_start_matches('/');
    if trimmed_path.is_empty() {
        return Err("Invalid file path.".to_string());
    }

    let diff_out = run_git(
        &root,
        &["show", "--format=", "--unified=3", trimmed_hash, "--", trimmed_path],
    )?;
    if !diff_out.success {
        return Err(format!("Failed to load diff: {}", diff_out.stderr.trim()));
    }

    let rev_spec = format!("{}:{}", trimmed_hash, trimmed_path);
    let content_out = run_git(&root, &["show", &rev_spec])?;
    let content_at_commit = if content_out.success {
        content_out.stdout
    } else {
        String::new()
    };

    Ok(GitFileDiff {
        commit_hash: trimmed_hash.to_string(),
        diff: diff_out.stdout,
        content_at_commit,
    })
}

fn parse_pub_key_metadata(private_key_path: &Path) -> (Option<String>, Option<String>) {
    let mut pub_os = private_key_path.as_os_str().to_os_string();
    pub_os.push(".pub");
    let pub_path = PathBuf::from(pub_os);
    let Ok(raw) = fs::read_to_string(&pub_path) else {
        return (None, None);
    };
    let line = raw.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let mut parts = line.split_whitespace();
    let key_type = parts.next().map(|s| s.to_string());
    let _blob = parts.next();
    let comment_parts: Vec<&str> = parts.collect();
    let comment = if comment_parts.is_empty() {
        None
    } else {
        Some(comment_parts.join(" "))
    };
    (key_type, comment)
}

fn looks_like_private_key(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut buf = [0u8; 64];
    let Ok(n) = file.read(&mut buf) else {
        return false;
    };
    let header = String::from_utf8_lossy(&buf[..n]);
    header.trim_start().starts_with("-----BEGIN ")
}

fn list_ssh_keys_in_dir(ssh_dir: &Path) -> Vec<SshKeyCandidate> {
    if !ssh_dir.exists() || !ssh_dir.is_dir() {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(ssh_dir) else {
        return Vec::new();
    };

    let mut keys = Vec::new();
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if lower.ends_with(".pub")
            || lower.ends_with(".bak")
            || lower.ends_with(".old")
            || lower == "config"
            || lower.starts_with("known_hosts")
            || lower.starts_with("authorized_keys")
            || lower == "environment"
            || lower == "rc"
            || lower == ".ds_store"
        {
            continue;
        }

        if !looks_like_private_key(&path) {
            continue;
        }

        let (key_type, comment) = parse_pub_key_metadata(&path);
        let permissions_ok = check_ssh_key_permissions(&path);
        keys.push(SshKeyCandidate {
            name,
            display_path: contract_home_path(&path),
            path: path.to_string_lossy().to_string(),
            key_type,
            comment,
            permissions_ok,
        });
    }

    keys.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    keys
}

pub fn list_ssh_keys() -> Result<Vec<SshKeyCandidate>, String> {
    let Some(home) = user_home_dir() else {
        return Ok(Vec::new());
    };
    let ssh_dir = home.join(".ssh");
    Ok(list_ssh_keys_in_dir(&ssh_dir))
}

pub fn git_test_ssh(
    vault_path: Option<String>,
    remote_url: Option<String>,
    ssh_key_path: Option<String>,
) -> Result<SshTestResult, String> {
    let key_trimmed = ssh_key_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut permissions_warning: Option<String> = None;
    let validated_key = match key_trimmed {
        Some(raw) => {
            let p = validate_ssh_key_path(raw)?;
            if !check_ssh_key_permissions(&p) {
                permissions_warning = Some(format!(
                    "Key permissions are too open. Run `chmod 600 '{}'` so SSH accepts it.",
                    p.display()
                ));
            }
            Some(p)
        }
        None => None,
    };

    let effective_remote = remote_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            vault_path
                .as_deref()
                .map(Path::new)
                .filter(|p| p.is_dir())
                .and_then(|root| inspect_repo_summary(root).1)
        });

    if let Some(url) = effective_remote {
        if !is_git_available() {
            return Err("Git is not installed or not in PATH.".to_string());
        }
        let work_dir = vault_path
            .as_deref()
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .unwrap_or_else(std::env::temp_dir);

        let key_str = validated_key
            .as_ref()
            .map(|p| p.to_string_lossy().to_string());
        let out = run_git_with_ssh(
            &work_dir,
            &["ls-remote", "--heads", &url],
            key_str.as_deref(),
            true,
        )?;

        if out.success {
            let branch_count = out.stdout.lines().filter(|l| !l.trim().is_empty()).count();
            let details = if branch_count == 0 {
                "Connected to empty remote repository.".to_string()
            } else {
                format!("Connected to remote ({} branch(es) visible).", branch_count)
            };
            return Ok(SshTestResult {
                success: true,
                message: "SSH authentication & remote connection succeeded.".to_string(),
                details: Some(details),
                permissions_warning,
            });
        } else {
            return Ok(SshTestResult {
                success: false,
                message: "Remote connection failed.".to_string(),
                details: Some(format_ssh_error_hint(&out.stderr, key_str.as_deref())),
                permissions_warning,
            });
        }
    }

    if let Some(key_path) = validated_key {
        let mut cmd = Command::new("ssh-keygen");
        cmd.arg("-lf").arg(&key_path).stdin(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        match cmd.output() {
            Ok(out) if out.status.success() => {
                let fp = String::from_utf8_lossy(&out.stdout).trim().to_string();
                Ok(SshTestResult {
                    success: true,
                    message: "Valid SSH private key (no remote URL configured yet).".to_string(),
                    details: Some(fp),
                    permissions_warning,
                })
            }
            Ok(out) => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Ok(SshTestResult {
                    success: false,
                    message: "SSH key could not be verified by ssh-keygen.".to_string(),
                    details: Some(if err.is_empty() {
                        "File may not be a valid SSH private key.".to_string()
                    } else {
                        err
                    }),
                    permissions_warning,
                })
            }
            Err(_) => Ok(SshTestResult {
                success: true,
                message: "SSH key file found (configure a Git remote URL to test connectivity)."
                    .to_string(),
                details: Some(key_path.to_string_lossy().to_string()),
                permissions_warning,
            }),
        }
    } else {
        Ok(SshTestResult {
            success: false,
            message: "Configure a Git remote URL or select an SSH key to test.".to_string(),
            details: None,
            permissions_warning: None,
        })
    }
}

pub fn git_clone_inner(
    remote_url: &str,
    dest_path: &Path,
    ssh_key_path: Option<&str>,
) -> Result<(), String> {
    if !is_git_available() {
        return Err("Git is not installed or not in PATH.".to_string());
    }
    let url = remote_url.trim();
    if url.is_empty() {
        return Err("Remote Git URL cannot be empty.".to_string());
    }

    if dest_path.exists() {
        if !dest_path.is_dir() {
            return Err(format!(
                "Destination is not a directory: {}",
                dest_path.display()
            ));
        }
        let has_entries = fs::read_dir(dest_path)
            .map_err(|e| format!("Failed to read destination folder: {}", e))?
            .next()
            .is_some();
        if has_entries {
            return Err(format!(
                "Destination folder is not empty: {}",
                dest_path.display()
            ));
        }
    } else if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent folder: {}", e))?;
        }
    }

    let validated_key = match ssh_key_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(validate_ssh_key_path(raw)?.to_string_lossy().to_string()),
        None => None,
    };

    let work_dir = dest_path
        .parent()
        .filter(|p| p.exists())
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);

    let dest_str = dest_path.to_string_lossy().to_string();
    let res = run_git_with_ssh(
        &work_dir,
        &["clone", url, &dest_str],
        validated_key.as_deref(),
        false,
    )?;

    if !res.success {
        return Err(format!(
            "git clone failed: {}",
            format_ssh_error_hint(&res.stderr, validated_key.as_deref())
        ));
    }

    if let Some(key) = validated_key.as_deref() {
        apply_repo_ssh_key(dest_path, Some(key))?;
    }

    Ok(())
}

pub fn git_clone_vault_at(
    store_path: &Path,
    remote_url: &str,
    dest_path: &str,
    vault_name: Option<&str>,
    ssh_key_path: Option<&str>,
) -> Result<VaultsState, String> {
    let dest = expand_home_path(dest_path);
    git_clone_inner(remote_url, &dest, ssh_key_path)?;
    vaults::register_vault_at(
        store_path,
        &dest.to_string_lossy(),
        vault_name,
        ssh_key_path,
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parses_porcelain_changes_and_conflicts() {
        let sample = " M note.md\n?? new.md\nUU conflict.md\n D old.md\n";
        let (changed, conflicted) = parse_porcelain(sample);
        assert_eq!(changed.len(), 4);
        assert_eq!(conflicted, vec!["conflict.md"]);
        assert_eq!(changed[1].status, "untracked");
        assert_eq!(changed[2].status, "conflicted");
    }

    #[test]
    fn builds_and_extracts_ssh_command_with_spaces_and_quotes() {
        let p = Path::new("/Users/test user/keys/work's_id_ed25519");
        let cmd = build_ssh_command(p, false, false).unwrap();
        assert!(cmd.contains("-o IdentitiesOnly=yes"));
        let extracted = extract_ssh_key_from_command(&cmd).unwrap();
        assert_eq!(extracted, p.to_string_lossy());

        let simple = "ssh -i ~/.ssh/id_ed25519_work -o IdentitiesOnly=yes";
        assert_eq!(
            extract_ssh_key_from_command(simple).as_deref(),
            Some("~/.ssh/id_ed25519_work")
        );
    }

    #[test]
    fn discovers_private_ssh_keys_and_pub_metadata() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let ssh_dir = std::env::temp_dir().join(format!("markvault-ssh-{}", nanos));
        fs::create_dir_all(&ssh_dir).unwrap();

        fs::write(
            ssh_dir.join("id_ed25519_work"),
            "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n",
        )
        .unwrap();
        fs::write(
            ssh_dir.join("id_ed25519_work.pub"),
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA work@company.com\n",
        )
        .unwrap();
        fs::write(ssh_dir.join("config"), "Host github.com\n  User git\n").unwrap();
        fs::write(ssh_dir.join("known_hosts"), "github.com ssh-ed25519 AAAA\n").unwrap();

        let keys = list_ssh_keys_in_dir(&ssh_dir);
        assert_eq!(keys.len(), 1);
        assert_eq!(keys[0].name, "id_ed25519_work");
        assert_eq!(keys[0].key_type.as_deref(), Some("ssh-ed25519"));
        assert_eq!(keys[0].comment.as_deref(), Some("work@company.com"));

        let _ = fs::remove_dir_all(&ssh_dir);
    }

    #[test]
    fn init_and_sync_with_bare_remote_and_ssh_key_config() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!("markvault-git-{}", nanos));
        let bare = base.join("remote.git");
        let local = base.join("vault");
        let cloned = base.join("cloned-vault");
        let fake_key = base.join("id_ed25519_vault1");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&local).unwrap();
        fs::write(&fake_key, "-----BEGIN OPENSSH PRIVATE KEY-----\ntest\n").unwrap();

        run_git(&bare, &["init", "--bare", "-b", "main"]).unwrap();
        let status = git_init_inner(
            &local.to_string_lossy(),
            Some(&bare.to_string_lossy()),
            Some(&fake_key.to_string_lossy()),
        )
        .unwrap();
        assert!(status.is_repo);
        assert_eq!(
            status.ssh_key_path.as_deref(),
            Some(fake_key.to_string_lossy().as_ref())
        );

        let cfg = run_git(&local, &["config", "--local", "--get", "core.sshCommand"]).unwrap();
        assert!(cfg.success);
        assert!(cfg.stdout.contains("IdentitiesOnly=yes"));
        assert!(cfg.stdout.contains("id_ed25519_vault1"));

        run_git(&local, &["config", "user.email", "test@markvault.local"]).unwrap();
        run_git(&local, &["config", "user.name", "MarkVault Test"]).unwrap();
        fs::write(local.join("welcome.md"), "# Welcome\n").unwrap();

        let res = git_sync_inner(
            &local.to_string_lossy(),
            Some("initial".into()),
            Some(&fake_key.to_string_lossy()),
        )
        .unwrap();
        assert!(res.success);
        assert!(res.committed);
        assert!(res.pushed);

        git_clone_inner(
            &bare.to_string_lossy(),
            &cloned,
            Some(&fake_key.to_string_lossy()),
        )
        .unwrap();
        assert!(cloned.join("welcome.md").exists());
        let cloned_status = git_status_inner(&cloned.to_string_lossy(), None).unwrap();
        assert_eq!(
            cloned_status.ssh_key_path.as_deref(),
            Some(fake_key.to_string_lossy().as_ref())
        );

        apply_repo_ssh_key(&local, None).unwrap();
        let cleared = git_status_inner(&local.to_string_lossy(), None).unwrap();
        assert_eq!(cleared.ssh_key_path, None);

        fs::write(local.join("welcome.md"), "# Welcome\nSecond line added\n").unwrap();
        git_sync_inner(&local.to_string_lossy(), Some("update welcome".into()), None).unwrap();

        let hist = git_file_history(
            local.to_string_lossy().to_string(),
            "welcome.md".into(),
            Some(10),
        )
        .unwrap();
        assert_eq!(hist.len(), 2);
        assert_eq!(hist[0].message, "update welcome");

        let diff = git_file_diff(
            local.to_string_lossy().to_string(),
            "welcome.md".into(),
            hist[0].full_hash.clone(),
        )
        .unwrap();
        assert!(diff.diff.contains("+Second line added"));
        assert!(diff.content_at_commit.contains("Second line added"));

        let _ = fs::remove_dir_all(&base);
    }
}
