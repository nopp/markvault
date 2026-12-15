use chrono::Local;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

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

struct CmdOut {
    success: bool,
    stdout: String,
    stderr: String,
}

fn run_git(vault_root: &Path, args: &[&str]) -> Result<CmdOut, String> {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(vault_root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true");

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

fn is_git_available() -> bool {
    let mut cmd = Command::new("git");
    cmd.arg("--version");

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

fn parse_porcelain(stdout: &str) -> (Vec<GitFileChange>, Vec<String>) {
    let mut changed = Vec::new();
    let mut conflicted = Vec::new();

    for line in stdout.lines() {
        if line.len() < 4 {
            continue;
        }
        let code = &line[0..2];
        let raw_path = line[3..].trim();
        let path = raw_path
            .trim_matches('"')
            .to_string();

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

#[tauri::command]
pub fn git_status(vault_path: String) -> Result<GitStatus, String> {
    let root = PathBuf::from(&vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }

    if !is_git_available() {
        return Ok(GitStatus {
            git_available: false,
            is_repo: false,
            branch: String::new(),
            remote_url: None,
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
        ahead,
        behind,
        changed_files,
        conflicted_files,
        is_rebasing: is_rebase_in_progress(&root),
        last_commit,
    })
}

#[tauri::command]
pub fn git_init(vault_path: String, remote_url: Option<String>) -> Result<GitStatus, String> {
    let root = PathBuf::from(&vault_path);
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

    if let Some(url) = remote_url {
        let trimmed = url.trim();
        if !trimmed.is_empty() {
            git_set_remote(vault_path.clone(), trimmed.to_string())?;
        }
    }

    git_status(vault_path)
}

#[tauri::command]
pub fn git_set_remote(vault_path: String, remote_url: String) -> Result<GitStatus, String> {
    let root = PathBuf::from(&vault_path);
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

    git_status(vault_path)
}

#[tauri::command]
pub fn git_sync(vault_path: String, commit_message: Option<String>) -> Result<GitSyncResult, String> {
    let root = PathBuf::from(&vault_path);
    let mut logs: Vec<String> = Vec::new();

    let status_before = git_status(vault_path.clone())?;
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

    let mut committed = false;
    let mut pulled = false;
    let mut pushed = false;

    // 1. Stage and commit local changes if any
    if !status_before.changed_files.is_empty() {
        let add = run_git(&root, &["add", "-A"])?;
        if !add.success {
            return Err(format!("git add failed: {}", add.stderr.trim()));
        }
        logs.push(format!("Staged {} change(s)", status_before.changed_files.len()));

        let msg = commit_message
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| {
                format!("vault sync: {}", Local::now().format("%Y-%m-%d %H:%M:%S"))
            });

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

    // 2. If no remote configured, stop cleanly after local commit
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

    // 3. Fetch remote
    let fetch = run_git(&root, &["fetch", "origin"])?;
    if !fetch.success {
        return Err(format!("git fetch origin failed: {}", fetch.stderr.trim()));
    }
    logs.push("Fetched origin".to_string());

    // 4. Pull with rebase if remote branch exists
    let remote_ref = format!("refs/remotes/origin/{}", branch);
    let remote_exists = run_git(&root, &["show-ref", "--verify", "--quiet", &remote_ref])?;
    if remote_exists.success {
        let pull = run_git(&root, &["pull", "--rebase", "--autostash", "origin", &branch])?;
        if !pull.success {
            let after = git_status(vault_path.clone())?;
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
                pull.stderr.trim(),
                pull.stdout.trim()
            ));
        }
        pulled = true;
        logs.push(format!("Pulled & rebased origin/{}", branch));
    }

    // 5. Push if we have at least one commit
    let has_head = run_git(&root, &["rev-parse", "--verify", "HEAD"])?;
    if has_head.success {
        let push = run_git(&root, &["push", "-u", "origin", &branch])?;
        if !push.success {
            return Err(format!("git push failed: {}", push.stderr.trim()));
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

#[tauri::command]
pub fn git_abort_rebase(vault_path: String) -> Result<GitStatus, String> {
    let root = PathBuf::from(&vault_path);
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
    git_status(vault_path)
}

#[tauri::command]
pub fn git_continue_rebase(vault_path: String) -> Result<GitStatus, String> {
    let root = PathBuf::from(&vault_path);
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
    git_status(vault_path)
}

#[tauri::command]
pub fn git_recent_commits(vault_path: String, limit: Option<usize>) -> Result<Vec<GitCommitInfo>, String> {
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

#[tauri::command]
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

#[tauri::command]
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
    fn init_and_sync_with_bare_remote() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!("markvault-git-{}", nanos));
        let bare = base.join("remote.git");
        let local = base.join("vault");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&local).unwrap();

        run_git(&bare, &["init", "--bare"]).unwrap();
        let status = git_init(
            local.to_string_lossy().to_string(),
            Some(bare.to_string_lossy().to_string()),
        )
        .unwrap();
        assert!(status.is_repo);

        run_git(&local, &["config", "user.email", "test@markvault.local"]).unwrap();
        run_git(&local, &["config", "user.name", "MarkVault Test"]).unwrap();
        fs::write(local.join("welcome.md"), "# Welcome\n").unwrap();

        let res = git_sync(local.to_string_lossy().to_string(), Some("initial".into())).unwrap();
        assert!(res.success);
        assert!(res.committed);
        assert!(res.pushed);

        // Second commit on welcome.md to verify file history & diff
        fs::write(local.join("welcome.md"), "# Welcome\nSecond line added\n").unwrap();
        git_sync(local.to_string_lossy().to_string(), Some("update welcome".into())).unwrap();

        let hist = git_file_history(local.to_string_lossy().to_string(), "welcome.md".into(), Some(10)).unwrap();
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
