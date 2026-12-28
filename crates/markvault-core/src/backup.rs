use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::Argon2;
use rand::RngCore;
use serde::Serialize;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAGIC: &[u8; 4] = b"MVBK";
const FORMAT_VERSION: u8 = 1;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const HEADER_LEN: usize = 4 + 1 + SALT_LEN + NONCE_LEN;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub path: String,
    pub file_count: usize,
    pub bytes: u64,
    pub encrypted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInspection {
    pub path: String,
    pub encrypted: bool,
    pub format: String,
    pub size_bytes: u64,
    pub file_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub dest_path: String,
    pub file_count: usize,
    pub encrypted: bool,
}

pub struct BackupPayload {
    pub bytes: Vec<u8>,
    pub file_count: usize,
    pub encrypted: bool,
}

fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Key derivation failed: {}", e))?;
    Ok(key)
}

fn encrypt_payload(plaintext: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);

    let key = derive_key(password, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Cipher initialization failed: {}", e))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|_| "Encryption failed.".to_string())?;

    let mut out = Vec::with_capacity(HEADER_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC);
    out.push(FORMAT_VERSION);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

fn decrypt_payload(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if data.len() <= HEADER_LEN || &data[0..4] != MAGIC {
        return Err("Invalid encrypted backup file format.".to_string());
    }
    if data[4] != FORMAT_VERSION {
        return Err(format!("Unsupported backup format version: {}", data[4]));
    }
    let salt = &data[5..5 + SALT_LEN];
    let nonce_bytes = &data[5 + SALT_LEN..HEADER_LEN];
    let ciphertext = &data[HEADER_LEN..];

    let key = derive_key(password, salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Cipher initialization failed: {}", e))?;
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Incorrect backup password or corrupted backup file.".to_string())
}

fn to_posix_path(rel: &Path) -> String {
    rel.components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn create_vault_zip_bytes(vault_root: &Path, include_git: bool) -> Result<(Vec<u8>, usize), String> {
    if !vault_root.exists() || !vault_root.is_dir() {
        return Err(format!("Vault folder not found: {}", vault_root.display()));
    }

    let mut buffer = Cursor::new(Vec::new());
    let mut file_count = 0usize;

    {
        let mut zip = ZipWriter::new(&mut buffer);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        for entry in WalkDir::new(vault_root)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                let name = e.file_name().to_string_lossy();
                if !include_git && name == ".git" {
                    return false;
                }
                name != ".DS_Store" && name != "Thumbs.db" && name != "node_modules"
            })
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let rel = path
                .strip_prefix(vault_root)
                .map_err(|e| format!("Relative path error: {}", e))?;
            let posix = to_posix_path(rel);
            if posix.is_empty() {
                continue;
            }

            let content = fs::read(path)
                .map_err(|e| format!("Failed to read {}: {}", posix, e))?;
            zip.start_file(&posix, options)
                .map_err(|e| format!("Failed to add {} to backup: {}", posix, e))?;
            zip.write_all(&content)
                .map_err(|e| format!("Failed to write {} to backup: {}", posix, e))?;
            file_count += 1;
        }

        zip.finish()
            .map_err(|e| format!("Failed to finalize backup archive: {}", e))?;
    }

    Ok((buffer.into_inner(), file_count))
}

fn extract_zip_safely(zip_bytes: Vec<u8>, dest_root: &Path) -> Result<usize, String> {
    fs::create_dir_all(dest_root)
        .map_err(|e| format!("Failed to create destination folder: {}", e))?;

    let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
        .map_err(|e| format!("Invalid ZIP archive: {}", e))?;

    let mut extracted = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read archive entry {}: {}", i, e))?;

        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err(format!("Blocked unsafe path in backup: {}", entry.name()));
        };

        if rel_path.as_os_str().is_empty() {
            continue;
        }

        for comp in rel_path.components() {
            if matches!(
                comp,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            ) {
                return Err(format!("Blocked unsafe path in backup: {}", entry.name()));
            }
        }

        let target = dest_root.join(&rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|e| format!("Failed to create directory {}: {}", target.display(), e))?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent dir: {}", e))?;
            }
            let mut bytes = Vec::new();
            entry
                .read_to_end(&mut bytes)
                .map_err(|e| format!("Failed to extract {}: {}", entry.name(), e))?;
            fs::write(&target, bytes)
                .map_err(|e| format!("Failed to write {}: {}", target.display(), e))?;
            extracted += 1;
        }
    }

    Ok(extracted)
}

pub fn backup_vault_to_bytes(
    vault_path: &str,
    password: Option<&str>,
    include_git: bool,
) -> Result<BackupPayload, String> {
    let vault_root = PathBuf::from(vault_path);
    let (zip_bytes, file_count) = create_vault_zip_bytes(&vault_root, include_git)?;

    let trimmed_password = password.map(str::trim).filter(|p| !p.is_empty());

    let (bytes, encrypted) = if let Some(pwd) = trimmed_password {
        if pwd.len() < 4 {
            return Err("Backup password must be at least 4 characters long.".to_string());
        }
        (encrypt_payload(&zip_bytes, pwd)?, true)
    } else {
        (zip_bytes, false)
    };

    Ok(BackupPayload {
        bytes,
        file_count,
        encrypted,
    })
}

pub fn backup_vault(
    vault_path: String,
    dest_path: String,
    password: Option<String>,
    include_git: Option<bool>,
) -> Result<BackupResult, String> {
    let payload = backup_vault_to_bytes(
        &vault_path,
        password.as_deref(),
        include_git.unwrap_or(false),
    )?;
    let dest = PathBuf::from(&dest_path);

    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create backup output directory: {}", e))?;
        }
    }

    fs::write(&dest, &payload.bytes)
        .map_err(|e| format!("Failed to write backup file: {}", e))?;

    Ok(BackupResult {
        path: dest.to_string_lossy().to_string(),
        file_count: payload.file_count,
        bytes: payload.bytes.len() as u64,
        encrypted: payload.encrypted,
    })
}

