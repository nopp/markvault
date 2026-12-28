use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::git;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub ssh_key_path: Option<String>,
    #[serde(default)]
    pub auto_sync_enabled: Option<bool>,
    #[serde(default)]
    pub auto_sync_interval_minutes: Option<u32>,
    #[serde(default)]
    pub sync_on_open: Option<bool>,
    #[serde(default)]
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultsStore {
    pub active_vault_id: Option<String>,
    #[serde(default)]
    pub vaults: Vec<VaultEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultEntryInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub exists: bool,
    pub is_git_repo: bool,
    pub remote_url: Option<String>,
    pub ssh_key_path: Option<String>,
    pub ssh_key_exists: bool,
    pub auto_sync_enabled: Option<bool>,
    pub auto_sync_interval_minutes: Option<u32>,
    pub sync_on_open: Option<bool>,
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultsState {
    pub active_vault_id: Option<String>,
    pub vaults: Vec<VaultEntryInfo>,
}

fn generate_vault_id() -> String {
    let mut bytes = [0u8; 8];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let mut out = String::with_capacity(18);
    out.push_str("v_");
    for b in bytes {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

pub fn normalize_vault_path_str(raw: &str) -> String {
    let expanded = git::expand_home_path(raw.trim());
    let s = expanded.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        let trimmed = s.trim_end_matches(['\\', '/']);
        if trimmed.len() == 2 && trimmed.ends_with(':') {
            format!("{}\\", trimmed)
        } else {
            trimmed.to_string()
        }
    }
    #[cfg(not(windows))]
    {
        if s == "/" {
            "/".to_string()
        } else {
            s.trim_end_matches('/').to_string()
        }
    }
}

fn paths_match(a: &str, b: &str) -> bool {
    let na = normalize_vault_path_str(a);
    let nb = normalize_vault_path_str(b);
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        na.eq_ignore_ascii_case(&nb)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        na == nb
    }
}

fn default_vault_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Vault".to_string())
}

fn load_store(path: &Path) -> Result<VaultsStore, String> {
    if !path.exists() {
        return Ok(VaultsStore::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read vaults registry: {}", e))?;
    serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse vaults registry: {}", e))
}

fn save_store(path: &Path, store: &VaultsStore) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create vaults registry dir: {}", e))?;
    }
    let serialized = serde_json::to_string_pretty(store)
        .map_err(|e| format!("Failed to serialize vaults registry: {}", e))?;
    fs::write(path, serialized)
        .map_err(|e| format!("Failed to write vaults registry: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

fn hydrate_entry(entry: &VaultEntry) -> VaultEntryInfo {
    let root = Path::new(&entry.path);
    let exists = root.exists() && root.is_dir();
    let (is_git_repo, remote_url, repo_ssh_key) = if exists {
        git::inspect_repo_summary(root)
    } else {
        (false, None, None)
    };

    let effective_ssh_key = entry
        .ssh_key_path
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or(repo_ssh_key);

    let ssh_key_exists = effective_ssh_key
        .as_deref()
        .map(|raw| git::expand_home_path(raw).is_file())
        .unwrap_or(true);

    VaultEntryInfo {
        id: entry.id.clone(),
        name: entry.name.clone(),
        path: entry.path.clone(),
        exists,
        is_git_repo,
        remote_url,
        ssh_key_path: effective_ssh_key,
        ssh_key_exists,
        auto_sync_enabled: entry.auto_sync_enabled,
        auto_sync_interval_minutes: entry.auto_sync_interval_minutes,
        sync_on_open: entry.sync_on_open,
        last_opened_at: entry.last_opened_at.clone(),
    }
}

fn hydrate_store(store: &VaultsStore) -> VaultsState {
    VaultsState {
        active_vault_id: store.active_vault_id.clone(),
        vaults: store.vaults.iter().map(hydrate_entry).collect(),
    }
}

pub fn list_vaults_at(store_path: &Path) -> Result<VaultsState, String> {
    let store = load_store(store_path)?;
    Ok(hydrate_store(&store))
}

pub fn find_ssh_key_for_vault_at(store_path: &Path, vault_path: &str) -> Option<String> {
    let store = load_store(store_path).ok()?;
    store
        .vaults
        .iter()
        .find(|v| paths_match(&v.path, vault_path))
        .and_then(|v| v.ssh_key_path.clone())
        .filter(|s| !s.trim().is_empty())
}

pub fn register_vault_at(
    store_path: &Path,
    vault_path: &str,
    name: Option<&str>,
    ssh_key_path: Option<&str>,
    set_active: bool,
) -> Result<VaultsState, String> {
    let normalized = normalize_vault_path_str(vault_path);
    if normalized.is_empty() {
        return Err("Vault path cannot be empty.".to_string());
    }
    let root = PathBuf::from(&normalized);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder does not exist: {}", normalized));
    }

    let validated_key = match ssh_key_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(git::validate_ssh_key_path(raw)?.to_string_lossy().to_string()),
        None => None,
    };

    let mut store = load_store(store_path)?;
    let now = Utc::now().to_rfc3339();

    let id = if let Some(existing) = store
        .vaults
        .iter_mut()
        .find(|v| paths_match(&v.path, &normalized))
    {
        if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
            existing.name = n.to_string();
        }
        if let Some(key) = validated_key.clone() {
            existing.ssh_key_path = Some(key);
        }
        if set_active {
            existing.last_opened_at = Some(now);
        }
        existing.id.clone()
    } else {
        let (_, _, detected_repo_key) = git::inspect_repo_summary(&root);
        let id = generate_vault_id();
        let entry_name = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| default_vault_name(&normalized));
        store.vaults.push(VaultEntry {
            id: id.clone(),
            name: entry_name,
            path: normalized.clone(),
            ssh_key_path: validated_key.clone().or(detected_repo_key),
            auto_sync_enabled: None,
            auto_sync_interval_minutes: None,
            sync_on_open: None,
            last_opened_at: if set_active { Some(now) } else { None },
        });
        id
    };

    if let Some(key) = validated_key.as_deref() {
        let _ = git::apply_repo_ssh_key(&root, Some(key));
    }

    if set_active {
        store.active_vault_id = Some(id);
    }

    save_store(store_path, &store)?;
    Ok(hydrate_store(&store))
}

