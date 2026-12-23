use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{Emitter, Manager};
use walkdir::WalkDir;

use crate::search;

pub const DEFAULT_MCP_PORT: u16 = 27124;
const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";
const MAX_HTTP_HEADER_BYTES: usize = 32 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_NOTES_LIST: usize = 1000;
const MAX_BATCH_READ: usize = 10;
const SERVER_NAME: &str = "markvault";
const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfig {
    pub enabled: bool,
    pub port: u16,
    pub require_auth: bool,
    pub auth_token: String,
    pub active_vault_path: Option<String>,
    #[serde(default)]
    pub allow_write: bool,
    #[serde(default)]
    pub allowed_write_folders: Vec<String>,
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_MCP_PORT,
            require_auth: true,
            auth_token: generate_secure_token(),
            active_vault_path: None,
            allow_write: false,
            allowed_write_folders: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub endpoint: String,
    pub require_auth: bool,
    pub auth_token: String,
    pub allow_write: bool,
    pub allowed_write_folders: Vec<String>,
    pub active_vault_path: Option<String>,
    pub locked: bool,
    pub executable_path: String,
    pub request_count: u64,
    pub last_request_at: Option<String>,
    pub last_method: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct McpWritePolicy {
    pub allow_write: bool,
    pub allowed_write_folders: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpVaultChangedEvent {
    pub action: String,
    pub path: String,
}

#[derive(Debug, Clone)]
pub struct McpSharedContext {
    pub vault_path: Option<String>,
    pub locked: bool,
    pub require_auth: bool,
    pub auth_token: String,
    pub allow_write: bool,
    pub allowed_write_folders: Vec<String>,
    pub app_handle: Option<tauri::AppHandle>,
    pub request_count: u64,
    pub last_request_at: Option<String>,
    pub last_method: Option<String>,
    pub last_error: Option<String>,
    pub session_ids: HashSet<String>,
}

impl Default for McpSharedContext {
    fn default() -> Self {
        Self {
            vault_path: None,
            locked: false,
            require_auth: true,
            auth_token: String::new(),
            allow_write: false,
            allowed_write_folders: Vec::new(),
            app_handle: None,
            request_count: 0,
            last_request_at: None,
            last_method: None,
            last_error: None,
            session_ids: HashSet::new(),
        }
    }
}

struct RunningServer {
    port: u16,
    shutdown: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl RunningServer {
    fn stop(&mut self) {
        self.shutdown.store(true, Ordering::SeqCst);
        // Wake up blocking accept loop immediately.
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from(([127, 0, 0, 1], self.port)),
            Duration::from_millis(150),
        );
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for RunningServer {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct McpServerState {
    config: Mutex<McpConfig>,
    context: Arc<Mutex<McpSharedContext>>,
    running: Mutex<Option<RunningServer>>,
}

impl McpServerState {
    pub fn new() -> Self {
        Self {
            config: Mutex::new(McpConfig::default()),
            context: Arc::new(Mutex::new(McpSharedContext::default())),
            running: Mutex::new(None),
        }
    }
}

fn generate_secure_token() -> String {
    let mut bytes = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(bytes.len() * 2 + 4);
    hex.push_str("mv_");
    for b in bytes {
        hex.push_str(&format!("{:02x}", b));
    }
    hex
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn config_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {}", e))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create config directory: {}", e))?;
    Ok(dir.join("mcp.json"))
}

fn default_os_config_file_path() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("com.markvault.desktop")
                .join("mcp.json"),
        )
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")?;
        Some(
            PathBuf::from(appdata)
                .join("com.markvault.desktop")
                .join("mcp.json"),
        )
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            return Some(
                PathBuf::from(xdg)
                    .join("com.markvault.desktop")
                    .join("mcp.json"),
            );
        }
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join(".config")
                .join("com.markvault.desktop")
                .join("mcp.json"),
        )
    }
}

fn load_config(path: &Path) -> Result<McpConfig, String> {
    if !path.exists() {
        return Ok(McpConfig::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read MCP config: {}", e))?;
    let mut cfg: McpConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse MCP config: {}", e))?;
    if cfg.port < 1024 {
        cfg.port = DEFAULT_MCP_PORT;
    }
    if cfg.auth_token.trim().len() < 16 {
        cfg.auth_token = generate_secure_token();
    }
    cfg.allowed_write_folders = normalize_write_folders(&cfg.allowed_write_folders)
        .unwrap_or_default();
    Ok(cfg)
}

fn normalize_write_folders(raw: &[String]) -> Result<Vec<String>, String> {
    let mut cleaned = Vec::new();
    let mut seen = HashSet::new();
    for item in raw {
        let normalized = item
            .trim()
            .replace('\\', "/")
            .trim_matches('/')
            .to_string();
        if normalized.is_empty() {
            continue;
        }
        if has_disallowed_rel_component(Path::new(&normalized)) {
            return Err(format!(
                "Invalid write folder '{}': hidden folders and parent traversal are not allowed.",
                item
            ));
        }
        let key = normalized.to_lowercase();
        if seen.insert(key) {
            cleaned.push(normalized);
        }
    }
    Ok(cleaned)
}

fn save_config(path: &Path, cfg: &McpConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create MCP config dir: {}", e))?;
    }
    let serialized = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed to serialize MCP config: {}", e))?;
    fs::write(path, serialized)
        .map_err(|e| format!("Failed to write MCP config: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

fn current_executable_path() -> String {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "markvault".to_string())
}

fn build_status(state: &McpServerState) -> McpStatus {
    let cfg = state.config.lock().unwrap().clone();
    let ctx = state.context.lock().unwrap().clone();
    let running = state.running.lock().unwrap().is_some();

    McpStatus {
        enabled: cfg.enabled,
        running,
        port: cfg.port,
        endpoint: format!("http://127.0.0.1:{}/mcp", cfg.port),
        require_auth: cfg.require_auth,
        auth_token: cfg.auth_token,
        allow_write: cfg.allow_write,
        allowed_write_folders: cfg.allowed_write_folders,
        active_vault_path: ctx.vault_path.or(cfg.active_vault_path),
        locked: ctx.locked,
        executable_path: current_executable_path(),
        request_count: ctx.request_count,
        last_request_at: ctx.last_request_at,
        last_method: ctx.last_method,
        last_error: ctx.last_error,
    }
}

fn apply_server_lifecycle(state: &McpServerState, cfg: &McpConfig) -> Result<(), String> {
    {
        let mut ctx = state.context.lock().unwrap();
        ctx.require_auth = cfg.require_auth;
        ctx.auth_token = cfg.auth_token.clone();
        ctx.allow_write = cfg.allow_write;
        ctx.allowed_write_folders = cfg.allowed_write_folders.clone();
        if ctx.vault_path.is_none() {
            ctx.vault_path = cfg.active_vault_path.clone();
        }
    }

    let mut running_guard = state.running.lock().unwrap();
    let currently_running_port = running_guard.as_ref().map(|r| r.port);

    if !cfg.enabled {
        if let Some(mut srv) = running_guard.take() {
            srv.stop();
        }
        return Ok(());
    }

    if currently_running_port == Some(cfg.port) {
        return Ok(());
    }

    if let Some(mut srv) = running_guard.take() {
        srv.stop();
    }

    let server = start_http_server(cfg.port, Arc::clone(&state.context))?;
    *running_guard = Some(server);
    Ok(())
}

pub fn init_mcp_on_startup(app: &tauri::AppHandle) {
    let state = app.state::<McpServerState>();
    let path = match config_file_path(app) {
        Ok(p) => p,
        Err(_) => return,
    };

    let cfg = match load_config(&path) {
        Ok(c) => c,
        Err(_) => McpConfig::default(),
    };

    if !path.exists() {
        let _ = save_config(&path, &cfg);
    }

    {
        let mut cfg_guard = state.config.lock().unwrap();
        *cfg_guard = cfg.clone();
    }
    {
        let mut ctx = state.context.lock().unwrap();
        ctx.vault_path = cfg.active_vault_path.clone();
        ctx.require_auth = cfg.require_auth;
        ctx.auth_token = cfg.auth_token.clone();
        ctx.allow_write = cfg.allow_write;
        ctx.allowed_write_folders = cfg.allowed_write_folders.clone();
        ctx.app_handle = Some(app.clone());
    }

    if cfg.enabled {
        if let Err(err) = apply_server_lifecycle(&state, &cfg) {
            let mut ctx = state.context.lock().unwrap();
            ctx.last_error = Some(err);
        }
    }
}

#[tauri::command]
pub fn get_mcp_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    let path = config_file_path(&app)?;
    if path.exists() {
        if let Ok(cfg) = load_config(&path) {
            let mut guard = state.config.lock().unwrap();
            if guard.auth_token.is_empty() {
                *guard = cfg;
            }
        }
    }
    Ok(build_status(&state))
}

#[tauri::command]
pub fn update_mcp_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
    enabled: bool,
    port: u16,
    require_auth: bool,
    allow_write: Option<bool>,
    allowed_write_folders: Option<Vec<String>>,
) -> Result<McpStatus, String> {
    if port < 1024 {
        return Err("Port must be between 1024 and 65535.".to_string());
    }

    let path = config_file_path(&app)?;
    let mut next_cfg = state.config.lock().unwrap().clone();
    if next_cfg.auth_token.trim().len() < 16 {
        next_cfg.auth_token = generate_secure_token();
    }
    next_cfg.enabled = enabled;
    next_cfg.port = port;
    next_cfg.require_auth = require_auth;
    if let Some(aw) = allow_write {
        next_cfg.allow_write = aw;
    }
    if let Some(folders) = allowed_write_folders {
        next_cfg.allowed_write_folders = normalize_write_folders(&folders)?;
    }

    {
        let mut ctx = state.context.lock().unwrap();
        if ctx.app_handle.is_none() {
            ctx.app_handle = Some(app.clone());
        }
        if ctx.vault_path.is_some() {
            next_cfg.active_vault_path = ctx.vault_path.clone();
        }
    }

    apply_server_lifecycle(&state, &next_cfg)?;
    save_config(&path, &next_cfg)?;

    {
        let mut guard = state.config.lock().unwrap();
        *guard = next_cfg;
    }
    {
        let mut ctx = state.context.lock().unwrap();
        ctx.last_error = None;
    }

    Ok(build_status(&state))
}

#[tauri::command]
pub fn regenerate_mcp_token(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    let path = config_file_path(&app)?;
    let new_token = generate_secure_token();

    let next_cfg = {
        let mut guard = state.config.lock().unwrap();
        guard.auth_token = new_token.clone();
        guard.clone()
    };

    {
        let mut ctx = state.context.lock().unwrap();
        ctx.auth_token = new_token;
        ctx.session_ids.clear();
    }

    save_config(&path, &next_cfg)?;
    Ok(build_status(&state))
}

#[tauri::command]
pub fn sync_mcp_context(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
    vault_path: Option<String>,
    locked: bool,
) -> Result<McpStatus, String> {
    let normalized_vault = vault_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    {
        let mut ctx = state.context.lock().unwrap();
        ctx.vault_path = normalized_vault.clone();
        ctx.locked = locked;
    }

    let should_save = {
        let mut cfg = state.config.lock().unwrap();
        if cfg.active_vault_path != normalized_vault {
            cfg.active_vault_path = normalized_vault;
            Some(cfg.clone())
        } else {
            None
        }
    };

    if let Some(cfg) = should_save {
        if let Ok(path) = config_file_path(&app) {
            let _ = save_config(&path, &cfg);
        }
    }

    Ok(build_status(&state))
}

// ---------------------------------------------------------------------------
// Safe Read-Only Vault Access (strictly excludes hidden & encrypted files)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultNoteEntry {
    path: String,
    name: String,
    folder: String,
    size_bytes: u64,
    modified_at: Option<String>,
}

fn is_allowed_note_extension(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase());
    matches!(ext.as_deref(), Some("md") | Some("markdown") | Some("txt"))
}

fn has_disallowed_rel_component(rel: &Path) -> bool {
    for comp in rel.components() {
        match comp {
            Component::Normal(os) => {
                let name = os.to_string_lossy();
                if name.starts_with('.') || name == "node_modules" || name == "Thumbs.db" {
                    return true;
                }
            }
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return true,
            Component::CurDir => {}
        }
    }
    false
}

fn posix_rel_path(root: &Path, full: &Path) -> Result<String, String> {
    let rel = full
        .strip_prefix(root)
        .map_err(|_| "Resolved path escapes vault root.".to_string())?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().to_string()),
            _ => None,
        })
        .collect();
    Ok(parts.join("/"))
}

fn collect_vault_notes(vault_root: &Path) -> Result<Vec<VaultNoteEntry>, String> {
    let canonical_root = fs::canonicalize(vault_root)
        .map_err(|e| format!("Vault directory does not exist or cannot be read: {}", e))?;
    if !canonical_root.is_dir() {
        return Err("Configured vault path is not a directory.".to_string());
    }

    let mut notes = Vec::new();

    for entry in WalkDir::new(&canonical_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !name.starts_with('.') && name != "node_modules" && name != "Thumbs.db"
        })
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_allowed_note_extension(path) {
            continue;
        }
        let Ok(canonical_file) = fs::canonicalize(path) else {
            continue;
        };
        if !canonical_file.starts_with(&canonical_root) {
            continue;
        }
        let Ok(rel) = posix_rel_path(&canonical_root, &canonical_file) else {
            continue;
        };
        if has_disallowed_rel_component(Path::new(&rel)) {
            continue;
        }

        let meta = entry.metadata().ok();
        let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_at = meta
            .and_then(|m| m.modified().ok())
            .map(|t| DateTime::<Utc>::from(t).to_rfc3339());

        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| rel.clone());
        let folder = rel
            .rsplit_once('/')
            .map(|(dir, _)| dir.to_string())
            .unwrap_or_default();

        notes.push(VaultNoteEntry {
            path: rel,
            name,
            folder,
            size_bytes,
            modified_at,
        });
    }

    notes.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    Ok(notes)
}

