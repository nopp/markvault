use chrono::Utc;
use markvault_core::backup;
use markvault_core::git;
use markvault_core::mcp::{
    self, McpConfig, McpStatus, McpVaultChangedEvent, McpWritePolicy,
};
use markvault_core::search;
use markvault_core::secrets::{self, SecretNote};
use markvault_core::security;
use markvault_core::vault;
use markvault_core::vaults;
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::assets;

pub const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");
const SESSION_COOKIE_NAME: &str = "markvault_session";
const MAX_HTTP_HEADER_BYTES: usize = 32 * 1024;
const MAX_JSON_BODY_BYTES: usize = 4 * 1024 * 1024;
const MAX_UPLOAD_BODY_BYTES: usize = 64 * 1024 * 1024;
const MAX_SESSION_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub static_dir: Option<PathBuf>,
    pub allow_insecure_remote: bool,
}

pub struct McpRuntimeState {
    pub config: McpConfig,
    pub active_vault_path: Option<String>,
    pub request_count: u64,
    pub last_request_at: Option<String>,
    pub last_method: Option<String>,
    pub last_error: Option<String>,
    pub session_ids: HashSet<String>,
}

pub struct ServerState {
    pub cfg: ServerConfig,
    pub sessions: Mutex<HashMap<String, Instant>>,
    pub sse_clients: Mutex<Vec<Sender<McpVaultChangedEvent>>>,
    pub mcp: Mutex<McpRuntimeState>,
}

impl ServerState {
    pub fn new(cfg: ServerConfig, mcp_cfg: McpConfig) -> Self {
        let active_vault_path = mcp_cfg.active_vault_path.clone();
        Self {
            cfg,
            sessions: Mutex::new(HashMap::new()),
            sse_clients: Mutex::new(Vec::new()),
            mcp: Mutex::new(McpRuntimeState {
                config: mcp_cfg,
                active_vault_path,
                request_count: 0,
                last_request_at: None,
                last_method: None,
                last_error: None,
                session_ids: HashSet::new(),
            }),
        }
    }

    pub fn security_path(&self) -> PathBuf {
        self.cfg.data_dir.join("security.json")
    }

    pub fn vaults_path(&self) -> PathBuf {
        self.cfg.data_dir.join("vaults.json")
    }

    pub fn mcp_path(&self) -> PathBuf {
        self.cfg.data_dir.join("mcp.json")
    }

    pub fn is_remote_bound(&self) -> bool {
        !is_loopback_host(&self.cfg.host)
    }

    pub fn broadcast_vault_changed(&self, evt: McpVaultChangedEvent) {
        let mut guard = self.sse_clients.lock().unwrap();
        guard.retain(|tx| tx.send(evt.clone()).is_ok());
    }

    pub fn create_session(&self) -> String {
        let mut bytes = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut bytes);
        let mut token = String::with_capacity(68);
        token.push_str("mvs_");
        for b in bytes {
            token.push_str(&format!("{:02x}", b));
        }
        let mut guard = self.sessions.lock().unwrap();
        guard.insert(token.clone(), Instant::now());
        token
    }

    pub fn remove_session(&self, token: &str) {
        let mut guard = self.sessions.lock().unwrap();
        guard.remove(token);
    }

    pub fn is_session_valid(&self, token: &str, auto_lock_minutes: u32) -> bool {
        let mut guard = self.sessions.lock().unwrap();
        let now = Instant::now();
        let ttl = if auto_lock_minutes > 0 {
            Duration::from_secs(u64::from(auto_lock_minutes) * 60)
        } else {
            MAX_SESSION_AGE
        };
        if let Some(last_seen) = guard.get_mut(token) {
            if now.duration_since(*last_seen) <= ttl {
                *last_seen = now;
                return true;
            }
            guard.remove(token);
        }
        false
    }

    pub fn build_mcp_status(&self) -> McpStatus {
        let mcp = self.mcp.lock().unwrap();
        let display_host = if self.cfg.host == "0.0.0.0" {
            "127.0.0.1"
        } else {
            self.cfg.host.as_str()
        };
        McpStatus {
            enabled: mcp.config.enabled,
            running: mcp.config.enabled,
            port: self.cfg.port,
            endpoint: format!("http://{}:{}/mcp", display_host, self.cfg.port),
            require_auth: mcp.config.require_auth,
            auth_token: mcp.config.auth_token.clone(),
            allow_write: mcp.config.allow_write,
            allowed_write_folders: mcp.config.allowed_write_folders.clone(),
            active_vault_path: mcp
                .active_vault_path
                .clone()
                .or_else(|| mcp.config.active_vault_path.clone()),
            locked: false,
            executable_path: mcp::current_executable_path(),
            request_count: mcp.request_count,
            last_request_at: mcp.last_request_at.clone(),
            last_method: mcp.last_method.clone(),
            last_error: mcp.last_error.clone(),
        }
    }
}

pub fn is_loopback_host(host: &str) -> bool {
    matches!(
        host.trim().to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "::1" | "[::1]"
    )
}

#[derive(Debug)]
pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

