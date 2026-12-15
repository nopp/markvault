use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<FileNode>,
}

/// Normalizes a relative path and ensures it stays strictly inside `vault_root`.
pub fn resolve_vault_path(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if !vault_root.exists() || !vault_root.is_dir() {
        return Err(format!("Vault directory does not exist: {}", vault_root.display()));
    }

    let trimmed = rel_path.trim().trim_start_matches('/');
    let rel = Path::new(trimmed);

    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Invalid relative path outside vault: {}", rel_path));
            }
            _ => {}
        }
    }

    Ok(vault_root.join(rel))
}

fn to_posix_rel(vault_root: &Path, full_path: &Path) -> Result<String, String> {
    let rel = full_path
        .strip_prefix(vault_root)
        .map_err(|e| format!("Failed to compute relative path: {}", e))?;

    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().to_string()),
            _ => None,
        })
        .collect();

    Ok(parts.join("/"))
}

fn should_skip_name(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "Thumbs.db"
}

fn read_dir_tree(vault_root: &Path, current_dir: &Path) -> Result<Vec<FileNode>, String> {
    let entries = fs::read_dir(current_dir)
        .map_err(|e| format!("Failed to read directory {}: {}", current_dir.display(), e))?;

    let mut nodes: Vec<FileNode> = Vec::new();

    for entry_res in entries {
        let entry = entry_res.map_err(|e| format!("Directory entry error: {}", e))?;
        let file_name = entry.file_name().to_string_lossy().to_string();

        if should_skip_name(&file_name) {
            continue;
        }

        let path = entry.path();
        let meta = entry
            .metadata()
            .map_err(|e| format!("Metadata error for {}: {}", path.display(), e))?;
        let rel_path = to_posix_rel(vault_root, &path)?;

        if meta.is_dir() {
            let children = read_dir_tree(vault_root, &path)?;
            nodes.push(FileNode {
                name: file_name,
                path: rel_path,
                is_dir: true,
                children,
            });
        } else if meta.is_file() {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase());
            if matches!(ext.as_deref(), Some("md") | Some("markdown") | Some("txt")) {
                nodes.push(FileNode {
                    name: file_name,
                    path: rel_path,
                    is_dir: false,
                    children: Vec::new(),
                });
            }
        }
    }

    nodes.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(nodes)
}

#[tauri::command]
pub fn list_vault_tree(vault_path: String) -> Result<Vec<FileNode>, String> {
    let root = PathBuf::from(&vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }
    read_dir_tree(&root, &root)
}

#[tauri::command]
pub fn read_note(vault_path: String, rel_path: String) -> Result<String, String> {
    let root = PathBuf::from(&vault_path);
    let target = resolve_vault_path(&root, &rel_path)?;
    fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read note {}: {}", rel_path, e))
}

#[tauri::command]
pub fn write_note(vault_path: String, rel_path: String, content: String) -> Result<(), String> {
    let root = PathBuf::from(&vault_path);
    let target = resolve_vault_path(&root, &rel_path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent folders: {}", e))?;
    }
    fs::write(&target, content)
        .map_err(|e| format!("Failed to write note {}: {}", rel_path, e))
}

#[tauri::command]
pub fn create_note(
    vault_path: String,
    rel_path: String,
    initial_content: Option<String>,
) -> Result<String, String> {
    let root = PathBuf::from(&vault_path);
    let mut normalized = rel_path.trim().trim_start_matches('/').to_string();
    if normalized.is_empty() {
        return Err("Note name cannot be empty".to_string());
    }
    if !normalized.ends_with(".md") && !normalized.ends_with(".markdown") && !normalized.ends_with(".txt") {
        normalized.push_str(".md");
    }

    let target = resolve_vault_path(&root, &normalized)?;
    if target.exists() {
        return Err(format!("Note already exists: {}", normalized));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent directories: {}", e))?;
    }

    let content = initial_content.unwrap_or_else(|| {
        let stem = target
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");
        format!("# {}\n\n", stem)
    });

    fs::write(&target, content)
        .map_err(|e| format!("Failed to create note {}: {}", normalized, e))?;

    to_posix_rel(&root, &target)
}