fn resolve_safe_note_path(vault_root: &Path, raw_rel: &str) -> Result<(PathBuf, String), String> {
    let canonical_root = fs::canonicalize(vault_root)
        .map_err(|e| format!("Vault directory does not exist: {}", e))?;
    if !canonical_root.is_dir() {
        return Err("Vault path is not a directory.".to_string());
    }

    let normalized = raw_rel.trim().replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if trimmed.is_empty() {
        return Err("Note path cannot be empty.".to_string());
    }

    let rel_path = Path::new(trimmed);
    if has_disallowed_rel_component(rel_path) {
        return Err(format!(
            "Access denied: path '{}' is hidden, encrypted, or outside the vault.",
            raw_rel
        ));
    }

    // Try direct path first, then implicit .md/.markdown/.txt extensions.
    let mut candidates = vec![canonical_root.join(rel_path)];
    if rel_path.extension().is_none() {
        candidates.push(canonical_root.join(format!("{}.md", trimmed)));
        candidates.push(canonical_root.join(format!("{}.markdown", trimmed)));
        candidates.push(canonical_root.join(format!("{}.txt", trimmed)));
    }

    for candidate in candidates {
        if candidate.is_file() {
            return validate_canonical_note(&canonical_root, &candidate, raw_rel);
        }
    }

    // Fallback: case-insensitive path or unique basename lookup across the vault.
    let all_notes = collect_vault_notes(&canonical_root)?;
    let needle = trimmed.to_lowercase();
    let needle_no_ext = strip_note_ext(&needle);

    let exact_ci: Vec<&VaultNoteEntry> = all_notes
        .iter()
        .filter(|n| {
            let p = n.path.to_lowercase();
            p == needle || strip_note_ext(&p) == needle_no_ext
        })
        .collect();

    if exact_ci.len() == 1 {
        let candidate = canonical_root.join(&exact_ci[0].path);
        return validate_canonical_note(&canonical_root, &candidate, raw_rel);
    }

    if !trimmed.contains('/') {
        let base_matches: Vec<&VaultNoteEntry> = all_notes
            .iter()
            .filter(|n| {
                let name = n.name.to_lowercase();
                name == needle || strip_note_ext(&name) == needle_no_ext
            })
            .collect();
        if base_matches.len() == 1 {
            let candidate = canonical_root.join(&base_matches[0].path);
            return validate_canonical_note(&canonical_root, &candidate, raw_rel);
        }
        if base_matches.len() > 1 {
            let options: Vec<&str> = base_matches.iter().map(|n| n.path.as_str()).collect();
            return Err(format!(
                "Ambiguous note name '{}'. Multiple matches found: {}",
                raw_rel,
                options.join(", ")
            ));
        }
    }

    Err(format!("Note not found: {}", raw_rel))
}

fn validate_canonical_note(
    canonical_root: &Path,
    candidate: &Path,
    original_input: &str,
) -> Result<(PathBuf, String), String> {
    if !is_allowed_note_extension(candidate) {
        return Err(format!(
            "Unsupported file type for '{}'. Only Markdown (.md, .markdown) and .txt notes can be read.",
            original_input
        ));
    }

    let canonical_target = fs::canonicalize(candidate)
        .map_err(|e| format!("Failed to resolve note '{}': {}", original_input, e))?;

    if !canonical_target.starts_with(canonical_root) {
        return Err(format!(
            "Access denied: '{}' resolves outside the vault.",
            original_input
        ));
    }

    let posix = posix_rel_path(canonical_root, &canonical_target)?;
    if has_disallowed_rel_component(Path::new(&posix)) {
        return Err(format!(
            "Access denied: '{}' is hidden or excluded.",
            original_input
        ));
    }

    Ok((canonical_target, posix))
}

fn strip_note_ext(s: &str) -> &str {
    s.strip_suffix(".md")
        .or_else(|| s.strip_suffix(".markdown"))
        .or_else(|| s.strip_suffix(".txt"))
        .unwrap_or(s)
}

fn read_safe_note(vault_root: &Path, rel_path: &str) -> Result<(String, String), String> {
    let (full, posix) = resolve_safe_note_path(vault_root, rel_path)?;
    let content = fs::read_to_string(&full)
        .map_err(|e| format!("Failed to read note '{}': {}", posix, e))?;
    Ok((posix, content))
}

fn ensure_write_allowed(
    policy: &McpWritePolicy,
    rel_posix: &str,
    is_folder: bool,
) -> Result<(), String> {
    if !policy.allow_write {
        return Err(
            "Write access is disabled. Enable 'Allow write access' in MarkVault Settings -> MCP (AI) (or pass --allow-write in stdio mode)."
                .to_string(),
        );
    }

    if has_disallowed_rel_component(Path::new(rel_posix)) {
        return Err(format!(
            "Write denied: path '{}' is hidden, encrypted, or outside the vault.",
            rel_posix
        ));
    }

    if policy.allowed_write_folders.is_empty() {
        return Ok(());
    }

    let target_folder = if is_folder {
        rel_posix
    } else {
        rel_posix
            .rsplit_once('/')
            .map(|(dir, _)| dir)
            .unwrap_or("")
    };
    let target_lower = target_folder.to_lowercase();

    let allowed = policy.allowed_write_folders.iter().any(|prefix| {
        let p = prefix.to_lowercase();
        !p.is_empty() && (target_lower == p || target_lower.starts_with(&format!("{}/", p)))
    });

    if !allowed {
        return Err(format!(
            "Write denied for '{}'. Writes are restricted to folder(s): {}.",
            rel_posix,
            policy.allowed_write_folders.join(", ")
        ));
    }

    Ok(())
}

fn ensure_ancestors_within_vault(canonical_root: &Path, candidate: &Path) -> Result<(), String> {
    // Check deepest existing ancestor so symlinks cannot redirect creation outside the vault.
    let mut probe = candidate.to_path_buf();
    while !probe.exists() {
        let Some(parent) = probe.parent() else {
            break;
        };
        probe = parent.to_path_buf();
    }
    if probe.exists() {
        let canonical_probe = fs::canonicalize(&probe)
            .map_err(|e| format!("Failed to resolve target directory: {}", e))?;
        if !canonical_probe.starts_with(canonical_root) {
            return Err("Write denied: target resolves outside the vault.".to_string());
        }
        if canonical_probe != canonical_root {
            let rel = posix_rel_path(canonical_root, &canonical_probe)?;
            if has_disallowed_rel_component(Path::new(&rel)) {
                return Err("Write denied: target resolves into a hidden or excluded path.".to_string());
            }
        }
    }
    Ok(())
}

fn resolve_safe_write_note_path(
    vault_root: &Path,
    raw_rel: &str,
    policy: &McpWritePolicy,
    auto_append_md: bool,
) -> Result<(PathBuf, String), String> {
    let canonical_root = fs::canonicalize(vault_root)
        .map_err(|e| format!("Vault directory does not exist: {}", e))?;
    if !canonical_root.is_dir() {
        return Err("Vault path is not a directory.".to_string());
    }

    let mut normalized = raw_rel.trim().replace('\\', "/");
    normalized = normalized.trim_start_matches('/').to_string();
    if normalized.is_empty() {
        return Err("Note path cannot be empty.".to_string());
    }

    if auto_append_md && Path::new(&normalized).extension().is_none() {
        normalized.push_str(".md");
    }

    let rel_path = Path::new(&normalized);
    if !is_allowed_note_extension(rel_path) {
        return Err(format!(
            "Unsupported file type for '{}'. Only Markdown (.md, .markdown) and .txt notes can be written.",
            raw_rel
        ));
    }

    ensure_write_allowed(policy, &normalized, false)?;

    let candidate = canonical_root.join(rel_path);
    ensure_ancestors_within_vault(&canonical_root, &candidate)?;

    if candidate.exists() {
        if candidate.is_dir() {
            return Err(format!("Target path '{}' is a folder, not a note.", normalized));
        }
        let canonical_target = fs::canonicalize(&candidate)
            .map_err(|e| format!("Failed to resolve note '{}': {}", normalized, e))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(format!("Write denied: '{}' resolves outside the vault.", raw_rel));
        }
        let posix = posix_rel_path(&canonical_root, &canonical_target)?;
        ensure_write_allowed(policy, &posix, false)?;
        return Ok((canonical_target, posix));
    }

    Ok((candidate, normalized))
}

fn resolve_safe_write_folder_path(
    vault_root: &Path,
    raw_rel: &str,
    policy: &McpWritePolicy,
) -> Result<(PathBuf, String), String> {
    let canonical_root = fs::canonicalize(vault_root)
        .map_err(|e| format!("Vault directory does not exist: {}", e))?;
    if !canonical_root.is_dir() {
        return Err("Vault path is not a directory.".to_string());
    }

    let normalized = raw_rel
        .trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    if normalized.is_empty() {
        return Err("Folder path cannot be empty.".to_string());
    }

    ensure_write_allowed(policy, &normalized, true)?;

    let candidate = canonical_root.join(&normalized);
    ensure_ancestors_within_vault(&canonical_root, &candidate)?;

    if candidate.exists() && !candidate.is_dir() {
        return Err(format!("A file already exists at '{}'.", normalized));
    }

    Ok((candidate, normalized))
}

fn percent_encode_path(rel_path: &str) -> String {
    let mut out = String::with_capacity(rel_path.len());
    for &b in rel_path.as_bytes() {
        let is_unreserved = b.is_ascii_alphanumeric()
            || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/');
        if is_unreserved {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn percent_decode_path(encoded: &str) -> Result<String, String> {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Invalid percent-encoding in URI.".to_string());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3])
                .map_err(|_| "Invalid UTF-8 in percent-encoding.".to_string())?;
            let val = u8::from_str_radix(hex, 16)
                .map_err(|_| "Invalid hex digits in percent-encoding.".to_string())?;
            out.push(val);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "Decoded URI path is not valid UTF-8.".to_string())
}

fn note_uri(rel_path: &str) -> String {
    format!("markvault://note/{}", percent_encode_path(rel_path))
}

fn parse_note_uri(uri: &str) -> Result<String, String> {
    let rest = uri
        .strip_prefix("markvault://note/")
        .ok_or_else(|| format!("Unsupported resource URI: {}. Expected markvault://note/<path>", uri))?;
    percent_decode_path(rest)
}

// ---------------------------------------------------------------------------
// MCP JSON-RPC 2.0 Protocol Engine
// ---------------------------------------------------------------------------

fn rpc_result(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn rpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into(),
        },
    })
}

fn tool_ok(text: impl Into<String>) -> Value {
    json!({
        "content": [
            {
                "type": "text",
                "text": text.into(),
            }
        ],
        "isError": false,
    })
}

fn tool_err(message: impl Into<String>) -> Value {
    json!({
        "content": [
            {
                "type": "text",
                "text": message.into(),
            }
        ],
        "isError": true,
    })
}