pub fn rename_vault_at(store_path: &Path, id: &str, name: &str) -> Result<VaultsState, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Vault name cannot be empty.".to_string());
    }
    let mut store = load_store(store_path)?;
    let entry = store
        .vaults
        .iter_mut()
        .find(|v| v.id == id)
        .ok_or_else(|| "Vault not found.".to_string())?;
    entry.name = trimmed.to_string();
    save_store(store_path, &store)?;
    Ok(hydrate_store(&store))
}

pub fn set_vault_ssh_key_at(
    store_path: &Path,
    id: &str,
    ssh_key_path: Option<&str>,
) -> Result<VaultsState, String> {
    let validated_key = match ssh_key_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(git::validate_ssh_key_path(raw)?.to_string_lossy().to_string()),
        None => None,
    };

    let mut store = load_store(store_path)?;
    let entry = store
        .vaults
        .iter_mut()
        .find(|v| v.id == id)
        .ok_or_else(|| "Vault not found.".to_string())?;

    entry.ssh_key_path = validated_key.clone();
    let vault_root = PathBuf::from(&entry.path);
    save_store(store_path, &store)?;

    if vault_root.exists() && vault_root.is_dir() {
        git::apply_repo_ssh_key(&vault_root, validated_key.as_deref())?;
    }

    Ok(hydrate_store(&store))
}

pub fn set_vault_sync_settings_at(
    store_path: &Path,
    id: &str,
    auto_sync_enabled: bool,
    auto_sync_interval_minutes: u32,
    sync_on_open: bool,
) -> Result<VaultsState, String> {
    let mut store = load_store(store_path)?;
    let entry = store
        .vaults
        .iter_mut()
        .find(|v| v.id == id)
        .ok_or_else(|| "Vault not found.".to_string())?;

    entry.auto_sync_enabled = Some(auto_sync_enabled);
    entry.auto_sync_interval_minutes = Some(auto_sync_interval_minutes);
    entry.sync_on_open = Some(sync_on_open);
    save_store(store_path, &store)?;
    Ok(hydrate_store(&store))
}

pub fn set_active_vault_at(store_path: &Path, id: Option<&str>) -> Result<VaultsState, String> {
    let mut store = load_store(store_path)?;
    if let Some(target_id) = id {
        let now = Utc::now().to_rfc3339();
        let entry = store
            .vaults
            .iter_mut()
            .find(|v| v.id == target_id)
            .ok_or_else(|| "Vault not found.".to_string())?;
        entry.last_opened_at = Some(now);
        store.active_vault_id = Some(target_id.to_string());
    } else {
        store.active_vault_id = None;
    }
    save_store(store_path, &store)?;
    Ok(hydrate_store(&store))
}

pub fn remove_vault_at(store_path: &Path, id: &str) -> Result<VaultsState, String> {
    let mut store = load_store(store_path)?;
    let before = store.vaults.len();
    store.vaults.retain(|v| v.id != id);
    if store.vaults.len() == before {
        return Err("Vault not found.".to_string());
    }
    if store.active_vault_id.as_deref() == Some(id) {
        store.active_vault_id = store.vaults.first().map(|v| v.id.clone());
    }
    save_store(store_path, &store)?;
    Ok(hydrate_store(&store))
}