#[tauri::command]
pub fn create_folder(vault_path: String, rel_path: String) -> Result<String, String> {
    let root = PathBuf::from(&vault_path);
    let normalized = rel_path.trim().trim_start_matches('/').to_string();
    if normalized.is_empty() {
        return Err("Folder name cannot be empty".to_string());
    }
    let target = resolve_vault_path(&root, &normalized)?;
    fs::create_dir_all(&target)
        .map_err(|e| format!("Failed to create folder {}: {}", normalized, e))?;
    to_posix_rel(&root, &target)
}

#[tauri::command]
pub fn rename_entry(
    vault_path: String,
    old_rel_path: String,
    new_rel_path: String,
) -> Result<String, String> {
    let root = PathBuf::from(&vault_path);
    let old_path = resolve_vault_path(&root, &old_rel_path)?;
    let new_trimmed = new_rel_path.trim().trim_start_matches('/');
    if new_trimmed.is_empty() {
        return Err("New path cannot be empty".to_string());
    }
    let new_path = resolve_vault_path(&root, new_trimmed)?;

    if !old_path.exists() {
        return Err(format!("Source does not exist: {}", old_rel_path));
    }
    if new_path.exists() && old_path != new_path {
        return Err(format!("Target already exists: {}", new_trimmed));
    }
    if let Some(parent) = new_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create destination folder: {}", e))?;
    }

    fs::rename(&old_path, &new_path)
        .map_err(|e| format!("Failed to rename {} to {}: {}", old_rel_path, new_trimmed, e))?;

    to_posix_rel(&root, &new_path)
}

#[tauri::command]
pub fn delete_entry(vault_path: String, rel_path: String) -> Result<(), String> {
    let root = PathBuf::from(&vault_path);
    let trimmed = rel_path.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return Err("Refusing to delete vault root".to_string());
    }
    let target = resolve_vault_path(&root, trimmed)?;
    if !target.exists() {
        return Err(format!("Path does not exist: {}", rel_path));
    }
    if target.is_dir() {
        fs::remove_dir_all(&target)
            .map_err(|e| format!("Failed to delete folder {}: {}", rel_path, e))
    } else {
        fs::remove_file(&target)
            .map_err(|e| format!("Failed to delete file {}: {}", rel_path, e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_vault(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("markvault-test-{}-{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_path_traversal() {
        let root = make_temp_vault("traversal");
        assert!(resolve_vault_path(&root, "../etc/passwd").is_err());
        assert!(resolve_vault_path(&root, "notes/../../secret.md").is_err());
        assert!(resolve_vault_path(&root, "notes/valid.md").is_ok());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn crud_and_tree_sorting_work() {
        let root = make_temp_vault("crud");
        let root_str = root.to_string_lossy().to_string();

        let note_path = create_note(root_str.clone(), "zeta".into(), None).unwrap();
        assert_eq!(note_path, "zeta.md");

        create_folder(root_str.clone(), "Projects".into()).unwrap();
        create_note(root_str.clone(), "Projects/Alpha.md".into(), Some("# Alpha\nHello".into())).unwrap();

        let tree = list_vault_tree(root_str.clone()).unwrap();
        assert_eq!(tree.len(), 2);
        assert!(tree[0].is_dir);
        assert_eq!(tree[0].name, "Projects");
        assert_eq!(tree[1].name, "zeta.md");

        let content = read_note(root_str.clone(), "Projects/Alpha.md".into()).unwrap();
        assert!(content.contains("Hello"));

        rename_entry(root_str.clone(), "zeta.md".into(), "beta.md".into()).unwrap();
        delete_entry(root_str.clone(), "beta.md".into()).unwrap();
        assert!(read_note(root_str, "beta.md".into()).is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