fn tools_definitions(policy: &McpWritePolicy) -> Value {
    let ro = json!({
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": false,
    });
    let rw = json!({
        "readOnlyHint": false,
        "destructiveHint": false,
        "idempotentHint": false,
        "openWorldHint": false,
    });

    let mut tools = vec![
        json!({
            "name": "list_notes",
            "description": "List Markdown and text notes in the active MarkVault vault, optionally filtered by folder or path substring. Hidden and encrypted notes are never listed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": {
                        "type": "string",
                        "description": "Optional relative folder prefix to filter by (e.g. 'Projects' or 'Daily')."
                    },
                    "query": {
                        "type": "string",
                        "description": "Optional case-insensitive substring to filter note paths or filenames."
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Maximum number of notes to return (default 200, max 1000).",
                        "minimum": 1,
                        "maximum": 1000
                    }
                },
                "additionalProperties": false
            },
            "annotations": ro
        }),
        json!({
            "name": "read_note",
            "description": "Read the full Markdown content of a single note in MarkVault by its relative path (e.g. 'Welcome.md' or 'Projects/Roadmap.md').",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path of the note inside the vault (extension optional)."
                    }
                },
                "required": ["path"],
                "additionalProperties": false
            },
            "annotations": ro
        }),
        json!({
            "name": "read_notes",
            "description": "Read multiple notes in a single call (up to 10 paths at once) to minimize round trips.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "paths": {
                        "type": "array",
                        "items": { "type": "string" },
                        "minItems": 1,
                        "maxItems": 10,
                        "description": "List of relative note paths to read."
                    }
                },
                "required": ["paths"],
                "additionalProperties": false
            },
            "annotations": ro
        }),
        json!({
            "name": "search_notes",
            "description": "Full-text search across all non-hidden notes in the MarkVault vault. Returns file paths, line numbers, and matched line excerpts.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Text to search for across note contents."
                    },
                    "caseSensitive": {
                        "type": "boolean",
                        "description": "Whether the search should be case-sensitive (default false)."
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Maximum number of matches to return (default 50, max 250).",
                        "minimum": 1,
                        "maximum": 250
                    }
                },
                "required": ["query"],
                "additionalProperties": false
            },
            "annotations": ro
        }),
        json!({
            "name": "list_tags",
            "description": "List all #tags found across the MarkVault vault along with note counts and referencing files. Optionally filter to a single tag.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tag": {
                        "type": "string",
                        "description": "Optional tag name (with or without leading '#') to filter results."
                    }
                },
                "additionalProperties": false
            },
            "annotations": ro
        }),
        json!({
            "name": "find_backlinks",
            "description": "Find all notes that link to a target note via [[wikilink]] syntax.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path of the target note (e.g. 'Welcome.md')."
                    }
                },
                "required": ["path"],
                "additionalProperties": false
            },
            "annotations": ro
        }),
        json!({
            "name": "get_vault_info",
            "description": "Get summary metadata for the active MarkVault vault: vault name, write permissions, total note count, folders, top tags, and recently modified notes.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            },
            "annotations": ro
        }),
    ];

    if policy.allow_write {
        let scope_hint = if policy.allowed_write_folders.is_empty() {
            String::new()
        } else {
            format!(
                " Restricted to folder(s): {}.",
                policy.allowed_write_folders.join(", ")
            )
        };

        tools.push(json!({
            "name": "create_note",
            "description": format!(
                "Create a new Markdown/text note in MarkVault. Fails if the note already exists unless overwrite=true. Deletion is never permitted.{}",
                scope_hint
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path for the new note (e.g. 'AI-Memory/project-x.md'). '.md' is appended if omitted."
                    },
                    "content": {
                        "type": "string",
                        "description": "Initial Markdown content. Defaults to a level-1 heading based on the filename."
                    },
                    "overwrite": {
                        "type": "boolean",
                        "description": "If true, overwrite an existing note at the same path (default false)."
                    }
                },
                "required": ["path"],
                "additionalProperties": false
            },
            "annotations": rw
        }));

        tools.push(json!({
            "name": "append_to_note",
            "description": format!(
                "Append Markdown content to the end of a note without overwriting existing text. Ideal for AI project memory, session logs, and running notes.{}",
                scope_hint
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path of the target note (e.g. 'AI-Memory/project-x.md')."
                    },
                    "content": {
                        "type": "string",
                        "description": "Markdown text to append to the end of the note."
                    },
                    "createIfMissing": {
                        "type": "boolean",
                        "description": "Create the note if it does not exist yet (default false)."
                    },
                    "separator": {
                        "type": "string",
                        "description": "Separator inserted before appended content when the note is non-empty (default '\\n\\n')."
                    }
                },
                "required": ["path", "content"],
                "additionalProperties": false
            },
            "annotations": rw
        }));

        tools.push(json!({
            "name": "update_note",
            "description": format!(
                "Update an existing note either by replacing its full content ('content') or via targeted find-and-replace ('find' + 'replace'). Never deletes files.{}",
                scope_hint
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path of the existing note to update."
                    },
                    "content": {
                        "type": "string",
                        "description": "Full replacement Markdown content for the note (mutually exclusive with 'find'/'replace')."
                    },
                    "find": {
                        "type": "string",
                        "description": "Exact text snippet to find in the note for targeted replacement."
                    },
                    "replace": {
                        "type": "string",
                        "description": "Replacement text for 'find'."
                    },
                    "replaceAll": {
                        "type": "boolean",
                        "description": "Replace all occurrences of 'find' instead of requiring a single match (default false)."
                    }
                },
                "required": ["path"],
                "additionalProperties": false
            },
            "annotations": rw
        }));

        tools.push(json!({
            "name": "create_folder",
            "description": format!(
                "Create a folder (and any missing parent folders) inside the MarkVault vault to organize notes.{}",
                scope_hint
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative folder path (e.g. 'AI-Memory/MyProject')."
                    }
                },
                "required": ["path"],
                "additionalProperties": false
            },
            "annotations": rw
        }));
    }

    Value::Array(tools)
}

fn prompts_definitions() -> Value {
    json!([
        {
            "name": "summarize_note",
            "description": "Load a MarkVault note and generate a clear structured summary.",
            "arguments": [
                {
                    "name": "path",
                    "description": "Relative path of the note to summarize (e.g. 'Projects/Roadmap.md').",
                    "required": true
                }
            ]
        },
        {
            "name": "vault_briefing",
            "description": "Brief the assistant on the active MarkVault vault structure, tags, and notes related to an optional topic.",
            "arguments": [
                {
                    "name": "topic",
                    "description": "Optional topic or keyword to search across notes.",
                    "required": false
                }
            ]
        }
    ])
}

fn get_active_vault_root(vault_path: Option<&str>, locked: bool) -> Result<PathBuf, String> {
    if locked {
        return Err(
            "MarkVault is currently locked. Unlock the app to allow MCP clients to read notes."
                .to_string(),
        );
    }
    let raw = vault_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "No active MarkVault vault is open. Open a vault in MarkVault or pass --vault <path>."
                .to_string()
        })?;
    let root = PathBuf::from(raw);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Vault folder not found: {}", raw));
    }
    Ok(root)
}

fn execute_tool(
    name: &str,
    args: &Value,
    vault_path: Option<&str>,
    locked: bool,
    policy: &McpWritePolicy,
) -> (Value, Option<McpVaultChangedEvent>) {
    let root = match get_active_vault_root(vault_path, locked) {
        Ok(r) => r,
        Err(e) => return (tool_err(e), None),
    };
    let root_str = root.to_string_lossy().to_string();

    match name {
        "list_notes" => {
            let folder_filter = args
                .get("folder")
                .and_then(Value::as_str)
                .map(|s| s.trim().replace('\\', "/").trim_matches('/').to_lowercase())
                .filter(|s| !s.is_empty());
            let query_filter = args
                .get("query")
                .and_then(Value::as_str)
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty());
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .map(|n| (n as usize).clamp(1, MAX_NOTES_LIST))
                .unwrap_or(200);

            match collect_vault_notes(&root) {
                Ok(all) => {
                    let filtered: Vec<VaultNoteEntry> = all
                        .into_iter()
                        .filter(|n| {
                            if let Some(ref folder) = folder_filter {
                                let nf = n.folder.to_lowercase();
                                if nf != *folder && !nf.starts_with(&format!("{}/", folder)) {
                                    return false;
                                }
                            }
                            if let Some(ref q) = query_filter {
                                if !n.path.to_lowercase().contains(q) {
                                    return false;
                                }
                            }
                            true
                        })
                        .collect();

                    let total = filtered.len();
                    let truncated = total > limit;
                    let notes: Vec<VaultNoteEntry> = filtered.into_iter().take(limit).collect();

                    let payload = json!({
                        "total": total,
                        "returned": notes.len(),
                        "truncated": truncated,
                        "notes": notes,
                    });
                    (tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()), None)
                }
                Err(e) => (tool_err(e), None),
            }
        }
        "read_note" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'path'."), None);
            };
            match read_safe_note(&root, rel_path) {
                Ok((resolved_path, content)) => (
                    tool_ok(format!("# Path: {}\n\n{}", resolved_path, content)),
                    None,
                ),
                Err(e) => (tool_err(e), None),
            }
        }
        "read_notes" => {
            let Some(arr) = args.get("paths").and_then(Value::as_array) else {
                return (tool_err("Missing required parameter: 'paths' (array of strings)."), None);
            };
            if arr.is_empty() {
                return (tool_err("Parameter 'paths' must contain at least one note path."), None);
            }
            if arr.len() > MAX_BATCH_READ {
                return (
                    tool_err(format!(
                        "Too many paths requested ({}). Maximum is {} per call.",
                        arr.len(),
                        MAX_BATCH_READ
                    )),
                    None,
                );
            }

            let mut results = Vec::new();
            let mut errors = Vec::new();
            for item in arr {
                let Some(rel) = item.as_str() else {
                    errors.push(json!({ "path": item, "error": "Path must be a string." }));
                    continue;
                };
                match read_safe_note(&root, rel) {
                    Ok((resolved, content)) => {
                        results.push(json!({
                            "path": resolved,
                            "content": content,
                        }));
                    }
                    Err(e) => {
                        errors.push(json!({
                            "path": rel,
                            "error": e,
                        }));
                    }
                }
            }

            let payload = json!({
                "notes": results,
                "errors": errors,
            });
            (tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()), None)
        }
        "search_notes" => {
            let Some(query) = args.get("query").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'query'."), None);
            };
            if query.trim().is_empty() {
                return (tool_err("Search query cannot be empty."), None);
            }
            let case_sensitive = args.get("caseSensitive").and_then(Value::as_bool);
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .map(|n| (n as usize).clamp(1, 250))
                .unwrap_or(50);

            match search::search_vault(root_str, query.to_string(), case_sensitive) {
                Ok(mut matches) => {
                    let total = matches.len();
                    let truncated = total > limit;
                    matches.truncate(limit);
                    let payload = json!({
                        "query": query,
                        "total": total,
                        "returned": matches.len(),
                        "truncated": truncated,
                        "matches": matches,
                    });
                    (tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()), None)
                }
                Err(e) => (tool_err(e), None),
            }
        }
        "list_tags" => {
            let filter_tag = args
                .get("tag")
                .and_then(Value::as_str)
                .map(|s| s.trim().trim_start_matches('#').to_lowercase())
                .filter(|s| !s.is_empty());

            match search::list_vault_tags(root_str) {
                Ok(mut tags) => {
                    if let Some(ref wanted) = filter_tag {
                        tags.retain(|t| t.tag == *wanted || t.tag.starts_with(&format!("{}/", wanted)));
                    }
                    let payload = json!({
                        "totalTags": tags.len(),
                        "tags": tags,
                    });
                    (tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()), None)
                }
                Err(e) => (tool_err(e), None),
            }
        }
        "find_backlinks" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'path'."), None);
            };
            let target = match resolve_safe_note_path(&root, rel_path) {
                Ok((_, resolved)) => resolved,
                Err(_) => rel_path.trim().trim_start_matches('/').to_string(),
            };
            if has_disallowed_rel_component(Path::new(&target)) {
                return (tool_err("Access denied for hidden or invalid path."), None);
            }
            match search::find_backlinks(root_str, target.clone()) {
                Ok(backlinks) => {
                    let payload = json!({
                        "target": target,
                        "count": backlinks.len(),
                        "backlinks": backlinks,
                    });
                    (tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()), None)
                }
                Err(e) => (tool_err(e), None),
            }
        }
        "get_vault_info" => match collect_vault_notes(&root) {
            Ok(notes) => {
                let vault_name = root
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Vault".to_string());

                let mut folders: HashSet<String> = HashSet::new();
                for n in &notes {
                    if !n.folder.is_empty() {
                        folders.insert(n.folder.clone());
                    }
                }
                let mut folder_list: Vec<String> = folders.into_iter().collect();
                folder_list.sort_by_key(|f| f.to_lowercase());

                let mut recent = notes.clone();
                recent.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
                recent.truncate(10);

                let top_tags: Vec<Value> = search::list_vault_tags(root_str)
                    .unwrap_or_default()
                    .into_iter()
                    .take(20)
                    .map(|t| json!({ "tag": t.tag, "count": t.count }))
                    .collect();

                let payload = json!({
                    "vaultName": vault_name,
                    "readOnly": !policy.allow_write,
                    "allowWrite": policy.allow_write,
                    "allowDelete": false,
                    "allowedWriteFolders": policy.allowed_write_folders,
                    "hiddenNotesExcluded": true,
                    "totalNotes": notes.len(),
                    "totalFolders": folder_list.len(),
                    "folders": folder_list,
                    "topTags": top_tags,
                    "recentlyModified": recent,
                });
                (tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()), None)
            }
            Err(e) => (tool_err(e), None),
        },
        "create_note" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'path'."), None);
            };
            let overwrite = args
                .get("overwrite")
                .and_then(Value::as_bool)
                .unwrap_or(false);

            let (target, posix) = match resolve_safe_write_note_path(&root, rel_path, policy, true) {
                Ok(v) => v,
                Err(e) => return (tool_err(e), None),
            };

            if target.exists() && !overwrite {
                return (
                    tool_err(format!(
                        "Note already exists: '{}'. Use 'append_to_note', 'update_note', or pass overwrite=true.",
                        posix
                    )),
                    None,
                );
            }

            if let Some(parent) = target.parent() {
                if let Err(e) = fs::create_dir_all(parent) {
                    return (tool_err(format!("Failed to create parent folder: {}", e)), None);
                }
            }

            let content = args
                .get("content")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| {
                    let stem = target
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("Untitled");
                    format!("# {}\n\n", stem)
                });

            if let Err(e) = fs::write(&target, &content) {
                return (tool_err(format!("Failed to write note '{}': {}", posix, e)), None);
            }

            let payload = json!({
                "status": if overwrite { "written" } else { "created" },
                "path": posix,
                "bytes": content.len(),
            });
            (
                tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()),
                Some(McpVaultChangedEvent {
                    action: "create_note".to_string(),
                    path: posix,
                }),
            )
        }
        "append_to_note" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'path'."), None);
            };
            let Some(addition) = args.get("content").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'content'."), None);
            };
            let create_if_missing = args
                .get("createIfMissing")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let separator = args
                .get("separator")
                .and_then(Value::as_str)
                .unwrap_or("\n\n");

            let (target, posix) = match resolve_safe_write_note_path(&root, rel_path, policy, true) {
                Ok(v) => v,
                Err(e) => return (tool_err(e), None),
            };

            let existed = target.exists();
            if !existed && !create_if_missing {
                return (
                    tool_err(format!(
                        "Note not found: '{}'. Pass createIfMissing=true or call 'create_note' first.",
                        posix
                    )),
                    None,
                );
            }

            if let Some(parent) = target.parent() {
                if let Err(e) = fs::create_dir_all(parent) {
                    return (tool_err(format!("Failed to create parent folder: {}", e)), None);
                }
            }

            let existing = if existed {
                match fs::read_to_string(&target) {
                    Ok(c) => c,
                    Err(e) => {
                        return (tool_err(format!("Failed to read '{}': {}", posix, e)), None);
                    }
                }
            } else {
                String::new()
            };

            let updated = if existing.trim().is_empty() {
                addition.to_string()
            } else {
                let base = existing.trim_end_matches(['\r', '\n']);
                format!("{}{}{}", base, separator, addition)
            };

            if let Err(e) = fs::write(&target, &updated) {
                return (tool_err(format!("Failed to append to '{}': {}", posix, e)), None);
            }

            let payload = json!({
                "status": if existed { "appended" } else { "created_and_appended" },
                "path": posix,
                "bytes": updated.len(),
            });
            (
                tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()),
                Some(McpVaultChangedEvent {
                    action: "append_to_note".to_string(),
                    path: posix,
                }),
            )
        }
        "update_note" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'path'."), None);
            };

            let (target, posix) = match resolve_safe_write_note_path(&root, rel_path, policy, true) {
                Ok(v) => v,
                Err(e) => return (tool_err(e), None),
            };

            if !target.exists() {
                return (
                    tool_err(format!(
                        "Note not found: '{}'. Use 'create_note' to create a new note.",
                        posix
                    )),
                    None,
                );
            }

            let full_content = args.get("content").and_then(Value::as_str);
            let find_str = args.get("find").and_then(Value::as_str);
            let replace_str = args.get("replace").and_then(Value::as_str);

            let (updated, replacements) = if let Some(new_content) = full_content {
                if find_str.is_some() || replace_str.is_some() {
                    return (
                        tool_err("Provide either 'content' OR 'find'+'replace', not both."),
                        None,
                    );
                }
                (new_content.to_string(), None)
            } else if let (Some(needle), Some(rep)) = (find_str, replace_str) {
                if needle.is_empty() {
                    return (tool_err("Parameter 'find' cannot be empty."), None);
                }
                let existing = match fs::read_to_string(&target) {
                    Ok(c) => c,
                    Err(e) => {
                        return (tool_err(format!("Failed to read '{}': {}", posix, e)), None);
                    }
                };
                let count = existing.matches(needle).count();
                if count == 0 {
                    return (
                        tool_err(format!("Target text not found in '{}'.", posix)),
                        None,
                    );
                }
                let replace_all = args
                    .get("replaceAll")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if count > 1 && !replace_all {
                    return (
                        tool_err(format!(
                            "Found {} occurrences in '{}'. Provide more surrounding context or set replaceAll=true.",
                            count, posix
                        )),
                        None,
                    );
                }
                let next = if replace_all {
                    existing.replace(needle, rep)
                } else {
                    existing.replacen(needle, rep, 1)
                };
                (next, Some(if replace_all { count } else { 1 }))
            } else {
                return (
                    tool_err("Provide either 'content' (full update) or both 'find' and 'replace' (targeted edit)."),
                    None,
                );
            };

            if let Err(e) = fs::write(&target, &updated) {
                return (tool_err(format!("Failed to update '{}': {}", posix, e)), None);
            }

            let payload = json!({
                "status": "updated",
                "path": posix,
                "bytes": updated.len(),
                "replacements": replacements,
            });
            (
                tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()),
                Some(McpVaultChangedEvent {
                    action: "update_note".to_string(),
                    path: posix,
                }),
            )
        }
        "create_folder" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return (tool_err("Missing required parameter: 'path'."), None);
            };
            let (target, posix) = match resolve_safe_write_folder_path(&root, rel_path, policy) {
                Ok(v) => v,
                Err(e) => return (tool_err(e), None),
            };
            if let Err(e) = fs::create_dir_all(&target) {
                return (
                    tool_err(format!("Failed to create folder '{}': {}", posix, e)),
                    None,
                );
            }
            let payload = json!({
                "status": "created",
                "path": posix,
            });
            (
                tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default()),
                Some(McpVaultChangedEvent {
                    action: "create_folder".to_string(),
                    path: posix,
                }),
            )
        }
        other => (tool_err(format!("Unknown tool: {}", other)), None),
    }
}