pub fn inspect_backup_bytes(label: String, data: &[u8]) -> Result<BackupInspection, String> {
    let size_bytes = data.len() as u64;

    if data.len() >= HEADER_LEN && &data[0..4] == MAGIC {
        return Ok(BackupInspection {
            path: label,
            encrypted: true,
            format: "mvbackup".to_string(),
            size_bytes,
            file_count: None,
        });
    }

    if data.len() >= 4 && &data[0..2] == b"PK" {
        let archive = ZipArchive::new(Cursor::new(data))
            .map_err(|e| format!("Corrupted ZIP backup: {}", e))?;
        return Ok(BackupInspection {
            path: label,
            encrypted: false,
            format: "zip".to_string(),
            size_bytes,
            file_count: Some(archive.len()),
        });
    }

    Err("Selected file is not a valid MarkVault backup (.mvbackup or .zip).".to_string())
}

pub fn inspect_backup(backup_path: String) -> Result<BackupInspection, String> {
    let path = PathBuf::from(&backup_path);
    let data = fs::read(&path).map_err(|e| format!("Failed to read backup file: {}", e))?;
    inspect_backup_bytes(backup_path, &data)
}

pub fn restore_vault_from_bytes(
    data: &[u8],
    dest_vault_path: &str,
    password: Option<&str>,
) -> Result<RestoreResult, String> {
    let dest = PathBuf::from(dest_vault_path);

    let is_encrypted = data.len() >= HEADER_LEN && &data[0..4] == MAGIC;
    let zip_bytes = if is_encrypted {
        let pwd = password
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .ok_or_else(|| "This backup is encrypted. Please enter the password.".to_string())?;
        decrypt_payload(data, pwd)?
    } else if data.len() >= 4 && &data[0..2] == b"PK" {
        data.to_vec()
    } else {
        return Err("Unsupported or corrupted backup file.".to_string());
    };

    let file_count = extract_zip_safely(zip_bytes, &dest)?;

    Ok(RestoreResult {
        dest_path: dest.to_string_lossy().to_string(),
        file_count,
        encrypted: is_encrypted,
    })
}

pub fn restore_vault(
    backup_path: String,
    dest_vault_path: String,
    password: Option<String>,
) -> Result<RestoreResult, String> {
    let src = PathBuf::from(&backup_path);
    let data = fs::read(&src).map_err(|e| format!("Failed to read backup file: {}", e))?;
    restore_vault_from_bytes(&data, &dest_vault_path, password.as_deref())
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
        let dir = std::env::temp_dir().join(format!("markvault-bkp-{}-{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn plain_zip_backup_and_restore_roundtrip() {
        let base = make_temp_dir("zip");
        let src = base.join("src-vault");
        let dst = base.join("dst-vault");
        let archive = base.join("vault.zip");

        fs::create_dir_all(src.join("Projects")).unwrap();
        fs::create_dir_all(src.join(".git")).unwrap();
        fs::write(src.join("Welcome.md"), "# Hello").unwrap();
        fs::write(src.join("Projects/Plan.md"), "- [x] Ship").unwrap();
        fs::write(src.join(".git/config"), "ignored").unwrap();

        let res = backup_vault(
            src.to_string_lossy().to_string(),
            archive.to_string_lossy().to_string(),
            None,
            Some(false),
        )
        .unwrap();
        assert!(!res.encrypted);
        assert_eq!(res.file_count, 2);

        let info = inspect_backup(archive.to_string_lossy().to_string()).unwrap();
        assert!(!info.encrypted);
        assert_eq!(info.format, "zip");
        assert_eq!(info.file_count, Some(2));

        let restored = restore_vault(
            archive.to_string_lossy().to_string(),
            dst.to_string_lossy().to_string(),
            None,
        )
        .unwrap();
        assert_eq!(restored.file_count, 2);
        assert_eq!(fs::read_to_string(dst.join("Welcome.md")).unwrap(), "# Hello");
        assert_eq!(
            fs::read_to_string(dst.join("Projects/Plan.md")).unwrap(),
            "- [x] Ship"
        );
        assert!(!dst.join(".git").exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn encrypted_mvbackup_roundtrip_and_bytes_api() {
        let base = make_temp_dir("enc");
        let src = base.join("src-vault");
        let dst = base.join("dst-vault");

        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("Secret.md"), "Top secret notes").unwrap();

        let payload = backup_vault_to_bytes(
            &src.to_string_lossy(),
            Some("super-secret-pass"),
            false,
        )
        .unwrap();
        assert!(payload.encrypted);
        assert_eq!(payload.file_count, 1);

        let info = inspect_backup_bytes("vault.mvbackup".into(), &payload.bytes).unwrap();
        assert!(info.encrypted);
        assert_eq!(info.format, "mvbackup");

        assert!(restore_vault_from_bytes(
            &payload.bytes,
            &dst.to_string_lossy(),
            Some("wrong-pass"),
        )
        .is_err());

        let restored = restore_vault_from_bytes(
            &payload.bytes,
            &dst.to_string_lossy(),
            Some("super-secret-pass"),
        )
        .unwrap();
        assert!(restored.encrypted);
        assert_eq!(restored.file_count, 1);
        assert_eq!(
            fs::read_to_string(dst.join("Secret.md")).unwrap(),
            "Top secret notes"
        );

        let _ = fs::remove_dir_all(&base);
    }
}
