use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SecurityConfig {
    enabled: bool,
    password_hash: Option<String>,
    auto_lock_minutes: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockStatus {
    pub enabled: bool,
    pub auto_lock_minutes: u32,
}

fn config_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {}", e))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create config directory: {}", e))?;
    Ok(dir.join("security.json"))
}

fn load_config(path: &Path) -> Result<SecurityConfig, String> {
    if !path.exists() {
        return Ok(SecurityConfig::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read security config: {}", e))?;
    serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse security config: {}", e))
}

fn save_config(path: &Path, cfg: &SecurityConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create security config dir: {}", e))?;
    }
    let serialized = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed to serialize security config: {}", e))?;
    fs::write(path, serialized)
        .map_err(|e| format!("Failed to write security config: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("Failed to hash password: {}", e))
}

pub fn verify_hash(password: &str, phc_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(phc_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

fn set_password_at(
    path: &Path,
    current_password: Option<&str>,
    new_password: &str,
    auto_lock_minutes: Option<u32>,
) -> Result<LockStatus, String> {
    if new_password.len() < 4 {
        return Err("Password must be at least 4 characters long.".to_string());
    }

    let mut cfg = load_config(path)?;
    if cfg.enabled {
        let existing_hash = cfg
            .password_hash
            .as_deref()
            .ok_or_else(|| "Security config is missing stored hash.".to_string())?;
        let provided = current_password.unwrap_or("");
        if !verify_hash(provided, existing_hash) {
            return Err("Current password is incorrect.".to_string());
        }
    }

    cfg.password_hash = Some(hash_password(new_password)?);
    cfg.enabled = true;
    if let Some(mins) = auto_lock_minutes {
        cfg.auto_lock_minutes = mins;
    }
    save_config(path, &cfg)?;

    Ok(LockStatus {
        enabled: cfg.enabled,
        auto_lock_minutes: cfg.auto_lock_minutes,
    })
}

fn verify_password_at(path: &Path, password: &str) -> Result<bool, String> {
    let cfg = load_config(path)?;
    if !cfg.enabled {
        return Ok(true);
    }
    let Some(hash) = cfg.password_hash.as_deref() else {
        return Ok(false);
    };
    Ok(verify_hash(password, hash))
}

fn disable_password_at(path: &Path, current_password: &str) -> Result<LockStatus, String> {
    let mut cfg = load_config(path)?;
    if cfg.enabled {
        let existing_hash = cfg
            .password_hash
            .as_deref()
            .ok_or_else(|| "Security config is missing stored hash.".to_string())?;
        if !verify_hash(current_password, existing_hash) {
            return Err("Current password is incorrect.".to_string());
        }
    }

    cfg.enabled = false;
    cfg.password_hash = None;
    cfg.auto_lock_minutes = 0;
    save_config(path, &cfg)?;

    Ok(LockStatus {
        enabled: false,
        auto_lock_minutes: 0,
    })
}

#[tauri::command]
pub fn get_lock_status(app: tauri::AppHandle) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    let cfg = load_config(&path)?;
    Ok(LockStatus {
        enabled: cfg.enabled && cfg.password_hash.is_some(),
        auto_lock_minutes: cfg.auto_lock_minutes,
    })
}

#[tauri::command]
pub fn set_app_password(
    app: tauri::AppHandle,
    current_password: Option<String>,
    new_password: String,
    auto_lock_minutes: Option<u32>,
) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    set_password_at(
        &path,
        current_password.as_deref(),
        &new_password,
        auto_lock_minutes,
    )
}

#[tauri::command]
pub fn verify_app_password(app: tauri::AppHandle, password: String) -> Result<bool, String> {
    let path = config_file_path(&app)?;
    verify_password_at(&path, &password)
}

#[tauri::command]
pub fn disable_app_password(
    app: tauri::AppHandle,
    current_password: String,
) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    disable_password_at(&path, &current_password)
}

#[tauri::command]
pub fn set_auto_lock_minutes(
    app: tauri::AppHandle,
    minutes: u32,
) -> Result<LockStatus, String> {
    let path = config_file_path(&app)?;
    let mut cfg = load_config(&path)?;
    cfg.auto_lock_minutes = minutes;
    save_config(&path, &cfg)?;
    Ok(LockStatus {
        enabled: cfg.enabled && cfg.password_hash.is_some(),
        auto_lock_minutes: cfg.auto_lock_minutes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_config_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("markvault-sec-{}-{}", label, nanos))
            .join("security.json")
    }

    #[test]
    fn password_lifecycle_works() {
        let path = temp_config_path("lifecycle");
        let status = set_password_at(&path, None, "my-secret-123", Some(15)).unwrap();
        assert!(status.enabled);
        assert_eq!(status.auto_lock_minutes, 15);

        assert!(verify_password_at(&path, "my-secret-123").unwrap());
        assert!(!verify_password_at(&path, "wrong-password").unwrap());

        // Changing password requires current password
        assert!(set_password_at(&path, Some("wrong"), "new-secret-456", None).is_err());
        set_password_at(&path, Some("my-secret-123"), "new-secret-456", None).unwrap();
        assert!(verify_password_at(&path, "new-secret-456").unwrap());

        // Disabling requires current password
        assert!(disable_password_at(&path, "wrong").is_err());
        let disabled = disable_password_at(&path, "new-secret-456").unwrap();
        assert!(!disabled.enabled);

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
