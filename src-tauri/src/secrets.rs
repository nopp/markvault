use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::Argon2;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const MAGIC: &[u8; 4] = b"MVSC";
const FORMAT_VERSION: u8 = 1;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const HEADER_LEN: usize = 4 + 1 + SALT_LEN + NONCE_LEN;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretNote {
    pub id: String,
    pub title: String,
    pub content: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecretVaultPayload {
    notes: Vec<SecretNote>,
}

fn secret_vault_file(vault_path: &str) -> Result<PathBuf, String> {
    let root = Path::new(vault_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_path));
    }
    Ok(root.join(".vault-secrets").join("vault.mvsec"))
}

fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Key derivation failed: {}", e))?;
    Ok(key)
}

fn encrypt_bytes(plaintext: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if password.len() < 4 {
        return Err("Secret notes password must be at least 4 characters.".to_string());
    }
    let mut salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);

    let key = derive_key(password, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Cipher init failed: {}", e))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|_| "Failed to encrypt secret notes.".to_string())?;

    let mut out = Vec::with_capacity(HEADER_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC);
    out.push(FORMAT_VERSION);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

fn decrypt_bytes(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if data.len() <= HEADER_LEN || &data[0..4] != MAGIC {
        return Err("Invalid secret vault file format.".to_string());
    }
    if data[4] != FORMAT_VERSION {
        return Err(format!("Unsupported secret vault version: {}", data[4]));
    }
    let salt = &data[5..5 + SALT_LEN];
    let nonce_bytes = &data[5 + SALT_LEN..HEADER_LEN];
    let ciphertext = &data[HEADER_LEN..];

    let key = derive_key(password, salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Cipher init failed: {}", e))?;
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Incorrect password for hidden notes.".to_string())
}

#[tauri::command]
pub fn has_secret_vault(vault_path: String) -> Result<bool, String> {
    let file = secret_vault_file(&vault_path)?;
    Ok(file.exists())
}

#[tauri::command]
pub fn unlock_secret_notes(
    vault_path: String,
    password: String,
) -> Result<Vec<SecretNote>, String> {
    let file = secret_vault_file(&vault_path)?;
    if !file.exists() {
        return Err("No hidden notes vault exists yet.".to_string());
    }
    let data = fs::read(&file)
        .map_err(|e| format!("Failed to read hidden notes file: {}", e))?;
    let plaintext = decrypt_bytes(&data, &password)?;
    let payload: SecretVaultPayload = serde_json::from_slice(&plaintext)
        .map_err(|e| format!("Failed to parse hidden notes payload: {}", e))?;
    Ok(payload.notes)
}

#[tauri::command]
pub fn save_secret_notes(
    vault_path: String,
    password: String,
    notes: Vec<SecretNote>,
) -> Result<(), String> {
    let file = secret_vault_file(&vault_path)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create .vault-secrets directory: {}", e))?;
    }

    let payload = SecretVaultPayload { notes };
    let json = serde_json::to_vec(&payload)
        .map_err(|e| format!("Failed to serialize hidden notes: {}", e))?;
    let encrypted = encrypt_bytes(&json, &password)?;

    fs::write(&file, encrypted)
        .map_err(|e| format!("Failed to save hidden notes: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&file, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

#[tauri::command]
pub fn change_secret_vault_password(
    vault_path: String,
    current_password: String,
    new_password: String,
) -> Result<(), String> {
    if new_password.len() < 4 {
        return Err("New password must be at least 4 characters.".to_string());
    }
    let notes = unlock_secret_notes(vault_path.clone(), current_password)?;
    save_secret_notes(vault_path, new_password, notes)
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
        let dir = std::env::temp_dir().join(format!("markvault-secnote-{}-{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn secret_notes_encrypt_unlock_and_rekey() {
        let dir = make_temp_vault("roundtrip");
        let dir_str = dir.to_string_lossy().to_string();

        assert!(!has_secret_vault(dir_str.clone()).unwrap());

        let notes = vec![SecretNote {
            id: "n1".into(),
            title: "Bank & Recovery Codes".into(),
            content: "recovery-code-9999".into(),
            updated_at: "2026-12-15T15:00:00Z".into(),
        }];

        save_secret_notes(dir_str.clone(), "vault-pass-1".into(), notes.clone()).unwrap();
        assert!(has_secret_vault(dir_str.clone()).unwrap());

        // Plaintext title & content must NOT appear on disk
        let raw = fs::read(dir.join(".vault-secrets/vault.mvsec")).unwrap();
        let raw_lossy = String::from_utf8_lossy(&raw);
        assert!(!raw_lossy.contains("recovery-code-9999"));
        assert!(!raw_lossy.contains("Bank & Recovery Codes"));

        // Wrong password fails
        assert!(unlock_secret_notes(dir_str.clone(), "wrong-pass".into()).is_err());

        // Correct password decrypts
        let unlocked = unlock_secret_notes(dir_str.clone(), "vault-pass-1".into()).unwrap();
        assert_eq!(unlocked, notes);

        // Password change works
        change_secret_vault_password(
            dir_str.clone(),
            "vault-pass-1".into(),
            "vault-pass-2".into(),
        )
        .unwrap();
        assert!(unlock_secret_notes(dir_str.clone(), "vault-pass-1".into()).is_err());
        let unlocked2 = unlock_secret_notes(dir_str, "vault-pass-2".into()).unwrap();
        assert_eq!(unlocked2, notes);

        let _ = fs::remove_dir_all(&dir);
    }
}