#[derive(Debug)]
pub struct HttpResponse {
    pub status: &'static str,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl HttpResponse {
    pub fn json(status: &'static str, value: &Value) -> Self {
        Self {
            status,
            headers: vec![
                ("Content-Type".into(), "application/json; charset=utf-8".into()),
                ("Cache-Control".into(), "no-store".into()),
            ],
            body: value.to_string().into_bytes(),
        }
    }

    pub fn json_ok<T: serde::Serialize>(data: &T) -> Self {
        match serde_json::to_vec(data) {
            Ok(body) => Self {
                status: "200 OK",
                headers: vec![
                    ("Content-Type".into(), "application/json; charset=utf-8".into()),
                    ("Cache-Control".into(), "no-store".into()),
                ],
                body,
            },
            Err(e) => Self::error("500 Internal Server Error", format!("Serialize error: {}", e)),
        }
    }

    pub fn error(status: &'static str, message: impl Into<String>) -> Self {
        Self::json(status, &json!({ "error": message.into() }))
    }

    pub fn with_header(mut self, k: impl Into<String>, v: impl Into<String>) -> Self {
        self.headers.push((k.into(), v.into()));
        self
    }
}

fn read_http_request(stream: &mut TcpStream) -> io::Result<Option<HttpRequest>> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    let n = reader.read_line(&mut request_line)?;
    if n == 0 {
        return Ok(None);
    }

    let mut parts = request_line.trim_end().split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("/").to_string();

    let mut headers = HashMap::new();
    let mut header_bytes = request_line.len();
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line)?;
        if read == 0 {
            break;
        }
        header_bytes += read;
        if header_bytes > MAX_HTTP_HEADER_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "HTTP headers too large",
            ));
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            headers
                .entry(key)
                .and_modify(|existing: &mut String| {
                    existing.push_str("; ");
                    existing.push_str(&val);
                })
                .or_insert(val);
        }
    }

    let content_len: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let clean_path = path.split('?').next().unwrap_or(&path);
    let max_body = if clean_path == "/api/inspect_backup_upload"
        || clean_path == "/api/restore_vault_upload"
    {
        MAX_UPLOAD_BODY_BYTES
    } else {
        MAX_JSON_BODY_BYTES
    };

    if content_len > max_body {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "HTTP request body exceeds maximum size",
        ));
    }

    let mut body = vec![0u8; content_len];
    if content_len > 0 {
        reader.read_exact(&mut body)?;
    }

    Ok(Some(HttpRequest {
        method,
        path,
        headers,
        body,
    }))
}

