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
use tauri::Manager;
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
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_MCP_PORT,
            require_auth: true,
            auth_token: generate_secure_token(),
            active_vault_path: None,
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
    pub active_vault_path: Option<String>,
    pub locked: bool,
    pub executable_path: String,
    pub request_count: u64,
    pub last_request_at: Option<String>,
    pub last_method: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct McpSharedContext {
    pub vault_path: Option<String>,
    pub locked: bool,
    pub require_auth: bool,
    pub auth_token: String,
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
    Ok(cfg)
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

    {
        let ctx = state.context.lock().unwrap();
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

fn tools_definitions() -> Value {
    let ro = json!({
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": false,
    });

    json!([
        {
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
        },
        {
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
        },
        {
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
        },
        {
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
        },
        {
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
        },
        {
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
        },
        {
            "name": "get_vault_info",
            "description": "Get summary metadata for the active MarkVault vault: vault name, total note count, folders, top tags, and recently modified notes.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            },
            "annotations": ro
        }
    ])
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
) -> Value {
    let root = match get_active_vault_root(vault_path, locked) {
        Ok(r) => r,
        Err(e) => return tool_err(e),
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
                    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default())
                }
                Err(e) => tool_err(e),
            }
        }
        "read_note" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return tool_err("Missing required parameter: 'path'.");
            };
            match read_safe_note(&root, rel_path) {
                Ok((resolved_path, content)) => {
                    tool_ok(format!("# Path: {}\n\n{}", resolved_path, content))
                }
                Err(e) => tool_err(e),
            }
        }
        "read_notes" => {
            let Some(arr) = args.get("paths").and_then(Value::as_array) else {
                return tool_err("Missing required parameter: 'paths' (array of strings).");
            };
            if arr.is_empty() {
                return tool_err("Parameter 'paths' must contain at least one note path.");
            }
            if arr.len() > MAX_BATCH_READ {
                return tool_err(format!(
                    "Too many paths requested ({}). Maximum is {} per call.",
                    arr.len(),
                    MAX_BATCH_READ
                ));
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
            tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default())
        }
        "search_notes" => {
            let Some(query) = args.get("query").and_then(Value::as_str) else {
                return tool_err("Missing required parameter: 'query'.");
            };
            if query.trim().is_empty() {
                return tool_err("Search query cannot be empty.");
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
                    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default())
                }
                Err(e) => tool_err(e),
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
                    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default())
                }
                Err(e) => tool_err(e),
            }
        }
        "find_backlinks" => {
            let Some(rel_path) = args.get("path").and_then(Value::as_str) else {
                return tool_err("Missing required parameter: 'path'.");
            };
            let target = match resolve_safe_note_path(&root, rel_path) {
                Ok((_, resolved)) => resolved,
                Err(_) => rel_path.trim().trim_start_matches('/').to_string(),
            };
            if has_disallowed_rel_component(Path::new(&target)) {
                return tool_err("Access denied for hidden or invalid path.");
            }
            match search::find_backlinks(root_str, target.clone()) {
                Ok(backlinks) => {
                    let payload = json!({
                        "target": target,
                        "count": backlinks.len(),
                        "backlinks": backlinks,
                    });
                    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default())
                }
                Err(e) => tool_err(e),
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
                    "readOnly": true,
                    "hiddenNotesExcluded": true,
                    "totalNotes": notes.len(),
                    "totalFolders": folder_list.len(),
                    "folders": folder_list,
                    "topTags": top_tags,
                    "recentlyModified": recent,
                });
                tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_default())
            }
            Err(e) => tool_err(e),
        },
        other => tool_err(format!("Unknown tool: {}", other)),
    }
}

pub struct McpDispatchOutcome {
    pub response: Option<Value>,
    pub method: Option<String>,
    pub is_initialize: bool,
}