pub fn import_legacy_vaults_at(
    store_path: &Path,
    paths: &[String],
    active_path: Option<&str>,
) -> Result<VaultsState, String> {
    let mut store = load_store(store_path)?;
    let mut changed = false;

    for raw in paths {
        let normalized = normalize_vault_path_str(raw);
        if normalized.is_empty() {
            continue;
        }
        let root = Path::new(&normalized);
        if !root.exists() || !root.is_dir() {
            continue;
        }
        if store.vaults.iter().any(|v| paths_match(&v.path, &normalized)) {
            continue;
        }
        let (_, _, detected_repo_key) = git::inspect_repo_summary(root);
        store.vaults.push(VaultEntry {
            id: generate_vault_id(),
            name: default_vault_name(&normalized),
            path: normalized,
            ssh_key_path: detected_repo_key,
            auto_sync_enabled: None,
            auto_sync_interval_minutes: None,
            sync_on_open: None,
            last_opened_at: None,
        });
        changed = true;
    }

    if store.active_vault_id.is_none() {
        if let Some(active_raw) = active_path {
            let norm_active = normalize_vault_path_str(active_raw);
            if let Some(found) = store
                .vaults
                .iter()
                .find(|v| paths_match(&v.path, &norm_active))
            {
                store.active_vault_id = Some(found.id.clone());
                changed = true;
            }
        }
    }

    if changed {
        save_store(store_path, &store)?;
    }

    Ok(hydrate_store(&store))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("markvault-vaults-{}-{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn multi_vault_crud_and_per_vault_ssh_keys() {
        let base = make_temp_dir("crud");
        let store_path = base.join("vaults.json");
        let personal_dir = base.join("Personal");
        let work_dir = base.join("Work");
        let key_personal = base.join("id_ed25519_personal");
        let key_work = base.join("id_ed25519_work");

        fs::create_dir_all(&personal_dir).unwrap();
        fs::create_dir_all(&work_dir).unwrap();
        fs::write(&key_personal, "-----BEGIN OPENSSH PRIVATE KEY-----\ntest1\n").unwrap();
        fs::write(&key_work, "-----BEGIN OPENSSH PRIVATE KEY-----\ntest2\n").unwrap();

        let state = register_vault_at(
            &store_path,
            &personal_dir.to_string_lossy(),
            Some("Personal Notes"),
            Some(&key_personal.to_string_lossy()),
            true,
        )
        .unwrap();
        assert_eq!(state.vaults.len(), 1);
        let personal_id = state.vaults[0].id.clone();
        assert_eq!(state.active_vault_id.as_deref(), Some(personal_id.as_str()));

        let state = register_vault_at(
            &store_path,
            &work_dir.to_string_lossy(),
            None,
            Some(&key_work.to_string_lossy()),
            true,
        )
        .unwrap();
        assert_eq!(state.vaults.len(), 2);
        let work_id = state.vaults[1].id.clone();

        let state = rename_vault_at(&store_path, &personal_id, "My Personal").unwrap();
        assert_eq!(state.vaults[0].name, "My Personal");

        let state = set_vault_sync_settings_at(&store_path, &work_id, true, 5, true).unwrap();
        assert_eq!(state.vaults[1].auto_sync_enabled, Some(true));
        assert_eq!(state.vaults[1].auto_sync_interval_minutes, Some(5));

        let state = set_active_vault_at(&store_path, Some(&personal_id)).unwrap();
        assert_eq!(state.active_vault_id.as_deref(), Some(personal_id.as_str()));

        let state = set_vault_ssh_key_at(&store_path, &work_id, None).unwrap();
        assert_eq!(state.vaults[1].ssh_key_path, None);

        let state = remove_vault_at(&store_path, &work_id).unwrap();
        assert_eq!(state.vaults.len(), 1);
        assert!(work_dir.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rejects_pub_file_as_ssh_key() {
        let base = make_temp_dir("pub");
        let store_path = base.join("vaults.json");
        let v_dir = base.join("Vault");
        let pub_key = base.join("id_ed25519.pub");
        fs::create_dir_all(&v_dir).unwrap();
        fs::write(&pub_key, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA test@host\n").unwrap();

        let err = register_vault_at(
            &store_path,
            &v_dir.to_string_lossy(),
            None,
            Some(&pub_key.to_string_lossy()),
            true,
        )
        .unwrap_err();
        assert!(err.contains(".pub"));

        let _ = fs::remove_dir_all(&base);
    }
}