fn write_http_response(stream: &mut TcpStream, resp: &HttpResponse) {
    let mut head = format!("HTTP/1.1 {}\r\n", resp.status);
    head.push_str(&format!("Content-Length: {}\r\n", resp.body.len()));
    head.push_str("Connection: close\r\n");
    head.push_str("X-Content-Type-Options: nosniff\r\n");
    for (k, v) in &resp.headers {
        head.push_str(&format!("{}: {}\r\n", k, v));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    if !resp.body.is_empty() {
        let _ = stream.write_all(&resp.body);
    }
    let _ = stream.flush();
}

fn extract_session_cookie(headers: &HashMap<String, String>) -> Option<String> {
    let cookie_header = headers.get("cookie")?;
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&format!("{}=", SESSION_COOKIE_NAME)) {
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn build_session_cookie_header(token: &str, headers: &HashMap<String, String>, clear: bool) -> String {
    let is_https = headers
        .get("x-forwarded-proto")
        .map(|v| v.eq_ignore_ascii_case("https"))
        .unwrap_or(false);
    let secure_attr = if is_https { "; Secure" } else { "" };
    if clear {
        format!(
            "{}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0{}",
            SESSION_COOKIE_NAME, secure_attr
        )
    } else {
        format!(
            "{}={}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800{}",
            SESSION_COOKIE_NAME, token, secure_attr
        )
    }
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for byte in input.bytes() {
        let val = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return Err("Invalid base64 payload.".to_string()),
        };
        buf = (buf << 6) | u32::from(val);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

fn parse_json_body<T: for<'de> Deserialize<'de>>(body: &[u8]) -> Result<T, String> {
    if body.is_empty() {
        serde_json::from_str("{}").map_err(|e| format!("Invalid JSON body: {}", e))
    } else {
        serde_json::from_slice(body).map_err(|e| format!("Invalid JSON body: {}", e))
    }
}

fn api_result<T: serde::Serialize>(res: Result<T, String>) -> HttpResponse {
    match res {
        Ok(val) => HttpResponse::json_ok(&val),
        Err(msg) => HttpResponse::error("400 Bad Request", msg),
    }
}

fn check_request_auth(state: &ServerState, headers: &HashMap<String, String>) -> (bool, bool, u32) {
    let lock = security::get_lock_status_at(&state.security_path()).unwrap_or(security::LockStatus {
        enabled: false,
        auto_lock_minutes: 0,
    });
    if !lock.enabled {
        return (false, true, lock.auto_lock_minutes);
    }
    let authed = extract_session_cookie(headers)
        .map(|tok| state.is_session_valid(&tok, lock.auto_lock_minutes))
        .unwrap_or(false);
    (true, authed, lock.auto_lock_minutes)
}

pub fn handle_http_request(state: &Arc<ServerState>, req: &HttpRequest) -> HttpResponse {
    let clean_path = req.path.split('?').next().unwrap_or(&req.path);

    if clean_path == "/healthz" {
        return HttpResponse::json(
            "200 OK",
            &json!({
                "status": "ok",
                "mode": "server",
                "version": SERVER_VERSION
            }),
        );
    }

    if clean_path == "/mcp" {
        return handle_mcp_http(state, req);
    }

    if clean_path == "/api/runtime" && req.method == "GET" {
        let (auth_required, authenticated, auto_lock_minutes) =
            check_request_auth(state, &req.headers);
        return HttpResponse::json(
            "200 OK",
            &json!({
                "mode": "server",
                "version": SERVER_VERSION,
                "authRequired": auth_required,
                "authenticated": authenticated,
                "remoteBound": state.is_remote_bound(),
                "autoLockMinutes": auto_lock_minutes
            }),
        );
    }

    if clean_path.starts_with("/api/") {
        return handle_api_request(state, clean_path, req);
    }

    // Serve static frontend assets (embedded dist/ or --static-dir)
    if req.method != "GET" && req.method != "HEAD" {
        return HttpResponse::error("405 Method Not Allowed", "Method not allowed");
    }

    if let Some((bytes, mime, immutable)) =
        assets::load_static_asset(clean_path, state.cfg.static_dir.as_deref())
    {
        let cache = if immutable {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        let body = if req.method == "HEAD" {
            Vec::new()
        } else {
            bytes
        };
        return HttpResponse {
            status: "200 OK",
            headers: vec![
                ("Content-Type".into(), mime.into()),
                ("Cache-Control".into(), cache.into()),
            ],
            body,
        };
    }

    HttpResponse::error(
        "404 Not Found",
        "Asset not found. If running markvault-server from source, build the frontend first with `npm run build`.",
    )
}

fn handle_mcp_http(state: &Arc<ServerState>, req: &HttpRequest) -> HttpResponse {
    let cors_origin = req
        .headers
        .get("origin")
        .map(|s| s.as_str())
        .unwrap_or("*");

    if req.method == "OPTIONS" {
        return HttpResponse {
            status: "204 No Content",
            headers: vec![
                ("Access-Control-Allow-Origin".into(), cors_origin.into()),
                ("Access-Control-Allow-Methods".into(), "POST, DELETE, OPTIONS".into()),
                (
                    "Access-Control-Allow-Headers".into(),
                    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version".into(),
                ),
            ],
            body: Vec::new(),
        };
    }

    let (enabled, require_auth, expected_token, vault_path, write_policy) = {
        let mcp = state.mcp.lock().unwrap();
        let vp = mcp
            .active_vault_path
            .clone()
            .or_else(|| mcp.config.active_vault_path.clone());
        (
            mcp.config.enabled,
            mcp.config.require_auth,
            mcp.config.auth_token.clone(),
            vp,
            McpWritePolicy {
                allow_write: mcp.config.allow_write,
                allowed_write_folders: mcp.config.allowed_write_folders.clone(),
            },
        )
    };

    if !enabled {
        return HttpResponse::error(
            "503 Service Unavailable",
            "MCP endpoint is disabled on this MarkVault server.",
        );
    }

    if require_auth {
        let provided = req
            .headers
            .get("authorization")
            .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
            .unwrap_or("");
        if provided.is_empty()
            || !mcp::constant_time_eq(provided.as_bytes(), expected_token.as_bytes())
        {
            return HttpResponse::json(
                "401 Unauthorized",
                &json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": {
                        "code": -32001,
                        "message": "Unauthorized: valid Bearer token required."
                    }
                }),
            )
            .with_header("WWW-Authenticate", "Bearer realm=\"MarkVault MCP\"");
        }
    }

    match req.method.as_str() {
        "DELETE" => {
            if let Some(sid) = req.headers.get("mcp-session-id") {
                let mut mcp = state.mcp.lock().unwrap();
                mcp.session_ids.remove(sid);
            }
            HttpResponse {
                status: "200 OK",
                headers: vec![("Access-Control-Allow-Origin".into(), cors_origin.into())],
                body: Vec::new(),
            }
        }
        "POST" => {
            let payload: Value = match serde_json::from_slice(&req.body) {
                Ok(v) => v,
                Err(e) => {
                    return HttpResponse::json(
                        "400 Bad Request",
                        &json!({
                            "jsonrpc": "2.0",
                            "id": null,
                            "error": { "code": -32700, "message": format!("Parse error: {}", e) }
                        }),
                    );
                }
            };

            let outcome =
                mcp::handle_mcp_payload(payload, vault_path.as_deref(), false, &write_policy);

            if let Some(evt) = outcome.mutated {
                state.broadcast_vault_changed(evt);
            }

            let new_session_id = if outcome.is_initialize {
                let sid = mcp::generate_secure_token();
                let mut mcp = state.mcp.lock().unwrap();
                mcp.session_ids.insert(sid.clone());
                Some(sid)
            } else {
                None
            };

            {
                let mut mcp = state.mcp.lock().unwrap();
                mcp.request_count = mcp.request_count.saturating_add(1);
                mcp.last_request_at = Some(Utc::now().to_rfc3339());
                if outcome.method.is_some() {
                    mcp.last_method = outcome.method;
                }
            }

            match outcome.response {
                None => HttpResponse {
                    status: "202 Accepted",
                    headers: vec![("Access-Control-Allow-Origin".into(), cors_origin.into())],
                    body: Vec::new(),
                },
                Some(resp) => {
                    let mut out = HttpResponse::json("200 OK", &resp)
                        .with_header("Access-Control-Allow-Origin", cors_origin);
                    if let Some(sid) = new_session_id {
                        out = out.with_header("Mcp-Session-Id", sid);
                    }
                    out
                }
            }
        }
        _ => HttpResponse::error("405 Method Not Allowed", "Use POST or DELETE for /mcp")
            .with_header("Allow", "POST, DELETE, OPTIONS"),
    }
}

fn handle_api_request(state: &Arc<ServerState>, path: &str, req: &HttpRequest) -> HttpResponse {
    if req.method != "POST" {
        return HttpResponse::error("405 Method Not Allowed", "API endpoints require POST");
    }

    let cmd = path.trim_start_matches("/api/");

    // Public auth & lock status endpoints
    match cmd {
        "get_lock_status" => {
            return api_result(security::get_lock_status_at(&state.security_path()));
        }
        "auth/login" | "verify_app_password" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                password: String,
            }
            let args: Args = match parse_json_body(&req.body) {
                Ok(a) => a,
                Err(e) => return HttpResponse::error("400 Bad Request", e),
            };
            match security::verify_password_at(&state.security_path(), &args.password) {
                Ok(true) => {
                    let token = state.create_session();
                    let cookie = build_session_cookie_header(&token, &req.headers, false);
                    return HttpResponse::json_ok(&true).with_header("Set-Cookie", cookie);
                }
                Ok(false) => {
                    return HttpResponse::json_ok(&false);
                }
                Err(e) => return HttpResponse::error("400 Bad Request", e),
            }
        }
        "auth/logout" | "lock_session" => {
            if let Some(tok) = extract_session_cookie(&req.headers) {
                state.remove_session(&tok);
            }
            let cookie = build_session_cookie_header("", &req.headers, true);
            return HttpResponse::json_ok(&json!({ "ok": true })).with_header("Set-Cookie", cookie);
        }
        _ => {}
    }

    // All other API endpoints require valid session cookie when App Lock password is enabled
    let (auth_required, authenticated, _) = check_request_auth(state, &req.headers);
    if auth_required && !authenticated {
        return HttpResponse::error("401 Unauthorized", "Authentication required");
    }

    match cmd {
        // --- Vault CRUD ---
        "list_vault_tree" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::list_vault_tree(a.vault_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "read_note" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::read_note(a.vault_path, a.rel_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "write_note" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
                content: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::write_note(a.vault_path, a.rel_path, a.content)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "create_note" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
                initial_content: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::create_note(
                    a.vault_path,
                    a.rel_path,
                    a.initial_content,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "create_folder" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::create_folder(a.vault_path, a.rel_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "rename_entry" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                old_rel_path: String,
                new_rel_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::rename_entry(
                    a.vault_path,
                    a.old_rel_path,
                    a.new_rel_path,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "delete_entry" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vault::delete_entry(a.vault_path, a.rel_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- Multi-Vault Registry ---
        "list_vaults" => api_result(vaults::list_vaults_at(&state.vaults_path())),
        "register_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
                name: Option<String>,
                ssh_key_path: Option<String>,
                set_active: Option<bool>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::register_vault_at(
                    &state.vaults_path(),
                    &a.path,
                    a.name.as_deref(),
                    a.ssh_key_path.as_deref(),
                    a.set_active.unwrap_or(true),
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "rename_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                id: String,
                name: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::rename_vault_at(&state.vaults_path(), &a.id, &a.name)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "set_vault_ssh_key" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                id: String,
                ssh_key_path: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::set_vault_ssh_key_at(
                    &state.vaults_path(),
                    &a.id,
                    a.ssh_key_path.as_deref(),
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "set_vault_sync_settings" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                id: String,
                auto_sync_enabled: bool,
                auto_sync_interval_minutes: u32,
                sync_on_open: bool,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::set_vault_sync_settings_at(
                    &state.vaults_path(),
                    &a.id,
                    a.auto_sync_enabled,
                    a.auto_sync_interval_minutes,
                    a.sync_on_open,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "set_active_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                id: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::set_active_vault_at(
                    &state.vaults_path(),
                    a.id.as_deref(),
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "remove_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                id: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::remove_vault_at(&state.vaults_path(), &a.id)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "import_legacy_vaults" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                paths: Vec<String>,
                active_path: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(vaults::import_legacy_vaults_at(
                    &state.vaults_path(),
                    &a.paths,
                    a.active_path.as_deref(),
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- Search, Backlinks, Tags ---
        "search_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                query: String,
                case_sensitive: Option<bool>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(search::search_vault(a.vault_path, a.query, a.case_sensitive)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "find_backlinks" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                target_rel_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(search::find_backlinks(a.vault_path, a.target_rel_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "list_vault_tags" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(search::list_vault_tags(a.vault_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- Git & SSH ---
        "git_status" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let key = vaults::find_ssh_key_for_vault_at(&state.vaults_path(), &a.vault_path);
                    api_result(git::git_status_inner(&a.vault_path, key))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_init" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                remote_url: Option<String>,
                ssh_key_path: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let key = a
                        .ssh_key_path
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| {
                            vaults::find_ssh_key_for_vault_at(&state.vaults_path(), &a.vault_path)
                        });
                    api_result(git::git_init_inner(
                        &a.vault_path,
                        a.remote_url.as_deref(),
                        key.as_deref(),
                    ))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_set_remote" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                remote_url: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let key = vaults::find_ssh_key_for_vault_at(&state.vaults_path(), &a.vault_path);
                    api_result(git::git_set_remote_inner(&a.vault_path, &a.remote_url, key))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_sync" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                commit_message: Option<String>,
                ssh_key_path: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let key = a
                        .ssh_key_path
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| {
                            vaults::find_ssh_key_for_vault_at(&state.vaults_path(), &a.vault_path)
                        });
                    api_result(git::git_sync_inner(
                        &a.vault_path,
                        a.commit_message,
                        key.as_deref(),
                    ))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_abort_rebase" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let key = vaults::find_ssh_key_for_vault_at(&state.vaults_path(), &a.vault_path);
                    api_result(git::git_abort_rebase_inner(&a.vault_path, key))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_continue_rebase" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let key = vaults::find_ssh_key_for_vault_at(&state.vaults_path(), &a.vault_path);
                    api_result(git::git_continue_rebase_inner(&a.vault_path, key))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_recent_commits" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                limit: Option<usize>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(git::git_recent_commits(a.vault_path, a.limit)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_file_history" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
                limit: Option<usize>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(git::git_file_history(a.vault_path, a.rel_path, a.limit)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_file_diff" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                rel_path: String,
                commit_hash: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(git::git_file_diff(a.vault_path, a.rel_path, a.commit_hash)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "list_ssh_keys" => api_result(git::list_ssh_keys()),
        "git_test_ssh" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: Option<String>,
                remote_url: Option<String>,
                ssh_key_path: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(git::git_test_ssh(a.vault_path, a.remote_url, a.ssh_key_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "git_clone_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                remote_url: String,
                dest_path: String,
                vault_name: Option<String>,
                ssh_key_path: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(git::git_clone_vault_at(
                    &state.vaults_path(),
                    &a.remote_url,
                    &a.dest_path,
                    a.vault_name.as_deref(),
                    a.ssh_key_path.as_deref(),
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- Security ---
        "set_app_password" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                current_password: Option<String>,
                new_password: String,
                auto_lock_minutes: Option<u32>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => match security::set_password_at(
                    &state.security_path(),
                    a.current_password.as_deref(),
                    &a.new_password,
                    a.auto_lock_minutes,
                ) {
                    Ok(status) => {
                        let token = state.create_session();
                        let cookie = build_session_cookie_header(&token, &req.headers, false);
                        HttpResponse::json_ok(&status).with_header("Set-Cookie", cookie)
                    }
                    Err(e) => HttpResponse::error("400 Bad Request", e),
                },
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "disable_app_password" => {
            if state.is_remote_bound() && !state.cfg.allow_insecure_remote {
                return HttpResponse::error(
                    "400 Bad Request",
                    "Password authentication cannot be disabled while markvault-server is bound beyond 127.0.0.1.",
                );
            }
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                current_password: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(security::disable_password_at(
                    &state.security_path(),
                    &a.current_password,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "set_auto_lock_minutes" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                minutes: u32,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(security::set_auto_lock_minutes_at(
                    &state.security_path(),
                    a.minutes,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- Backup & Restore (Server File + Browser Upload/Download) ---
        "backup_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                dest_path: String,
                password: Option<String>,
                include_git: Option<bool>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(backup::backup_vault(
                    a.vault_path,
                    a.dest_path,
                    a.password,
                    a.include_git,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "backup_vault_download" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                password: Option<String>,
                include_git: Option<bool>,
                file_name: Option<String>,
            }
            let a = match parse_json_body::<Args>(&req.body) {
                Ok(a) => a,
                Err(e) => return HttpResponse::error("400 Bad Request", e),
            };
            match backup::backup_vault_to_bytes(
                &a.vault_path,
                a.password.as_deref(),
                a.include_git.unwrap_or(false),
            ) {
                Ok(payload) => {
                    let safe_name = a
                        .file_name
                        .unwrap_or_else(|| {
                            if payload.encrypted {
                                "vault-backup.mvbackup".into()
                            } else {
                                "vault-backup.zip".into()
                            }
                        })
                        .replace(['"', '\r', '\n', '/', '\\'], "_");
                    let content_type = if payload.encrypted {
                        "application/octet-stream"
                    } else {
                        "application/zip"
                    };
                    HttpResponse {
                        status: "200 OK",
                        headers: vec![
                            ("Content-Type".into(), content_type.into()),
                            (
                                "Content-Disposition".into(),
                                format!("attachment; filename=\"{}\"", safe_name),
                            ),
                            (
                                "X-MarkVault-File-Count".into(),
                                payload.file_count.to_string(),
                            ),
                            (
                                "X-MarkVault-Encrypted".into(),
                                payload.encrypted.to_string(),
                            ),
                            ("Cache-Control".into(), "no-store".into()),
                        ],
                        body: payload.bytes,
                    }
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "inspect_backup" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                backup_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(backup::inspect_backup(a.backup_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "inspect_backup_upload" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                file_name: String,
                data_base64: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => match decode_base64(&a.data_base64) {
                    Ok(bytes) => api_result(backup::inspect_backup_bytes(a.file_name, &bytes)),
                    Err(e) => HttpResponse::error("400 Bad Request", e),
                },
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "restore_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                backup_path: String,
                dest_vault_path: String,
                password: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(backup::restore_vault(
                    a.backup_path,
                    a.dest_vault_path,
                    a.password,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "restore_vault_upload" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                data_base64: String,
                dest_vault_path: String,
                password: Option<String>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => match decode_base64(&a.data_base64) {
                    Ok(bytes) => api_result(backup::restore_vault_from_bytes(
                        &bytes,
                        &a.dest_vault_path,
                        a.password.as_deref(),
                    )),
                    Err(e) => HttpResponse::error("400 Bad Request", e),
                },
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- Hidden Encrypted Secret Notes ---
        "has_secret_vault" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(secrets::has_secret_vault(a.vault_path)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "unlock_secret_notes" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                password: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(secrets::unlock_secret_notes(a.vault_path, a.password)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "save_secret_notes" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                password: String,
                notes: Vec<SecretNote>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(secrets::save_secret_notes(a.vault_path, a.password, a.notes)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "change_secret_vault_password" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: String,
                current_password: String,
                new_password: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(secrets::change_secret_vault_password(
                    a.vault_path,
                    a.current_password,
                    a.new_password,
                )),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }

        // --- MCP Settings & Status ---
        "get_mcp_status" => HttpResponse::json_ok(&state.build_mcp_status()),
        "update_mcp_config" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                enabled: bool,
                require_auth: bool,
                allow_write: Option<bool>,
                allowed_write_folders: Option<Vec<String>>,
            }
            let a = match parse_json_body::<Args>(&req.body) {
                Ok(a) => a,
                Err(e) => return HttpResponse::error("400 Bad Request", e),
            };
            let next_cfg = {
                let mut mcp = state.mcp.lock().unwrap();
                mcp.config.enabled = a.enabled;
                mcp.config.port = state.cfg.port;
                mcp.config.require_auth = a.require_auth;
                if let Some(aw) = a.allow_write {
                    mcp.config.allow_write = aw;
                }
                if let Some(folders) = a.allowed_write_folders {
                    match mcp::normalize_write_folders(&folders) {
                        Ok(clean) => mcp.config.allowed_write_folders = clean,
                        Err(e) => return HttpResponse::error("400 Bad Request", e),
                    }
                }
                mcp.last_error = None;
                mcp.config.clone()
            };
            if let Err(e) = mcp::save_config(&state.mcp_path(), &next_cfg) {
                return HttpResponse::error("500 Internal Server Error", e);
            }
            HttpResponse::json_ok(&state.build_mcp_status())
        }
        "regenerate_mcp_token" => {
            let new_token = mcp::generate_secure_token();
            let next_cfg = {
                let mut mcp = state.mcp.lock().unwrap();
                mcp.config.auth_token = new_token;
                mcp.session_ids.clear();
                mcp.config.clone()
            };
            if let Err(e) = mcp::save_config(&state.mcp_path(), &next_cfg) {
                return HttpResponse::error("500 Internal Server Error", e);
            }
            HttpResponse::json_ok(&state.build_mcp_status())
        }
        "sync_mcp_context" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                vault_path: Option<String>,
            }
            let a = match parse_json_body::<Args>(&req.body) {
                Ok(a) => a,
                Err(e) => return HttpResponse::error("400 Bad Request", e),
            };
            let normalized = a
                .vault_path
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let to_save = {
                let mut mcp = state.mcp.lock().unwrap();
                mcp.active_vault_path = normalized.clone();
                if mcp.config.active_vault_path != normalized {
                    mcp.config.active_vault_path = normalized;
                    Some(mcp.config.clone())
                } else {
                    None
                }
            };
            if let Some(cfg) = to_save {
                let _ = mcp::save_config(&state.mcp_path(), &cfg);
            }
            HttpResponse::json_ok(&state.build_mcp_status())
        }
        "list_mcp_agent_targets" => api_result(mcp::list_mcp_agent_targets()),
        "configure_mcp_agent" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                target: String,
                include_rule: Option<bool>,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => {
                    let (vp, policy) = {
                        let mcp = state.mcp.lock().unwrap();
                        (
                            mcp.active_vault_path
                                .clone()
                                .or_else(|| mcp.config.active_vault_path.clone()),
                            McpWritePolicy {
                                allow_write: mcp.config.allow_write,
                                allowed_write_folders: mcp.config.allowed_write_folders.clone(),
                            },
                        )
                    };
                    api_result(mcp::configure_mcp_agent_with_policy(
                        vp.as_deref(),
                        &policy,
                        a.target,
                        a.include_rule,
                    ))
                }
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        "remove_mcp_agent_config" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                target: String,
            }
            match parse_json_body::<Args>(&req.body) {
                Ok(a) => api_result(mcp::remove_mcp_agent_config(a.target)),
                Err(e) => HttpResponse::error("400 Bad Request", e),
            }
        }
        _ => HttpResponse::error("404 Not Found", format!("Unknown API command: {}", cmd)),
    }
}

fn handle_sse_stream(mut stream: TcpStream, state: Arc<ServerState>, req: &HttpRequest) {
    let (auth_required, authenticated, _) = check_request_auth(&state, &req.headers);
    if auth_required && !authenticated {
        let resp = HttpResponse::error("401 Unauthorized", "Authentication required");
        write_http_response(&mut stream, &resp);
        return;
    }

    let _ = stream.set_read_timeout(None);
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let header = concat!(
        "HTTP/1.1 200 OK\r\n",
        "Content-Type: text/event-stream\r\n",
        "Cache-Control: no-cache\r\n",
        "Connection: keep-alive\r\n",
        "X-Accel-Buffering: no\r\n",
        "\r\n",
        ": connected\n\n"
    );
    if stream.write_all(header.as_bytes()).is_err() || stream.flush().is_err() {
        return;
    }

    let (tx, rx) = mpsc::channel::<McpVaultChangedEvent>();
    {
        let mut clients = state.sse_clients.lock().unwrap();
        clients.push(tx);
    }

    loop {
        match rx.recv_timeout(Duration::from_secs(20)) {
            Ok(evt) => {
                let payload = serde_json::to_string(&evt).unwrap_or_else(|_| "{}".into());
                let msg = format!("event: mcp-vault-changed\ndata: {}\n\n", payload);
                if stream.write_all(msg.as_bytes()).is_err() || stream.flush().is_err() {
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if stream.write_all(b": keepalive\n\n").is_err() || stream.flush().is_err() {
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn handle_connection(mut stream: TcpStream, state: Arc<ServerState>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let req = match read_http_request(&mut stream) {
        Ok(Some(r)) => r,
        Ok(None) => return,
        Err(e) => {
            let resp = HttpResponse::error("400 Bad Request", format!("Malformed request: {}", e));
            write_http_response(&mut stream, &resp);
            let _ = stream.shutdown(Shutdown::Both);
            return;
        }
    };

    let clean_path = req.path.split('?').next().unwrap_or(&req.path);
    if clean_path == "/api/events" && req.method == "GET" {
        handle_sse_stream(stream, state, &req);
        return;
    }

    let resp = handle_http_request(&state, &req);
    write_http_response(&mut stream, &resp);
    let _ = stream.shutdown(Shutdown::Both);
}

pub fn run_server(state: Arc<ServerState>) -> Result<(), String> {
    fs::create_dir_all(&state.cfg.data_dir)
        .map_err(|e| format!("Failed to create data directory: {}", e))?;

    let bind_addr = format!("{}:{}", state.cfg.host, state.cfg.port);
    let listener = TcpListener::bind(&bind_addr)
        .map_err(|e| format!("Failed to bind to {}: {}", bind_addr, e))?;

    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let st = Arc::clone(&state);
                thread::spawn(move || {
                    handle_connection(stream, st);
                });
            }
            Err(err) => {
                eprintln!("[markvault-server] accept error: {}", err);
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_env(label: &str) -> (PathBuf, PathBuf, Arc<ServerState>) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!("markvault-srv-{}-{}", label, nanos));
        let data_dir = base.join("config");
        let vault_dir = base.join("vault");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&vault_dir).unwrap();
        fs::write(vault_dir.join("Welcome.md"), "# Hello Server\n").unwrap();

        vaults::register_vault_at(
            &data_dir.join("vaults.json"),
            &vault_dir.to_string_lossy(),
            Some("TestVault"),
            None,
            true,
        )
        .unwrap();

        let mut mcp_cfg = McpConfig::default();
        mcp_cfg.enabled = true;
        mcp_cfg.require_auth = true;
        mcp_cfg.auth_token = "mv_test_token_1234567890abcdef".into();
        mcp_cfg.active_vault_path = Some(vault_dir.to_string_lossy().to_string());
        mcp_cfg.allow_write = true;
        mcp_cfg.allowed_write_folders = vec!["AI-Memory".into()];

        let state = Arc::new(ServerState::new(
            ServerConfig {
                host: "127.0.0.1".into(),
                port: 8787,
                data_dir,
                static_dir: None,
                allow_insecure_remote: false,
            },
            mcp_cfg,
        ));
        (base, vault_dir, state)
    }

    fn post_json(path: &str, body: Value, cookie: Option<&str>) -> HttpRequest {
        let mut headers = HashMap::new();
        headers.insert("content-type".into(), "application/json".into());
        if let Some(c) = cookie {
            headers.insert("cookie".into(), c.into());
        }
        HttpRequest {
            method: "POST".into(),
            path: path.into(),
            headers,
            body: body.to_string().into_bytes(),
        }
    }

    fn encode_base64(bytes: &[u8]) -> String {
        const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let b0 = chunk[0];
            let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
            let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };
            out.push(TABLE[(b0 >> 2) as usize] as char);
            out.push(TABLE[(((b0 & 3) << 4) | (b1 >> 4)) as usize] as char);
            out.push(if chunk.len() > 1 {
                TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char
            } else {
                '='
            });
            out.push(if chunk.len() > 2 {
                TABLE[(b2 & 0x3f) as usize] as char
            } else {
                '='
            });
        }
        out
    }

    #[test]
    fn enforces_argon2_session_cookie_and_serves_vault_api() {
        let (base, vault_dir, state) = make_temp_env("auth");
        security::bootstrap_password_at(&state.security_path(), "super-secret").unwrap();

        // Unauthenticated API call must return 401
        let unauth = handle_http_request(
            &state,
            &post_json(
                "/api/read_note",
                json!({ "vaultPath": vault_dir.to_string_lossy(), "relPath": "Welcome.md" }),
                None,
            ),
        );
        assert_eq!(unauth.status, "401 Unauthorized");

        // Wrong password returns false without cookie
        let bad_login = handle_http_request(
            &state,
            &post_json("/api/auth/login", json!({ "password": "wrong" }), None),
        );
        assert_eq!(bad_login.status, "200 OK");
        assert_eq!(String::from_utf8_lossy(&bad_login.body), "false");
        assert!(bad_login
            .headers
            .iter()
            .all(|(k, _)| !k.eq_ignore_ascii_case("set-cookie")));

        // Valid login issues HttpOnly; SameSite=Strict cookie
        let login = handle_http_request(
            &state,
            &post_json(
                "/api/auth/login",
                json!({ "password": "super-secret" }),
                None,
            ),
        );
        assert_eq!(login.status, "200 OK");
        let set_cookie = login
            .headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("set-cookie"))
            .map(|(_, v)| v.clone())
            .unwrap();
        assert!(set_cookie.contains("HttpOnly"));
        assert!(set_cookie.contains("SameSite=Strict"));
        let cookie_pair = set_cookie.split(';').next().unwrap().to_string();

        // Authenticated API call succeeds
        let note_resp = handle_http_request(
            &state,
            &post_json(
                "/api/read_note",
                json!({ "vaultPath": vault_dir.to_string_lossy(), "relPath": "Welcome.md" }),
                Some(&cookie_pair),
            ),
        );
        assert_eq!(note_resp.status, "200 OK");
        assert!(String::from_utf8_lossy(&note_resp.body).contains("Hello Server"));

        // Logout invalidates the session
        let logout = handle_http_request(
            &state,
            &post_json("/api/auth/logout", json!({}), Some(&cookie_pair)),
        );
        assert_eq!(logout.status, "200 OK");

        let after_logout = handle_http_request(
            &state,
            &post_json(
                "/api/read_note",
                json!({ "vaultPath": vault_dir.to_string_lossy(), "relPath": "Welcome.md" }),
                Some(&cookie_pair),
            ),
        );
        assert_eq!(after_logout.status, "401 Unauthorized");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn browser_backup_download_and_upload_restore_roundtrip() {
        let (base, vault_dir, state) = make_temp_env("backup");
        let restored_dir = base.join("restored");

        let dl = handle_http_request(
            &state,
            &post_json(
                "/api/backup_vault_download",
                json!({
                    "vaultPath": vault_dir.to_string_lossy(),
                    "password": "backup-pass",
                    "includeGit": false,
                    "fileName": "test.mvbackup"
                }),
                None,
            ),
        );
        assert_eq!(dl.status, "200 OK");
        assert!(!dl.body.is_empty());

        let b64 = encode_base64(&dl.body);
        let inspect = handle_http_request(
            &state,
            &post_json(
                "/api/inspect_backup_upload",
                json!({ "fileName": "test.mvbackup", "dataBase64": b64 }),
                None,
            ),
        );
        assert_eq!(inspect.status, "200 OK");
        let inspect_json: Value = serde_json::from_slice(&inspect.body).unwrap();
        assert_eq!(inspect_json["encrypted"], true);
        assert_eq!(inspect_json["format"], "mvbackup");

        let restore = handle_http_request(
            &state,
            &post_json(
                "/api/restore_vault_upload",
                json!({
                    "dataBase64": b64,
                    "destVaultPath": restored_dir.to_string_lossy(),
                    "password": "backup-pass"
                }),
                None,
            ),
        );
        assert_eq!(restore.status, "200 OK");
        assert_eq!(
            fs::read_to_string(restored_dir.join("Welcome.md")).unwrap(),
            "# Hello Server\n"
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn mcp_endpoint_enforces_bearer_token_and_serves_tools() {
        let (base, _vault_dir, state) = make_temp_env("mcp");

        let req_no_auth = post_json(
            "/mcp",
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }),
            None,
        );
        let resp_no_auth = handle_http_request(&state, &req_no_auth);
        assert_eq!(resp_no_auth.status, "401 Unauthorized");

        let mut req_auth = post_json(
            "/mcp",
            json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "read_note", "arguments": { "path": "Welcome.md" } }
            }),
            None,
        );
        req_auth.headers.insert(
            "authorization".into(),
            "Bearer mv_test_token_1234567890abcdef".into(),
        );
        let resp_ok = handle_http_request(&state, &req_auth);
        assert_eq!(resp_ok.status, "200 OK");
        assert!(String::from_utf8_lossy(&resp_ok.body).contains("Hello Server"));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn detects_loopback_hosts_accurately() {
        assert!(is_loopback_host("127.0.0.1"));
        assert!(is_loopback_host("localhost"));
        assert!(is_loopback_host("::1"));
        assert!(!is_loopback_host("0.0.0.0"));
        assert!(!is_loopback_host("100.64.0.1"));
    }
}