pub fn handle_mcp_payload(
    payload: Value,
    vault_path: Option<&str>,
    locked: bool,
) -> McpDispatchOutcome {
    match payload {
        Value::Array(items) => {
            if items.is_empty() {
                return McpDispatchOutcome {
                    response: Some(rpc_error(Value::Null, -32600, "Invalid Request: empty batch")),
                    method: None,
                    is_initialize: false,
                };
            }
            let mut responses = Vec::new();
            let mut last_method = None;
            let mut saw_init = false;
            for item in items {
                let single = handle_single_request(item, vault_path, locked);
                if single.method.is_some() {
                    last_method = single.method;
                }
                if single.is_initialize {
                    saw_init = true;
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
            }
        }
        other => handle_single_request(other, vault_path, locked),
    }
}

fn handle_single_request(
    req: Value,
    vault_path: Option<&str>,
    locked: bool,
) -> McpDispatchOutcome {
    let Some(obj) = req.as_object() else {
        return McpDispatchOutcome {
            response: Some(rpc_error(Value::Null, -32600, "Invalid Request")),
            method: None,
            is_initialize: false,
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
                "instructions": "MarkVault read-only MCP server. Use tools (list_notes, read_note, read_notes, search_notes, list_tags, find_backlinks, get_vault_info) or resources (markvault://note/{path}) to inspect Markdown notes in the user's vault. Hidden encrypted notes (.vault-secrets) are never exposed."
            });

            McpDispatchOutcome {
                response: Some(rpc_result(id_val, result)),
                method: Some(method_str),
                is_initialize: true,
            }
        }
        "ping" => McpDispatchOutcome {
            response: Some(rpc_result(id_val, json!({}))),
            method: Some(method_str),
            is_initialize: false,
        },
        "tools/list" => McpDispatchOutcome {
            response: Some(rpc_result(id_val, json!({ "tools": tools_definitions() }))),
            method: Some(method_str),
            is_initialize: false,
        },
        "tools/call" => {
            let Some(tool_name) = params.get("name").and_then(Value::as_str) else {
                return McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32602, "Missing tool 'name' in params")),
                    method: Some(method_str),
                    is_initialize: false,
                };
            };
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let tool_result = execute_tool(tool_name, &args, vault_path, locked);
            McpDispatchOutcome {
                response: Some(rpc_result(id_val, tool_result)),
                method: Some(format!("tools/call:{}", tool_name)),
                is_initialize: false,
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
                    }
                }
                Err(e) => McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32000, e)),
                    method: Some(method_str),
                    is_initialize: false,
                },
            },
            Err(e) => McpDispatchOutcome {
                response: Some(rpc_error(id_val, -32000, e)),
                method: Some(method_str),
                is_initialize: false,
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
            }
        }
        "resources/read" => {
            let Some(uri) = params.get("uri").and_then(Value::as_str) else {
                return McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32602, "Missing required param 'uri'")),
                    method: Some(method_str),
                    is_initialize: false,
                };
            };
            let root = match get_active_vault_root(vault_path, locked) {
                Ok(r) => r,
                Err(e) => {
                    return McpDispatchOutcome {
                        response: Some(rpc_error(id_val, -32000, e)),
                        method: Some(method_str),
                        is_initialize: false,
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
                    }
                }
                Err(e) => McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32002, e)),
                    method: Some(method_str),
                    is_initialize: false,
                },
            }
        }
        "prompts/list" => McpDispatchOutcome {
            response: Some(rpc_result(id_val, json!({ "prompts": prompts_definitions() }))),
            method: Some(method_str),
            is_initialize: false,
        },
        "prompts/get" => {
            let Some(prompt_name) = params.get("name").and_then(Value::as_str) else {
                return McpDispatchOutcome {
                    response: Some(rpc_error(id_val, -32602, "Missing prompt 'name'")),
                    method: Some(method_str),
                    is_initialize: false,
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
                        },
                        Err(e) => McpDispatchOutcome {
                            response: Some(rpc_error(id_val, -32002, e)),
                            method: Some(method_str),
                            is_initialize: false,
                        },
                    }
                }
                "vault_briefing" => {
                    let topic = arguments
                        .get("topic")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let info = execute_tool("get_vault_info", &json!({}), vault_path, locked);
                    let info_text = info
                        .get("content")
                        .and_then(Value::as_array)
                        .and_then(|a| a.first())
                        .and_then(|c| c.get("text"))
                        .and_then(Value::as_str)
                        .unwrap_or("{}");

                    let extra = if let Some(t) = topic {
                        let found = execute_tool(
                            "search_notes",
                            &json!({ "query": t, "limit": 25 }),
                            vault_path,
                            locked,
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

    // Snapshot auth & vault context
    let (require_auth, expected_token, vault_path, locked) = {
        let ctx = context.lock().unwrap();
        (
            ctx.require_auth,
            ctx.auth_token.clone(),
            ctx.vault_path.clone(),
            ctx.locked,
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

            let outcome = handle_mcp_payload(payload, vault_path.as_deref(), locked);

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
// Stdio Transport (`markvault --mcp [--vault <PATH>]`)
// ---------------------------------------------------------------------------

pub fn try_run_stdio_from_args() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    if !args.iter().any(|a| a == "--mcp") {
        return None;
    }

    let mut vault_arg: Option<String> = None;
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
        }
        idx += 1;
    }

    let vault_path = vault_arg
        .or_else(|| std::env::var("MARKVAULT_VAULT_PATH").ok())
        .or_else(|| {
            default_os_config_file_path()
                .and_then(|p| load_config(&p).ok())
                .and_then(|cfg| cfg.active_vault_path)
        });

    if let Err(err) = run_stdio_server(vault_path) {
        let _ = writeln!(io::stderr(), "markvault mcp error: {}", err);
        return Some(1);
    }
    Some(0)
}

pub fn run_stdio_server(vault_path: Option<String>) -> Result<(), String> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let reader = BufReader::new(stdin.lock());
    let mut writer = stdout.lock();
    run_stdio_loop(reader, &mut writer, vault_path.as_deref())
}

fn run_stdio_loop<R: BufRead, W: Write>(
    reader: R,
    writer: &mut W,
    vault_path: Option<&str>,
) -> Result<(), String> {
    for line_res in reader.lines() {
        let line = line_res.map_err(|e| format!("stdin read error: {}", e))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(payload) => handle_mcp_payload(payload, vault_path, false).response,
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
    fn stdio_loop_handles_newline_delimited_jsonrpc() {
        let vault = make_temp_vault("stdio");
        let vault_str = vault.to_string_lossy().to_string();

        let input = concat!(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\"}}\n",
            "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"get_vault_info\",\"arguments\":{}}}\n"
        );
        let mut output = Vec::new();
        run_stdio_loop(Cursor::new(input.as_bytes()), &mut output, Some(&vault_str)).unwrap();

        let out_str = String::from_utf8(output).unwrap();
        let lines: Vec<&str> = out_str.lines().collect();
        assert_eq!(lines.len(), 2); // initialize + get_vault_info (notification skipped)

        let second: Value = serde_json::from_str(lines[1]).unwrap();
        let info: Value =
            serde_json::from_str(second["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(info["totalNotes"], 3);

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

    fn send_raw_http(port: u16, raw: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        stream.flush().unwrap();
        let mut buf = String::new();
        stream.read_to_string(&mut buf).unwrap();
        buf
    }
}