pub struct McpDispatchOutcome {
    pub response: Option<Value>,
    pub method: Option<String>,
    pub is_initialize: bool,
    pub mutated: Option<McpVaultChangedEvent>,
}

pub fn handle_mcp_payload(
    payload: Value,
    vault_path: Option<&str>,
    locked: bool,
    policy: &McpWritePolicy,
) -> McpDispatchOutcome {
    match payload {
        Value::Array(items) => {
            if items.is_empty() {
                return McpDispatchOutcome {
                    response: Some(rpc_error(Value::Null, -32600, "Invalid Request: empty batch")),
                    method: None,
                    is_initialize: false,
                    mutated: None,
                };
            }
            let mut responses = Vec::new();
            let mut last_method = None;
            let mut saw_init = false;
            let mut last_mutated = None;
            for item in items {
                let single = handle_single_request(item, vault_path, locked, policy);
                if single.method.is_some() {
                    last_method = single.method;
                }
                if single.is_initialize {
                    saw_init = true;
                }
                if single.mutated.is_some() {
                    last_mutated = single.mutated;
                }
                if let Some(resp) = single.response {
                    responses.push(resp);
                }
            }
            let response = if responses.is_empty() {
                None
            } else {
                Some(Value::Array(responses))
            };
            McpDispatchOutcome {
                response,
                method: last_method,
                is_initialize: saw_init,
                mutated: last_mutated,
            }
        }
        other => handle_single_request(other, vault_path, locked, policy),
    }
}

fn handle_single_request(
    req: Value,
    vault_path: Option<&str>,
    locked: bool,
    policy: &McpWritePolicy,
) -> McpDispatchOutcome {
    let Some(obj) = req.as_object() else {
        return McpDispatchOutcome {
            response: Some(rpc_error(Value::Null, -32600, "Invalid Request")),
            method: None,
            is_initialize: false,
            mutated: None,
        };
    };

    let id = obj.get("id").cloned();
    let jsonrpc = obj.get("jsonrpc").and_then(Value::as_str);
    let method = obj.get("method").and_then(Value::as_str).map(str::to_string);

    if jsonrpc != Some("2.0") || method.is_none() {
        return McpDispatchOutcome {
            response: Some(rpc_error(
                id.unwrap_or(Value::Null),
                -32600,
                "Invalid JSON-RPC 2.0 request",
            )),
            method,
            is_initialize: false,
            mutated: None,
        };
    }

    let method_str = method.unwrap();
    let params = obj.get("params").cloned().unwrap_or(Value::Null);

    // JSON-RPC notifications have no `id` and must not produce a response.
    if id.is_none() || method_str.starts_with("notifications/") {
        return McpDispatchOutcome {
            response: None,
            method: Some(method_str),
            is_initialize: false,
            mutated: None,
        };
    }

    let id_val = id.unwrap();

    match method_str.as_str() {
        "initialize" => {
            let requested_version = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(DEFAULT_PROTOCOL_VERSION);
            let negotiated = if SUPPORTED_PROTOCOL_VERSIONS.contains(&requested_version) {
                requested_version
            } else {
                DEFAULT_PROTOCOL_VERSION
            };

            let instructions = if policy.allow_write {
                let primary_folder = policy
                    .allowed_write_folders
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "AI-Memory".to_string());
                let scope = if policy.allowed_write_folders.is_empty() {
                    "any non-hidden folder in the vault".to_string()
                } else {
                    format!("folder(s): {}", policy.allowed_write_folders.join(", "))
                };
                format!(
                    "MarkVault MCP server (read & write, no delete) acting as persistent Markdown memory. \
At the start of a project task, proactively check prior context with list_notes(folder=\"{}\") or search_notes. \
When key architecture decisions, non-obvious bug fixes, repo conventions, or user preferences emerge—or when asked to remember something—persist concise notes using append_to_note (with createIfMissing=true) or create_note inside \"{}/\", and use update_note (find/replace) to revise outdated facts. \
Write scope: {}. Deletion and access to hidden encrypted notes (.vault-secrets) are never permitted; never store secrets or tokens in notes.",
                    primary_folder, primary_folder, scope
                )
            } else {
                "MarkVault read-only MCP server. Proactively use list_notes, search_notes, read_note, read_notes, list_tags, find_backlinks, get_vault_info, or resources (markvault://note/{path}) to retrieve relevant user notes and project context. Hidden encrypted notes (.vault-secrets) are never exposed.".to_string()
            };

            let result = json!({
                "protocolVersion": negotiated,
                "capabilities": {
                    "tools": { "listChanged": false },
                    "resources": { "subscribe": false, "listChanged": false },
                    "prompts": { "listChanged": false }
                },
                "serverInfo": {
                    "name": SERVER_NAME,
                    "version": SERVER_VERSION
                },
                "instructions": instructions
            });

            McpDispatchOutcome {
                response: Some(rpc_result(id_val, result)),
                method: Some(method_str),
                is_initialize: true,
                mutated: None,
            }
        }
        "ping" => McpDispatchOutcome {
            response: Some(rpc_result(id_val, json!({}))),
            method: Some(method_str),
            is_initialize: false,
            mutated: None,
        },
        "tools/list" => McpDispatchOutcome {
            response: Some(rpc_result(id_val, json!({ "tools": tools_definitions(policy) }))),
            method: Some(method_str),
            is_initialize: false,
            mutated: None,
        },
        "tools/call" => {
            let Some(tool_name) = params.get("name").and_then(Value::as_str) else {
                return McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32602, "Missing tool 'name' in params")),
                    method: Some(method_str),
                    is_initialize: false,
                    mutated: None,
                };
            };
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let (tool_result, mutated) = execute_tool(tool_name, &args, vault_path, locked, policy);
            McpDispatchOutcome {
                response: Some(rpc_result(id_val, tool_result)),
                method: Some(format!("tools/call:{}", tool_name)),
                is_initialize: false,
                mutated,
            }
        }
        "resources/list" => match get_active_vault_root(vault_path, locked) {
            Ok(root) => match collect_vault_notes(&root) {
                Ok(notes) => {
                    let resources: Vec<Value> = notes
                        .into_iter()
                        .take(500)
                        .map(|n| {
                            let mime = if n.name.to_ascii_lowercase().ends_with(".txt") {
                                "text/plain"
                            } else {
                                "text/markdown"
                            };
                            json!({
                                "uri": note_uri(&n.path),
                                "name": n.name,
                                "description": format!("MarkVault note: {}", n.path),
                                "mimeType": mime,
                            })
                        })
                        .collect();
                    McpDispatchOutcome {
                        response: Some(rpc_result(id_val, json!({ "resources": resources }))),
                        method: Some(method_str),
                        is_initialize: false,
                        mutated: None,
                    }
                }
                Err(e) => McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32000, e)),
                    method: Some(method_str),
                    is_initialize: false,
                    mutated: None,
                },
            },
            Err(e) => McpDispatchOutcome {
                response: Some(rpc_error(id_val, -32000, e)),
                method: Some(method_str),
                is_initialize: false,
                mutated: None,
            },
        },
        "resources/templates/list" => {
            let templates = json!([
                {
                    "uriTemplate": "markvault://note/{path}",
                    "name": "MarkVault Note",
                    "description": "Read a Markdown or text note in the active MarkVault vault by relative path.",
                    "mimeType": "text/markdown"
                }
            ]);
            McpDispatchOutcome {
                response: Some(rpc_result(id_val, json!({ "resourceTemplates": templates }))),
                method: Some(method_str),
                is_initialize: false,
                mutated: None,
            }
        }
        "resources/read" => {
            let Some(uri) = params.get("uri").and_then(Value::as_str) else {
                return McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32602, "Missing required param 'uri'")),
                    method: Some(method_str),
                    is_initialize: false,
                    mutated: None,
                };
            };
            let root = match get_active_vault_root(vault_path, locked) {
                Ok(r) => r,
                Err(e) => {
                    return McpDispatchOutcome {
                        response: Some(rpc_error(id_val, -32000, e)),
                        method: Some(method_str),
                        is_initialize: false,
                        mutated: None,
                    };
                }
            };
            let rel_path = match parse_note_uri(uri) {
                Ok(p) => p,
                Err(e) => {
                    return McpDispatchOutcome {
                        response: Some(rpc_error(id_val, -32602, e)),
                        method: Some(method_str),
                        is_initialize: false,
                        mutated: None,
                    };
                }
            };
            match read_safe_note(&root, &rel_path) {
                Ok((resolved, content)) => {
                    let mime = if resolved.to_ascii_lowercase().ends_with(".txt") {
                        "text/plain"
                    } else {
                        "text/markdown"
                    };
                    McpDispatchOutcome {
                        response: Some(rpc_result(
                            id_val,
                            json!({
                                "contents": [
                                    {
                                        "uri": note_uri(&resolved),
                                        "mimeType": mime,
                                        "text": content,
                                    }
                                ]
                            }),
                        )),
                        method: Some(method_str),
                        is_initialize: false,
                        mutated: None,
                    }
                }
                Err(e) => McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32002, e)),
                    method: Some(method_str),
                    is_initialize: false,
                    mutated: None,
                },
            }
        }
        "prompts/list" => McpDispatchOutcome {
            response: Some(rpc_result(id_val, json!({ "prompts": prompts_definitions() }))),
            method: Some(method_str),
            is_initialize: false,
            mutated: None,
        },
        "prompts/get" => {
            let Some(prompt_name) = params.get("name").and_then(Value::as_str) else {
                return McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32602, "Missing prompt 'name'")),
                    method: Some(method_str),
                    is_initialize: false,
                    mutated: None,
                };
            };
            let arguments = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let root = match get_active_vault_root(vault_path, locked) {
                Ok(r) => r,
                Err(e) => {
                    return McpDispatchOutcome {
                        response: Some(rpc_error(id_val, -32000, e)),
                        method: Some(method_str),
                        is_initialize: false,
                        mutated: None,
                    };
                }
            };

            match prompt_name {
                "summarize_note" => {
                    let Some(path) = arguments.get("path").and_then(Value::as_str) else {
                        return McpDispatchOutcome {
                            response: Some(rpc_error(id_val, -32602, "Missing required argument 'path'")),
                            method: Some(method_str),
                            is_initialize: false,
                            mutated: None,
                        };
                    };
                    match read_safe_note(&root, path) {
                        Ok((resolved, content)) => McpDispatchOutcome {
                            response: Some(rpc_result(
                                id_val,
                                json!({
                                    "description": format!("Summarize MarkVault note {}", resolved),
                                    "messages": [
                                        {
                                            "role": "user",
                                            "content": {
                                                "type": "text",
                                                "text": format!(
                                                    "Please summarize the following MarkVault note (`{}`) into key takeaways, action items, and open questions:\n\n{}",
                                                    resolved, content
                                                )
                                            }
                                        }
                                    ]
                                }),
                            )),
                            method: Some(method_str),
                            is_initialize: false,
                            mutated: None,
                        },
                        Err(e) => McpDispatchOutcome {
                            response: Some(rpc_error(id_val, -32002, e)),
                            method: Some(method_str),
                            is_initialize: false,
                            mutated: None,
                        },
                    }
                }
                "vault_briefing" => {
                    let topic = arguments
                        .get("topic")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let (info, _) = execute_tool("get_vault_info", &json!({}), vault_path, locked, policy);
                    let info_text = info
                        .get("content")
                        .and_then(Value::as_array)
                        .and_then(|a| a.first())
                        .and_then(|c| c.get("text"))
                        .and_then(Value::as_str)
                        .unwrap_or("{}");

                    let extra = if let Some(t) = topic {
                        let (found, _) = execute_tool(
                            "search_notes",
                            &json!({ "query": t, "limit": 25 }),
                            vault_path,
                            locked,
                            policy,
                        );
                        let found_text = found
                            .get("content")
                            .and_then(Value::as_array)
                            .and_then(|a| a.first())
                            .and_then(|c| c.get("text"))
                            .and_then(Value::as_str)
                            .unwrap_or("{}");
                        format!("\n\nSearch matches for topic '{}':\n{}", t, found_text)
                    } else {
                        String::new()
                    };

                    McpDispatchOutcome {
                        response: Some(rpc_result(
                            id_val,
                            json!({
                                "description": "MarkVault vault overview briefing",
                                "messages": [
                                    {
                                        "role": "user",
                                        "content": {
                                            "type": "text",
                                            "text": format!(
                                                "Here is an overview of my MarkVault knowledge base:\n{}{}\n\nUse this context to answer my questions and read specific notes with `read_note` when needed.",
                                                info_text, extra
                                            )
                                        }
                                    }
                                ]
                            }),
                        )),
                        method: Some(method_str),
                        is_initialize: false,
                        mutated: None,
                    }
                }
                _ => McpDispatchOutcome {
                    response: Some(rpc_error(
                        id_val,
                        -32602,
                        format!("Unknown prompt: {}", prompt_name),
                    )),
                    method: Some(method_str),
                    is_initialize: false,
                    mutated: None,
                },
            }
        }
        _ => McpDispatchOutcome {
            response: Some(rpc_error(
                id_val,
                -32601,
                format!("Method not found: {}", method_str),
            )),
            method: Some(method_str),
            is_initialize: false,
            mutated: None,
        },
    }
}

