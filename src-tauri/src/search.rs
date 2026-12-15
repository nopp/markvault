use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub name: String,
    pub line_number: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
}

const MAX_RESULTS: usize = 250;

#[tauri::command]
pub fn search_vault(
    vault_path: String,
    query: String,
    case_sensitive: Option<bool>,
) -> Result<Vec<SearchMatch>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let root = PathBuf::from(&vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }

    let sensitive = case_sensitive.unwrap_or(false);
    let needle = if sensitive {
        trimmed.to_string()
    } else {
        trimmed.to_lowercase()
    };

    let mut matches: Vec<SearchMatch> = Vec::new();

    for entry in WalkDir::new(&root)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !name.starts_with('.') && name != "node_modules"
        })
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }

        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase());
        if !matches!(ext.as_deref(), Some("md") | Some("markdown") | Some("txt")) {
            continue;
        }

        let content = match fs::read_to_string(path) {
            Ok(c) => c,
            Err(_) => continue,
        };

        let rel_path = match path.strip_prefix(&root) {
            Ok(rel) => rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/"),
            Err(_) => continue,
        };

        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| rel_path.clone());

        for (idx, line) in content.lines().enumerate() {
            let haystack = if sensitive {
                line.to_string()
            } else {
                line.to_lowercase()
            };

            if let Some(byte_pos) = haystack.find(&needle) {
                let char_start = haystack[..byte_pos].chars().count();
                let char_len = needle.chars().count();
                matches.push(SearchMatch {
                    path: rel_path.clone(),
                    name: file_name.clone(),
                    line_number: idx + 1,
                    line_text: line.chars().take(240).collect(),
                    match_start: char_start,
                    match_end: char_start + char_len,
                });

                if matches.len() >= MAX_RESULTS {
                    return Ok(matches);
                }
            }
        }
    }

    Ok(matches)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BacklinkMatch {
    pub path: String,
    pub name: String,
    pub line_number: usize,
    pub line_text: String,
}

fn strip_md_ext(s: &str) -> &str {
    s.strip_suffix(".md")
        .or_else(|| s.strip_suffix(".MD"))
        .or_else(|| s.strip_suffix(".markdown"))
        .or_else(|| s.strip_suffix(".txt"))
        .unwrap_or(s)
}

fn line_links_to_note(line: &str, target_rel_no_ext: &str, target_base_no_ext: &str) -> bool {
    let mut rest = line;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else {
            break;
        };
        let inner = &after[..end];
        let before_pipe = inner.split('|').next().unwrap_or(inner);
        let before_hash = before_pipe.split('#').next().unwrap_or(before_pipe);
        let normalized = strip_md_ext(before_hash.trim().trim_start_matches('/')).to_lowercase();
        if !normalized.is_empty()
            && (normalized == target_rel_no_ext || normalized == target_base_no_ext)
        {
            return true;
        }
        rest = &after[end + 2..];
    }
    false
}

#[tauri::command]
pub fn find_backlinks(
    vault_path: String,
    target_rel_path: String,
) -> Result<Vec<BacklinkMatch>, String> {
    let root = PathBuf::from(&vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }

    let trimmed = target_rel_path.trim().trim_start_matches('/');
    let target_rel_no_ext = strip_md_ext(trimmed).to_lowercase();
    let target_base_no_ext = strip_md_ext(trimmed.rsplit('/').next().unwrap_or(trimmed)).to_lowercase();

    if target_base_no_ext.is_empty() {
        return Ok(Vec::new());
    }

    let mut backlinks: Vec<BacklinkMatch> = Vec::new();

    for entry in WalkDir::new(&root)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !name.starts_with('.') && name != "node_modules"
        })
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase());
        if !matches!(ext.as_deref(), Some("md") | Some("markdown") | Some("txt")) {
            continue;
        }

        let rel_path = match path.strip_prefix(&root) {
            Ok(rel) => rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/"),
            Err(_) => continue,
        };

        if rel_path.eq_ignore_ascii_case(trimmed) {
            continue;
        }

        let content = match fs::read_to_string(path) {
            Ok(c) => c,
            Err(_) => continue,
        };

        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| rel_path.clone());

        for (idx, line) in content.lines().enumerate() {
            if line_links_to_note(line, &target_rel_no_ext, &target_base_no_ext) {
                backlinks.push(BacklinkMatch {
                    path: rel_path.clone(),
                    name: file_name.clone(),
                    line_number: idx + 1,
                    line_text: line.trim().chars().take(200).collect(),
                });
                if backlinks.len() >= MAX_RESULTS {
                    return Ok(backlinks);
                }
            }
        }
    }

    Ok(backlinks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn finds_case_insensitive_matches() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("markvault-search-{}", nanos));
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("note.md"), "# Title\nHello Rust World\nAnother line").unwrap();
        fs::write(dir.join(".git/ignored.md"), "Hello Rust hidden").unwrap();

        let res = search_vault(dir.to_string_lossy().to_string(), "rust".into(), Some(false)).unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].path, "note.md");
        assert_eq!(res[0].line_number, 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_wikilink_backlinks() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("markvault-backlinks-{}", nanos));
        fs::create_dir_all(dir.join("Projects")).unwrap();
        fs::write(dir.join("Projects/Plan.md"), "# Plan\nSee [[Welcome|home]]").unwrap();
        fs::write(dir.join("Welcome.md"), "# Welcome\nSelf [[Welcome]]").unwrap();

        let links = find_backlinks(dir.to_string_lossy().to_string(), "Welcome.md".into()).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].path, "Projects/Plan.md");
        assert_eq!(links[0].line_number, 2);

        let _ = fs::remove_dir_all(&dir);
    }
}