// ---------------------------------------------------------------------------
// Streamable HTTP Transport (localhost 127.0.0.1 only)
// ---------------------------------------------------------------------------

fn start_http_server(
    port: u16,
    context: Arc<Mutex<McpSharedContext>>,
) -> Result<RunningServer, String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = TcpListener::bind(addr).map_err(|e| {
        format!(
            "Failed to bind local MCP server on 127.0.0.1:{}: {}",
            port, e
        )
    })?;

    let shutdown = Arc::new(AtomicBool::new(false));
    let shutdown_clone = Arc::clone(&shutdown);

    let thread = thread::Builder::new()
        .name(format!("markvault-mcp-http-{}", port))
        .spawn(move || {
            for stream_res in listener.incoming() {
                if shutdown_clone.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream_res else {
                    continue;
                };
                let ctx = Arc::clone(&context);
                thread::spawn(move || {
                    handle_http_connection(stream, ctx);
                });
            }
        })
        .map_err(|e| format!("Failed to spawn MCP HTTP thread: {}", e))?;

    Ok(RunningServer {
        port,
        shutdown,
        thread: Some(thread),
    })
}

struct HttpRequest {
    method: String,
    path: String,
    headers: std::collections::HashMap<String, String>,
    body: Vec<u8>,
}

fn read_http_request(stream: &mut TcpStream) -> Result<HttpRequest, (&'static str, &'static str)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut reader = BufReader::new(stream);
    let mut header_bytes = Vec::new();
    let mut line = String::new();

    // Read request line
    let n = reader
        .read_line(&mut line)
        .map_err(|_| ("400 Bad Request", "Failed to read request line"))?;
    if n == 0 {
        return Err(("400 Bad Request", "Empty request"));
    }
    header_bytes.extend_from_slice(line.as_bytes());

    let mut parts = line.trim_end_matches(['\r', '\n']).split_whitespace();
    let method = parts
        .next()
        .ok_or(("400 Bad Request", "Missing HTTP method"))?
        .to_string();
    let raw_target = parts
        .next()
        .ok_or(("400 Bad Request", "Missing HTTP target"))?;
    let path = raw_target.split('?').next().unwrap_or(raw_target).to_string();

    let mut headers = std::collections::HashMap::new();
    loop {
        line.clear();
        let bytes_read = reader
            .read_line(&mut line)
            .map_err(|_| ("400 Bad Request", "Failed to read headers"))?;
        if bytes_read == 0 {
            break;
        }
        header_bytes.extend_from_slice(line.as_bytes());
        if header_bytes.len() > MAX_HTTP_HEADER_BYTES {
            return Err(("431 Request Header Fields Too Large", "Headers too large"));
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let is_chunked = headers
        .get("transfer-encoding")
        .map(|v| v.to_ascii_lowercase().contains("chunked"))
        .unwrap_or(false);

    let body = if is_chunked {
        read_chunked_body(&mut reader)?
    } else if let Some(len_str) = headers.get("content-length") {
        let len: usize = len_str
            .parse()
            .map_err(|_| ("400 Bad Request", "Invalid Content-Length"))?;
        if len > MAX_HTTP_BODY_BYTES {
            return Err(("413 Payload Too Large", "Request body exceeds 2 MiB limit"));
        }
        let mut buf = vec![0u8; len];
        reader
            .read_exact(&mut buf)
            .map_err(|_| ("400 Bad Request", "Incomplete request body"))?;
        buf
    } else {
        Vec::new()
    };

    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

fn read_chunked_body<R: BufRead>(reader: &mut R) -> Result<Vec<u8>, (&'static str, &'static str)> {
    let mut out = Vec::new();
    let mut size_line = String::new();
    loop {
        size_line.clear();
        let n = reader
            .read_line(&mut size_line)
            .map_err(|_| ("400 Bad Request", "Invalid chunked body"))?;
        if n == 0 {
            return Err(("400 Bad Request", "Unexpected EOF in chunked body"));
        }
        let hex = size_line
            .trim()
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        let chunk_size = usize::from_str_radix(hex, 16)
            .map_err(|_| ("400 Bad Request", "Invalid chunk size"))?;
        if chunk_size == 0 {
            // Drain optional trailing CRLF
            let _ = reader.read_line(&mut size_line);
            break;
        }
        if out.len().saturating_add(chunk_size) > MAX_HTTP_BODY_BYTES {
            return Err(("413 Payload Too Large", "Chunked body exceeds 2 MiB limit"));
        }
        let start = out.len();
        out.resize(start + chunk_size, 0);
        reader
            .read_exact(&mut out[start..])
            .map_err(|_| ("400 Bad Request", "Truncated chunk data"))?;
        // Consume trailing CRLF after chunk
        let mut crlf = [0u8; 2];
        let _ = reader.read_exact(&mut crlf);
    }
    Ok(out)
}

fn is_allowed_local_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return true;
    }
    let host_only = if h.starts_with('[') {
        h.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        h.split(':').next().unwrap_or("")
    };
    matches!(host_only, "127.0.0.1" | "localhost" | "::1")
}

fn is_allowed_origin(origin: &str) -> bool {
    let o = origin.trim().to_ascii_lowercase();
    if o.is_empty() || o == "null" {
        return true;
    }
    let rest = o
        .strip_prefix("http://")
        .or_else(|| o.strip_prefix("https://"))
        .or_else(|| o.strip_prefix("tauri://"));
    let Some(authority) = rest else {
        return false;
    };
    let host_port = authority.split('/').next().unwrap_or("");
    is_allowed_local_host(host_port)
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) {
    let mut head = format!(
        "HTTP/1.1 {}\r\nContent-Length: {}\r\nConnection: close\r\n",
        status,
        body.len()
    );
    for (k, v) in extra_headers {
        head.push_str(&format!("{}: {}\r\n", k, v));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Write);
}

fn handle_http_connection(mut stream: TcpStream, context: Arc<Mutex<McpSharedContext>>) {
    let req = match read_http_request(&mut stream) {
        Ok(r) => r,
        Err((status, msg)) => {
            let body = json!({ "error": msg }).to_string();
            write_http_response(
                &mut stream,
                status,
                &[("Content-Type", "application/json")],
                body.as_bytes(),
            );
            return;
        }
    };

    // DNS rebinding & cross-site origin protection.
    if let Some(host) = req.headers.get("host") {
        if !is_allowed_local_host(host) {
            let body = json!({ "error": "Forbidden Host header. Only localhost is permitted." }).to_string();
            write_http_response(
                &mut stream,
                "403 Forbidden",
                &[("Content-Type", "application/json")],
                body.as_bytes(),
            );
            return;
        }
    }

    let origin_header = req.headers.get("origin").cloned();
    if let Some(ref origin) = origin_header {
        if !is_allowed_origin(origin) {
            let body = json!({ "error": "Forbidden Origin header." }).to_string();
            write_http_response(
                &mut stream,
                "403 Forbidden",
                &[("Content-Type", "application/json")],
                body.as_bytes(),
            );
            return;
        }
    }

    let cors_origin = origin_header.as_deref().unwrap_or("http://localhost");

    if req.method == "OPTIONS" {
        write_http_response(
            &mut stream,
            "204 No Content",
            &[
                ("Access-Control-Allow-Origin", cors_origin),
                ("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS"),
                (
                    "Access-Control-Allow-Headers",
                    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version",
                ),
            ],
            b"",
        );
        return;
    }

    if req.method == "GET" && req.path == "/health" {
        let body = json!({
            "status": "ok",
            "server": SERVER_NAME,
            "version": SERVER_VERSION,
        })
        .to_string();
        write_http_response(
            &mut stream,
            "200 OK",
            &[("Content-Type", "application/json; charset=utf-8")],
            body.as_bytes(),
        );
        return;
    }

    if req.path != "/mcp" && req.path != "/mcp/" {
        let body = json!({
            "error": "Not Found. Use POST /mcp for MCP Streamable HTTP requests."
        })
        .to_string();
        write_http_response(
            &mut stream,
            "404 Not Found",
            &[("Content-Type", "application/json")],
            body.as_bytes(),
        );
        return;
    }

    // Snapshot auth, vault, and write policy context
    let (require_auth, expected_token, vault_path, locked, write_policy, app_handle) = {
        let ctx = context.lock().unwrap();
        (
            ctx.require_auth,
            ctx.auth_token.clone(),
            ctx.vault_path.clone(),
            ctx.locked,
            McpWritePolicy {
                allow_write: ctx.allow_write,
                allowed_write_folders: ctx.allowed_write_folders.clone(),
            },
            ctx.app_handle.clone(),
        )
    };

    if require_auth {
        let provided = req
            .headers
            .get("authorization")
            .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
            .unwrap_or("");
        if provided.is_empty() || !constant_time_eq(provided.as_bytes(), expected_token.as_bytes()) {
            let body = json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": {
                    "code": -32001,
                    "message": "Unauthorized: valid Bearer token required."
                }
            })
            .to_string();
            write_http_response(
                &mut stream,
                "401 Unauthorized",
                &[
                    ("Content-Type", "application/json; charset=utf-8"),
                    ("WWW-Authenticate", "Bearer realm=\"MarkVault MCP\""),
                ],
                body.as_bytes(),
            );
            return;
        }
    }

    match req.method.as_str() {
        "DELETE" => {
            if let Some(sid) = req.headers.get("mcp-session-id") {
                let mut ctx = context.lock().unwrap();
                ctx.session_ids.remove(sid);
            }
            write_http_response(
                &mut stream,
                "200 OK",
                &[("Access-Control-Allow-Origin", cors_origin)],
                b"",
            );
        }
        "GET" => {
            write_http_response(
                &mut stream,
                "405 Method Not Allowed",
                &[
                    ("Allow", "POST, DELETE, OPTIONS"),
                    ("Access-Control-Allow-Origin", cors_origin),
                ],
                b"",
            );
        }
        "POST" => {
            let parsed: Result<Value, _> = serde_json::from_slice(&req.body);
            let payload = match parsed {
                Ok(v) => v,
                Err(e) => {
                    let body = rpc_error(Value::Null, -32700, format!("Parse error: {}", e))
                        .to_string();
                    write_http_response(
                        &mut stream,
                        "400 Bad Request",
                        &[
                            ("Content-Type", "application/json; charset=utf-8"),
                            ("Access-Control-Allow-Origin", cors_origin),
                        ],
                        body.as_bytes(),
                    );
                    return;
                }
            };

            let outcome =
                handle_mcp_payload(payload, vault_path.as_deref(), locked, &write_policy);

            if let (Some(ref evt), Some(ref app)) = (outcome.mutated, app_handle) {
                let _ = app.emit("mcp-vault-changed", evt);
            }

            let new_session_id = if outcome.is_initialize {
                let sid = generate_secure_token();
                let mut ctx = context.lock().unwrap();
                ctx.session_ids.insert(sid.clone());
                Some(sid)
            } else {
                None
            };

            {
                let mut ctx = context.lock().unwrap();
                ctx.request_count = ctx.request_count.saturating_add(1);
                ctx.last_request_at = Some(Utc::now().to_rfc3339());
                if outcome.method.is_some() {
                    ctx.last_method = outcome.method;
                }
            }

            match outcome.response {
                None => {
                    write_http_response(
                        &mut stream,
                        "202 Accepted",
                        &[("Access-Control-Allow-Origin", cors_origin)],
                        b"",
                    );
                }
                Some(resp) => {
                    let body = resp.to_string();
                    let mut headers: Vec<(&str, &str)> = vec![
                        ("Content-Type", "application/json; charset=utf-8"),
                        ("Access-Control-Allow-Origin", cors_origin),
                    ];
                    if let Some(ref sid) = new_session_id {
                        headers.push(("Mcp-Session-Id", sid.as_str()));
                    }
                    write_http_response(&mut stream, "200 OK", &headers, body.as_bytes());
                }
            }
        }
        _ => {
            write_http_response(
                &mut stream,
                "405 Method Not Allowed",
                &[("Allow", "POST, DELETE, OPTIONS")],
                b"",
            );
        }
    }
}

// ---------------------------------------------------------------------------
// 1-Click AI Agent Auto-Configuration (Antigravity, Claude Code, Cursor, Claude Desktop)
// ---------------------------------------------------------------------------

const RULE_START_MARKER: &str = "<!-- markvault-mcp-memory:start -->";
const RULE_END_MARKER: &str = "<!-- markvault-mcp-memory:end -->";
const AGENT_IDS: &[&str] = &["antigravity", "claude-code", "cursor", "claude-desktop"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAgentTargetStatus {
    pub id: String,
    pub name: String,
    pub mcp_config_path: String,
    pub rule_path: Option<String>,
    pub detected: bool,
    pub configured: bool,
    pub rule_configured: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAgentActionResult {
    pub target: String,
    pub message: String,
    pub updated_files: Vec<String>,
    pub targets: Vec<McpAgentTargetStatus>,
}

struct AgentSpec {
    id: &'static str,
    name: &'static str,
    detect_dir: PathBuf,
    mcp_config_path: PathBuf,
    rule_path: Option<PathBuf>,
    dedicated_mdc: bool,
}

fn resolve_home_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(p) = std::env::var_os("USERPROFILE") {
            return Ok(PathBuf::from(p));
        }
    }
    if let Some(p) = std::env::var_os("HOME") {
        return Ok(PathBuf::from(p));
    }
    Err("Could not determine user home directory.".to_string())
}

fn claude_desktop_dir(home: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        home.join("Library")
            .join("Application Support")
            .join("Claude")
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            return PathBuf::from(appdata).join("Claude");
        }
        home.join("AppData").join("Roaming").join("Claude")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            return PathBuf::from(xdg).join("Claude");
        }
        home.join(".config").join("Claude")
    }
}

fn build_agent_spec(home: &Path, id: &str) -> Result<AgentSpec, String> {
    match id {
        "antigravity" => Ok(AgentSpec {
            id: "antigravity",
            name: "Antigravity",
            detect_dir: home.join(".gemini"),
            mcp_config_path: home.join(".gemini").join("config").join("mcp_config.json"),
            rule_path: Some(home.join(".gemini").join("config").join("GEMINI.md")),
            dedicated_mdc: false,
        }),
        "claude-code" => Ok(AgentSpec {
            id: "claude-code",
            name: "Claude Code",
            detect_dir: home.join(".claude"),
            mcp_config_path: home.join(".claude.json"),
            rule_path: Some(home.join(".claude").join("CLAUDE.md")),
            dedicated_mdc: false,
        }),
        "cursor" => Ok(AgentSpec {
            id: "cursor",
            name: "Cursor",
            detect_dir: home.join(".cursor"),
            mcp_config_path: home.join(".cursor").join("mcp.json"),
            rule_path: Some(
                home.join(".cursor")
                    .join("rules")
                    .join("markvault-memory.mdc"),
            ),
            dedicated_mdc: true,
        }),
        "claude-desktop" => {
            let dir = claude_desktop_dir(home);
            Ok(AgentSpec {
                id: "claude-desktop",
                name: "Claude Desktop",
                mcp_config_path: dir.join("claude_desktop_config.json"),
                detect_dir: dir,
                rule_path: None,
                dedicated_mdc: false,
            })
        }
        other => Err(format!(
            "Unsupported agent target '{}'. Supported: antigravity, claude-code, cursor, claude-desktop.",
            other
        )),
    }
}

fn build_memory_rule_markdown(policy: &McpWritePolicy) -> String {
    let folder = policy
        .allowed_write_folders
        .first()
        .cloned()
        .unwrap_or_else(|| "AI-Memory".to_string());

    if !policy.allow_write {
        return "# Persistent Knowledge Base (MarkVault MCP)\n\n\
Use the `markvault` MCP server as a read-only reference for personal and project notes.\n\n\
- At the start of tasks involving existing projects or user preferences, call `list_notes` or `search_notes` to recover relevant context.\n\
- Use `read_note` or `read_notes` to inspect matching Markdown files.\n\
- Hidden encrypted notes are never exposed."
            .to_string();
    }

    format!(
        "# Persistent Agent Memory (MarkVault MCP)\n\n\
Use the `markvault` MCP server as persistent Markdown memory across sessions, storing notes under `{folder}/`.\n\n\
## Reading memory\n\
- At the start of a project task, check `list_notes(folder: \"{folder}\")` or call `search_notes` with the project name/topic to recover prior decisions, conventions, and resolved issues.\n\n\
## Writing memory\n\
- When a key architectural decision is made, a non-obvious bug is solved, a repo convention is discovered, or the user asks you to remember something:\n\
  - Append concise dated entries with `append_to_note(path: \"{folder}/<project>.md\", content: \"...\", createIfMissing: true)`.\n\
  - Use `update_note` (`find`/`replace`) to update outdated facts instead of duplicating them.\n\
  - Never store passwords, API keys, or secrets in memory notes.",
        folder = folder
    )
}

fn build_agent_mcp_server_entry(
    executable: &str,
    vault_path: Option<&str>,
    policy: &McpWritePolicy,
) -> Value {
    let mut args = vec!["--mcp".to_string()];
    if let Some(vp) = vault_path.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--vault".to_string());
        args.push(vp.to_string());
    }
    if policy.allow_write {
        args.push("--allow-write".to_string());
        if !policy.allowed_write_folders.is_empty() {
            args.push("--write-folders".to_string());
            args.push(policy.allowed_write_folders.join(","));
        }
    }
    json!({
        "command": executable,
        "args": args,
    })
}

fn json_has_markvault_mcp(path: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    val.get("mcpServers")
        .and_then(Value::as_object)
        .map(|m| m.contains_key("markvault"))
        .unwrap_or(false)
}

fn rule_has_markvault_block(path: &Path, dedicated_mdc: bool) -> bool {
    if dedicated_mdc {
        return path.exists();
    }
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    raw.contains(RULE_START_MARKER) && raw.contains(RULE_END_MARKER)
}

fn backup_once_if_exists(path: &Path) {
    if !path.exists() {
        return;
    }
    let mut bak_os = path.as_os_str().to_os_string();
    bak_os.push(".markvault.bak");
    let bak_path = PathBuf::from(bak_os);
    if !bak_path.exists() {
        let _ = fs::copy(path, &bak_path);
    }
}

fn upsert_json_mcp_server(path: &Path, server_entry: Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create directory {}: {}", parent.display(), e))?;
    }

    let mut root = if path.exists() {
        let raw = fs::read_to_string(path)
            .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
        if raw.trim().is_empty() {
            json!({})
        } else {
            let parsed: Value = serde_json::from_str(&raw).map_err(|e| {
                format!(
                    "Existing config {} is not valid JSON (refusing to overwrite): {}",
                    path.display(),
                    e
                )
            })?;
            if !parsed.is_object() {
                return Err(format!(
                    "Existing config {} must contain a JSON object.",
                    path.display()
                ));
            }
            parsed
        }
    } else {
        json!({})
    };

    backup_once_if_exists(path);

    let root_obj = root
        .as_object_mut()
        .ok_or_else(|| "Root config is not a JSON object.".to_string())?;
    let servers = root_obj
        .entry("mcpServers".to_string())
        .or_insert_with(|| json!({}));
    let servers_obj = servers.as_object_mut().ok_or_else(|| {
        format!(
            "Field 'mcpServers' in {} is not a JSON object.",
            path.display()
        )
    })?;
    servers_obj.insert("markvault".to_string(), server_entry);

    let pretty = serde_json::to_string_pretty(&root)
        .map_err(|e| format!("Failed to serialize MCP config: {}", e))?;
    fs::write(path, format!("{}\n", pretty))
        .map_err(|e| format!("Failed to write {}: {}", path.display(), e))
}

fn remove_json_mcp_server(path: &Path) -> Result<bool, String> {
    if !path.exists() {
        return Ok(false);
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
    if raw.trim().is_empty() {
        return Ok(false);
    }
    let mut root: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Existing config {} is not valid JSON: {}", path.display(), e))?;
    let removed = root
        .as_object_mut()
        .and_then(|o| o.get_mut("mcpServers"))
        .and_then(Value::as_object_mut)
        .and_then(|m| m.remove("markvault"))
        .is_some();
    if removed {
        let pretty = serde_json::to_string_pretty(&root)
            .map_err(|e| format!("Failed to serialize MCP config: {}", e))?;
        fs::write(path, format!("{}\n", pretty))
            .map_err(|e| format!("Failed to write {}: {}", path.display(), e))?;
    }
    Ok(removed)
}

fn upsert_memory_rule_file(
    path: &Path,
    rule_body: &str,
    dedicated_mdc: bool,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create directory {}: {}", parent.display(), e))?;
    }

    if dedicated_mdc {
        let content = format!(
            "---\ndescription: MarkVault persistent Markdown memory via MCP\nalwaysApply: true\n---\n\n{}\n",
            rule_body.trim()
        );
        return fs::write(path, content)
            .map_err(|e| format!("Failed to write {}: {}", path.display(), e));
    }

    let wrapped = format!(
        "{}\n{}\n{}",
        RULE_START_MARKER,
        rule_body.trim(),
        RULE_END_MARKER
    );

    let next_content = if path.exists() {
        backup_once_if_exists(path);
        let existing = fs::read_to_string(path)
            .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
        if let (Some(start), Some(end_rel)) = (
            existing.find(RULE_START_MARKER),
            existing.find(RULE_END_MARKER),
        ) {
            if start < end_rel {
                let end = end_rel + RULE_END_MARKER.len();
                let mut replaced = String::with_capacity(existing.len() + wrapped.len());
                replaced.push_str(&existing[..start]);
                replaced.push_str(&wrapped);
                replaced.push_str(&existing[end..]);
                replaced
            } else {
                format!("{}\n\n{}\n", existing.trim_end(), wrapped)
            }
        } else if existing.trim().is_empty() {
            format!("{}\n", wrapped)
        } else {
            format!("{}\n\n{}\n", existing.trim_end(), wrapped)
        }
    } else {
        format!("{}\n", wrapped)
    };

    fs::write(path, next_content)
        .map_err(|e| format!("Failed to write {}: {}", path.display(), e))
}

fn remove_memory_rule_file(path: &Path, dedicated_mdc: bool) -> Result<bool, String> {
    if !path.exists() {
        return Ok(false);
    }
    if dedicated_mdc {
        fs::remove_file(path)
            .map_err(|e| format!("Failed to remove {}: {}", path.display(), e))?;
        return Ok(true);
    }
    let existing = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
    let (Some(start), Some(end_rel)) = (
        existing.find(RULE_START_MARKER),
        existing.find(RULE_END_MARKER),
    ) else {
        return Ok(false);
    };
    if start >= end_rel {
        return Ok(false);
    }
    let end = end_rel + RULE_END_MARKER.len();
    let before = existing[..start].trim_end();
    let after = existing[end..].trim_start();
    let next = match (before.is_empty(), after.is_empty()) {
        (true, true) => String::new(),
        (true, false) => format!("{}\n", after),
        (false, true) => format!("{}\n", before),
        (false, false) => format!("{}\n\n{}\n", before, after),
    };
    fs::write(path, next).map_err(|e| format!("Failed to write {}: {}", path.display(), e))?;
    Ok(true)
}

fn inspect_agent_targets(home: &Path) -> Vec<McpAgentTargetStatus> {
    let mut list = Vec::new();
    for &id in AGENT_IDS {
        let Ok(spec) = build_agent_spec(home, id) else {
            continue;
        };
        let detected = spec.detect_dir.exists() || spec.mcp_config_path.exists();
        let configured = json_has_markvault_mcp(&spec.mcp_config_path);
        let rule_configured = spec
            .rule_path
            .as_ref()
            .map(|p| rule_has_markvault_block(p, spec.dedicated_mdc))
            .unwrap_or(false);
        list.push(McpAgentTargetStatus {
            id: spec.id.to_string(),
            name: spec.name.to_string(),
            mcp_config_path: spec.mcp_config_path.to_string_lossy().to_string(),
            rule_path: spec
                .rule_path
                .map(|p| p.to_string_lossy().to_string()),
            detected,
            configured,
            rule_configured,
        });
    }
    list
}

fn configure_agent_at(
    home: &Path,
    target_id: &str,
    executable: &str,
    vault_path: Option<&str>,
    policy: &McpWritePolicy,
    include_rule: bool,
) -> Result<(String, Vec<String>), String> {
    let spec = build_agent_spec(home, target_id)?;
    let entry = build_agent_mcp_server_entry(executable, vault_path, policy);
    upsert_json_mcp_server(&spec.mcp_config_path, entry)?;

    let mut updated = vec![spec.mcp_config_path.to_string_lossy().to_string()];

    if include_rule {
        if let Some(ref rule_path) = spec.rule_path {
            let body = build_memory_rule_markdown(policy);
            upsert_memory_rule_file(rule_path, &body, spec.dedicated_mdc)?;
            updated.push(rule_path.to_string_lossy().to_string());
        }
    }

    let msg = if include_rule && spec.rule_path.is_some() {
        format!(
            "{} configured with MarkVault MCP + global memory rule. Restart {} to apply.",
            spec.name, spec.name
        )
    } else {
        format!(
            "{} configured with MarkVault MCP. Restart {} to apply.",
            spec.name, spec.name
        )
    };

    Ok((msg, updated))
}

fn remove_agent_at(home: &Path, target_id: &str) -> Result<(String, Vec<String>), String> {
    let spec = build_agent_spec(home, target_id)?;
    let mut updated = Vec::new();

    if remove_json_mcp_server(&spec.mcp_config_path)? {
        updated.push(spec.mcp_config_path.to_string_lossy().to_string());
    }
    if let Some(ref rule_path) = spec.rule_path {
        if remove_memory_rule_file(rule_path, spec.dedicated_mdc)? {
            updated.push(rule_path.to_string_lossy().to_string());
        }
    }

    let msg = if updated.is_empty() {
        format!("No MarkVault configuration found in {}.", spec.name)
    } else {
        format!(
            "Removed MarkVault MCP configuration from {}.",
            spec.name
        )
    };
    Ok((msg, updated))
}

#[tauri::command]
pub fn list_mcp_agent_targets() -> Result<Vec<McpAgentTargetStatus>, String> {
    let home = resolve_home_dir()?;
    Ok(inspect_agent_targets(&home))
}

#[tauri::command]
pub fn configure_mcp_agent(
    state: tauri::State<'_, McpServerState>,
    target: String,
    include_rule: Option<bool>,
) -> Result<McpAgentActionResult, String> {
    let home = resolve_home_dir()?;
    let (vault_path, policy) = {
        let cfg = state.config.lock().unwrap();
        let ctx = state.context.lock().unwrap();
        let vp = ctx
            .vault_path
            .clone()
            .or_else(|| cfg.active_vault_path.clone());
        let pol = McpWritePolicy {
            allow_write: cfg.allow_write,
            allowed_write_folders: cfg.allowed_write_folders.clone(),
        };
        (vp, pol)
    };

    let exe = current_executable_path();
    let (message, updated_files) = configure_agent_at(
        &home,
        target.trim(),
        &exe,
        vault_path.as_deref(),
        &policy,
        include_rule.unwrap_or(true),
    )?;

    Ok(McpAgentActionResult {
        target,
        message,
        updated_files,
        targets: inspect_agent_targets(&home),
    })
}

#[tauri::command]
pub fn remove_mcp_agent_config(target: String) -> Result<McpAgentActionResult, String> {
    let home = resolve_home_dir()?;
    let (message, updated_files) = remove_agent_at(&home, target.trim())?;
    Ok(McpAgentActionResult {
        target,
        message,
        updated_files,
        targets: inspect_agent_targets(&home),
    })
}

// ---------------------------------------------------------------------------
// Stdio Transport & CLI (`--mcp`, `--setup-mcp <target>`)
// ---------------------------------------------------------------------------

pub fn try_run_stdio_from_args() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    let is_mcp = args.iter().any(|a| a == "--mcp");
    let setup_target = args.iter().enumerate().find_map(|(i, a)| {
        if a == "--setup-mcp" {
            args.get(i + 1).cloned().or_else(|| Some("all".to_string()))
        } else {
            a.strip_prefix("--setup-mcp=").map(str::to_string)
        }
    });

    if !is_mcp && setup_target.is_none() {
        return None;
    }

    let mut vault_arg: Option<String> = None;
    let mut allow_write = false;
    let mut write_folders_arg: Option<String> = None;

    let mut idx = 1;
    while idx < args.len() {
        let arg = &args[idx];
        if arg == "--vault" {
            if let Some(val) = args.get(idx + 1) {
                vault_arg = Some(val.clone());
                idx += 2;
                continue;
            }
        } else if let Some(val) = arg.strip_prefix("--vault=") {
            vault_arg = Some(val.to_string());
        } else if arg == "--allow-write" {
            allow_write = true;
        } else if arg == "--write-folders" {
            if let Some(val) = args.get(idx + 1) {
                write_folders_arg = Some(val.clone());
                idx += 2;
                continue;
            }
        } else if let Some(val) = arg.strip_prefix("--write-folders=") {
            write_folders_arg = Some(val.to_string());
        }
        idx += 1;
    }

    if !allow_write {
        if let Ok(env_val) = std::env::var("MARKVAULT_MCP_ALLOW_WRITE") {
            allow_write = matches!(
                env_val.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes"
            );
        }
    }

    let folders_csv = write_folders_arg
        .or_else(|| std::env::var("MARKVAULT_MCP_WRITE_FOLDERS").ok())
        .unwrap_or_default();
    let raw_folders: Vec<String> = folders_csv
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let allowed_write_folders = match normalize_write_folders(&raw_folders) {
        Ok(f) => f,
        Err(err) => {
            let _ = writeln!(io::stderr(), "markvault mcp config error: {}", err);
            return Some(1);
        }
    };

    let saved_cfg = default_os_config_file_path().and_then(|p| load_config(&p).ok());
    let vault_path = vault_arg
        .or_else(|| std::env::var("MARKVAULT_VAULT_PATH").ok())
        .or_else(|| saved_cfg.as_ref().and_then(|cfg| cfg.active_vault_path.clone()));

    if let Some(target_raw) = setup_target {
        let home = match resolve_home_dir() {
            Ok(h) => h,
            Err(e) => {
                let _ = writeln!(io::stderr(), "markvault setup error: {}", e);
                return Some(1);
            }
        };
        let policy = McpWritePolicy {
            allow_write: allow_write || saved_cfg.as_ref().map(|c| c.allow_write).unwrap_or(false),
            allowed_write_folders: if allowed_write_folders.is_empty() {
                saved_cfg
                    .as_ref()
                    .map(|c| c.allowed_write_folders.clone())
                    .unwrap_or_default()
            } else {
                allowed_write_folders
            },
        };
        let exe = current_executable_path();
        let target_ids: Vec<String> = if target_raw.eq_ignore_ascii_case("all") {
            inspect_agent_targets(&home)
                .into_iter()
                .filter(|t| t.detected)
                .map(|t| t.id)
                .collect()
        } else {
            vec![target_raw]
        };

        if target_ids.is_empty() {
            let _ = writeln!(
                io::stderr(),
                "No AI agents detected automatically. Pass a specific target: antigravity, claude-code, cursor, or claude-desktop."
            );
            return Some(1);
        }

        for id in target_ids {
            match configure_agent_at(&home, &id, &exe, vault_path.as_deref(), &policy, true) {
                Ok((msg, files)) => {
                    let _ = writeln!(io::stdout(), "✓ {}", msg);
                    for f in files {
                        let _ = writeln!(io::stdout(), "  - {}", f);
                    }
                }
                Err(err) => {
                    let _ = writeln!(io::stderr(), "✗ Failed to configure {}: {}", id, err);
                    return Some(1);
                }
            }
        }
        return Some(0);
    }

    let policy = McpWritePolicy {
        allow_write,
        allowed_write_folders,
    };

    if let Err(err) = run_stdio_server(vault_path, policy) {
        let _ = writeln!(io::stderr(), "markvault mcp error: {}", err);
        return Some(1);
    }
    Some(0)
}

pub fn run_stdio_server(vault_path: Option<String>, policy: McpWritePolicy) -> Result<(), String> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let reader = BufReader::new(stdin.lock());
    let mut writer = stdout.lock();
    run_stdio_loop(reader, &mut writer, vault_path.as_deref(), &policy)
}

fn run_stdio_loop<R: BufRead, W: Write>(
    reader: R,
    writer: &mut W,
    vault_path: Option<&str>,
    policy: &McpWritePolicy,
) -> Result<(), String> {
    for line_res in reader.lines() {
        let line = line_res.map_err(|e| format!("stdin read error: {}", e))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(payload) => handle_mcp_payload(payload, vault_path, false, policy).response,
            Err(e) => Some(rpc_error(Value::Null, -32700, format!("Parse error: {}", e))),
        };
        if let Some(resp) = response {
            let encoded = serde_json::to_string(&resp)
                .map_err(|e| format!("Failed to serialize MCP response: {}", e))?;
            writer
                .write_all(encoded.as_bytes())
                .and_then(|_| writer.write_all(b"\n"))
                .and_then(|_| writer.flush())
                .map_err(|e| format!("stdout write error: {}", e))?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Unit & Integration Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_vault(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("markvault-mcp-{}-{}", label, nanos));
        fs::create_dir_all(dir.join("Projects")).unwrap();
        fs::create_dir_all(dir.join(".vault-secrets")).unwrap();
        fs::create_dir_all(dir.join(".git")).unwrap();

        fs::write(
            dir.join("Welcome.md"),
            "# Welcome\n\nThis is my #personal knowledge base.\nSee [[Projects/Roadmap]].\n",
        )
        .unwrap();
        fs::write(
            dir.join("Projects/Roadmap.md"),
            "# Roadmap\n\nLinked from [[Welcome]].\nBuild #mcp support in #rust.\n",
        )
        .unwrap();
        fs::write(
            dir.join("Nota com Espaço.md"),
            "# Reunião\n\nConteúdo em português.\n",
        )
        .unwrap();
        // Hidden & encrypted files must never be exposed
        fs::write(dir.join(".vault-secrets/vault.mvsec"), "SUPER_SECRET_BYTES").unwrap();
        fs::write(dir.join(".vault-secrets/leak.md"), "NEVER_EXPOSE").unwrap();
        fs::write(dir.join(".env"), "API_KEY=12345").unwrap();
        fs::write(dir.join(".git/config"), "[core]\n").unwrap();

        dir
    }

    #[test]
    fn mcp_initialize_tools_and_resources_work() {
        let vault = make_temp_vault("protocol");
        let vault_str = vault.to_string_lossy().to_string();
        let ro_policy = McpWritePolicy::default();

        // 1. initialize
        let init = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        );
        assert!(init.is_initialize);
        let init_resp = init.response.unwrap();
        assert_eq!(init_resp["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init_resp["result"]["serverInfo"]["name"], "markvault");

        // 2. notification produces no response
        let notif = handle_mcp_payload(
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            Some(&vault_str),
            false,
            &ro_policy,
        );
        assert!(notif.response.is_none());

        // 3. list_notes excludes hidden/encrypted files
        let list = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "list_notes", "arguments": {} }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        let list_text = list["result"]["content"][0]["text"].as_str().unwrap();
        let list_json: Value = serde_json::from_str(list_text).unwrap();
        assert_eq!(list_json["total"], 3);
        assert!(!list_text.contains(".vault-secrets"));
        assert!(!list_text.contains(".env"));

        // 4. read_note reads valid note & resolves extensionless / basename
        let read = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": { "name": "read_note", "arguments": { "path": "Roadmap" } }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        assert_eq!(read["result"]["isError"], false);
        let text = read["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("Projects/Roadmap.md"));
        assert!(text.contains("Build #mcp support"));

        // 5. search_notes finds matches & never leaks hidden files
        let search = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": { "name": "search_notes", "arguments": { "query": "NEVER_EXPOSE" } }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        let search_json: Value =
            serde_json::from_str(search["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(search_json["total"], 0);

        // 6. resources/list & resources/read handle spaces and UTF-8
        let res_list = handle_mcp_payload(
            json!({ "jsonrpc": "2.0", "id": 5, "method": "resources/list" }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        let resources = res_list["result"]["resources"].as_array().unwrap();
        let utf8_res = resources
            .iter()
            .find(|r| r["name"] == "Nota com Espaço.md")
            .expect("UTF-8 note should be listed");
        let uri = utf8_res["uri"].as_str().unwrap();

        let res_read = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "resources/read",
                "params": { "uri": uri }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        assert!(res_read["result"]["contents"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Conteúdo em português"));

        // 7. find_backlinks & list_tags
        let backlinks = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": { "name": "find_backlinks", "arguments": { "path": "Welcome.md" } }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        let bl_json: Value =
            serde_json::from_str(backlinks["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(bl_json["count"], 1);

        let tags = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": { "name": "list_tags", "arguments": { "tag": "#mcp" } }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        let tags_json: Value =
            serde_json::from_str(tags["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(tags_json["totalTags"], 1);

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn mcp_blocks_hidden_traversal_and_locked_state() {
        let vault = make_temp_vault("security");
        let vault_str = vault.to_string_lossy().to_string();
        let ro_policy = McpWritePolicy::default();

        for forbidden in [
            ".vault-secrets/vault.mvsec",
            ".vault-secrets/leak.md",
            ".env",
            "../outside.md",
            "/etc/passwd",
        ] {
            let resp = handle_mcp_payload(
                json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": { "name": "read_note", "arguments": { "path": forbidden } }
                }),
                Some(&vault_str),
                false,
                &ro_policy,
            )
            .response
            .unwrap();
            assert_eq!(
                resp["result"]["isError"], true,
                "Expected '{}' to be rejected",
                forbidden
            );
        }

        // Locked app rejects reads
        let locked_resp = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "read_note", "arguments": { "path": "Welcome.md" } }
            }),
            Some(&vault_str),
            true,
            &ro_policy,
        )
        .response
        .unwrap();
        assert_eq!(locked_resp["result"]["isError"], true);
        assert!(locked_resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("locked"));

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn mcp_write_tools_respect_opt_in_folder_scope_and_no_delete() {
        let vault = make_temp_vault("write");
        let vault_str = vault.to_string_lossy().to_string();
        let ro_policy = McpWritePolicy::default();

        // 1. Read-only mode hides write tools and rejects write calls
        let ro_tools = handle_mcp_payload(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        let ro_names: Vec<&str> = ro_tools["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert!(!ro_names.contains(&"create_note"));
        assert!(!ro_names.contains(&"append_to_note"));
        assert!(!ro_names.contains(&"update_note"));
        assert!(!ro_names.contains(&"delete_note"));

        let ro_create = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "create_note", "arguments": { "path": "AI-Memory/test.md", "content": "hi" } }
            }),
            Some(&vault_str),
            false,
            &ro_policy,
        )
        .response
        .unwrap();
        assert_eq!(ro_create["result"]["isError"], true);

        // 2. Opt-in write mode with folder scope
        let scoped_policy = McpWritePolicy {
            allow_write: true,
            allowed_write_folders: vec!["AI-Memory".to_string(), "Projects".to_string()],
        };

        let rw_tools = handle_mcp_payload(
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }),
            Some(&vault_str),
            false,
            &scoped_policy,
        )
        .response
        .unwrap();
        let rw_names: Vec<&str> = rw_tools["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert!(rw_names.contains(&"create_note"));
        assert!(rw_names.contains(&"append_to_note"));
        assert!(rw_names.contains(&"update_note"));
        assert!(rw_names.contains(&"create_folder"));
        // Deletion is NEVER exposed
        assert!(!rw_names.iter().any(|n| n.contains("delete") || n.contains("remove")));

        // 3. Writes outside allowed_write_folders are rejected
        for blocked in [
            "Welcome.md",
            "Random/outside.md",
            ".vault-secrets/new.md",
            ".git/hooks.md",
            "AI-Memory/../../escape.md",
            "AI-Memory/script.sh",
        ] {
            let res = handle_mcp_payload(
                json!({
                    "jsonrpc": "2.0",
                    "id": 4,
                    "method": "tools/call",
                    "params": { "name": "create_note", "arguments": { "path": blocked, "content": "x" } }
                }),
                Some(&vault_str),
                false,
                &scoped_policy,
            )
            .response
            .unwrap();
            assert_eq!(
                res["result"]["isError"], true,
                "Expected write to '{}' to be blocked",
                blocked
            );
        }

        // 4. create_folder & create_note inside AI-Memory succeed and emit mutation event
        let folder_out = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": { "name": "create_folder", "arguments": { "path": "AI-Memory/ProjectAlpha" } }
            }),
            Some(&vault_str),
            false,
            &scoped_policy,
        );
        assert_eq!(folder_out.response.unwrap()["result"]["isError"], false);
        assert_eq!(folder_out.mutated.unwrap().path, "AI-Memory/ProjectAlpha");

        let created = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "create_note",
                    "arguments": {
                        "path": "AI-Memory/ProjectAlpha/Memory",
                        "content": "# Project Alpha\n\n- Decision 1: Use Rust"
                    }
                }
            }),
            Some(&vault_str),
            false,
            &scoped_policy,
        );
        assert_eq!(created.response.unwrap()["result"]["isError"], false);
        assert_eq!(created.mutated.unwrap().path, "AI-Memory/ProjectAlpha/Memory.md");

        // Duplicate create without overwrite fails
        let dup = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": { "name": "create_note", "arguments": { "path": "AI-Memory/ProjectAlpha/Memory.md", "content": "overwrite?" } }
            }),
            Some(&vault_str),
            false,
            &scoped_policy,
        )
        .response
        .unwrap();
        assert_eq!(dup["result"]["isError"], true);

        // 5. append_to_note appends cleanly
        let appended = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {
                    "name": "append_to_note",
                    "arguments": {
                        "path": "AI-Memory/ProjectAlpha/Memory.md",
                        "content": "- Decision 2: Add MCP write support"
                    }
                }
            }),
            Some(&vault_str),
            false,
            &scoped_policy,
        )
        .response
        .unwrap();
        assert_eq!(appended["result"]["isError"], false);

        // 6. update_note supports targeted find/replace
        let patched = handle_mcp_payload(
            json!({
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {
                    "name": "update_note",
                    "arguments": {
                        "path": "AI-Memory/ProjectAlpha/Memory.md",
                        "find": "Decision 1: Use Rust",
                        "replace": "Decision 1: Use Rust + Tauri v2"
                    }
                }
            }),
            Some(&vault_str),
            false,
            &scoped_policy,
        )
        .response
        .unwrap();
        assert_eq!(patched["result"]["isError"], false);

        let final_content =
            fs::read_to_string(vault.join("AI-Memory/ProjectAlpha/Memory.md")).unwrap();
        assert!(final_content.contains("Decision 1: Use Rust + Tauri v2"));
        assert!(final_content.contains("Decision 2: Add MCP write support"));

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn stdio_loop_handles_newline_delimited_jsonrpc() {
        let vault = make_temp_vault("stdio");
        let vault_str = vault.to_string_lossy().to_string();

        let input = concat!(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\"}}\n",
            "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"get_vault_info\",\"arguments\":{}}}\n"
        );
        let mut output = Vec::new();
        run_stdio_loop(
            Cursor::new(input.as_bytes()),
            &mut output,
            Some(&vault_str),
            &McpWritePolicy::default(),
        )
        .unwrap();

        let out_str = String::from_utf8(output).unwrap();
        let lines: Vec<&str> = out_str.lines().collect();
        assert_eq!(lines.len(), 2); // initialize + get_vault_info (notification skipped)

        let second: Value = serde_json::from_str(lines[1]).unwrap();
        let info: Value =
            serde_json::from_str(second["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(info["totalNotes"], 3);
        assert_eq!(info["allowWrite"], false);
        assert_eq!(info["allowDelete"], false);

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn http_server_enforces_auth_and_serves_mcp_requests() {
        let vault = make_temp_vault("http");
        let vault_str = vault.to_string_lossy().to_string();

        // Find a free ephemeral port
        let probe = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);

        let token = "mv_test_secret_token_123456";
        let ctx = Arc::new(Mutex::new(McpSharedContext {
            vault_path: Some(vault_str),
            locked: false,
            require_auth: true,
            auth_token: token.to_string(),
            ..Default::default()
        }));

        let mut server = start_http_server(port, Arc::clone(&ctx)).unwrap();

        // 1. Unauthorized request returns 401
        let body = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/list"
        })
        .to_string();

        let unauth = send_raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                port,
                body.len(),
                body
            ),
        );
        assert!(unauth.starts_with("HTTP/1.1 401 Unauthorized"));

        // 2. Authorized request returns 200 with tools list
        let auth = send_raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                port,
                token,
                body.len(),
                body
            ),
        );
        assert!(auth.starts_with("HTTP/1.1 200 OK"));
        assert!(auth.contains("read_note"));
        assert!(auth.contains("search_notes"));

        // 3. Invalid Host header is blocked (DNS rebinding protection)
        let bad_host = send_raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: evil.example.com\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                token,
                body.len(),
                body
            ),
        );
        assert!(bad_host.starts_with("HTTP/1.1 403 Forbidden"));

        server.stop();
        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn agent_auto_configure_merges_json_rules_idempotently_and_removes_cleanly() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let fake_home = std::env::temp_dir().join(format!("markvault-agent-setup-{}", nanos));
        fs::create_dir_all(fake_home.join(".gemini/config")).unwrap();
        fs::create_dir_all(fake_home.join(".cursor")).unwrap();

        // Pre-populate Antigravity config with another MCP server and existing GEMINI.md rules
        fs::write(
            fake_home.join(".gemini/config/mcp_config.json"),
            r#"{ "mcpServers": { "other": { "command": "foo" } } }"#,
        )
        .unwrap();
        fs::write(
            fake_home.join(".gemini/config/GEMINI.md"),
            "# My Existing Rules\nAlways write tests.\n",
        )
        .unwrap();

        let policy = McpWritePolicy {
            allow_write: true,
            allowed_write_folders: vec!["AI-Memory".to_string()],
        };

        // 1. Configure Antigravity
        let (_, files) = configure_agent_at(
            &fake_home,
            "antigravity",
            "/Applications/MarkVault.app/Contents/MacOS/MarkVault",
            Some("/Users/test/Vault"),
            &policy,
            true,
        )
        .unwrap();
        assert_eq!(files.len(), 2);

        // Preserves existing 'other' MCP server and adds 'markvault'
        let mcp_json: Value = serde_json::from_str(
            &fs::read_to_string(fake_home.join(".gemini/config/mcp_config.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(mcp_json["mcpServers"]["other"]["command"], "foo");
        assert_eq!(
            mcp_json["mcpServers"]["markvault"]["args"],
            json!(["--mcp", "--vault", "/Users/test/Vault", "--allow-write", "--write-folders", "AI-Memory"])
        );

        // Preserves existing GEMINI.md content and appends marker block
        let gemini_md = fs::read_to_string(fake_home.join(".gemini/config/GEMINI.md")).unwrap();
        assert!(gemini_md.contains("Always write tests."));
        assert!(gemini_md.contains(RULE_START_MARKER));
        assert!(gemini_md.contains("AI-Memory/"));

        // 2. Re-running configure updates in-place (idempotent, no duplicate markers)
        let policy2 = McpWritePolicy {
            allow_write: true,
            allowed_write_folders: vec!["MemoryV2".to_string()],
        };
        configure_agent_at(
            &fake_home,
            "antigravity",
            "/Applications/MarkVault.app/Contents/MacOS/MarkVault",
            Some("/Users/test/Vault"),
            &policy2,
            true,
        )
        .unwrap();
        let gemini_md2 = fs::read_to_string(fake_home.join(".gemini/config/GEMINI.md")).unwrap();
        assert_eq!(gemini_md2.matches(RULE_START_MARKER).count(), 1);
        assert!(gemini_md2.contains("MemoryV2/"));
        assert!(!gemini_md2.contains("AI-Memory/"));
        assert!(gemini_md2.contains("Always write tests."));

        // 3. Configure Cursor writes dedicated .mdc file with alwaysApply: true
        configure_agent_at(
            &fake_home,
            "cursor",
            "/usr/local/bin/markvault",
            Some("/Users/test/Vault"),
            &policy2,
            true,
        )
        .unwrap();
        let cursor_mdc =
            fs::read_to_string(fake_home.join(".cursor/rules/markvault-memory.mdc")).unwrap();
        assert!(cursor_mdc.contains("alwaysApply: true"));
        assert!(cursor_mdc.contains("MemoryV2/"));

        // Inspect reflects configured states
        let statuses = inspect_agent_targets(&fake_home);
        let agy = statuses.iter().find(|s| s.id == "antigravity").unwrap();
        assert!(agy.detected && agy.configured && agy.rule_configured);

        // 4. Remove leaves user's existing config and rules intact
        remove_agent_at(&fake_home, "antigravity").unwrap();
        let mcp_after: Value = serde_json::from_str(
            &fs::read_to_string(fake_home.join(".gemini/config/mcp_config.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(mcp_after["mcpServers"]["other"]["command"], "foo");
        assert!(mcp_after["mcpServers"].get("markvault").is_none());
        let gemini_after =
            fs::read_to_string(fake_home.join(".gemini/config/GEMINI.md")).unwrap();
        assert!(gemini_after.contains("Always write tests."));
        assert!(!gemini_after.contains(RULE_START_MARKER));

        remove_agent_at(&fake_home, "cursor").unwrap();
        assert!(!fake_home.join(".cursor/rules/markvault-memory.mdc").exists());

        let _ = fs::remove_dir_all(&fake_home);
    }

    fn send_raw_http(port: u16, raw: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        stream.flush().unwrap();
        let mut buf = String::new();
        stream.read_to_string(&mut buf).unwrap();
        buf
    }
}
