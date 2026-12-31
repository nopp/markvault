use std::collections::{BTreeSet, HashMap};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri::window::{Effect, EffectState, EffectsBuilder};

struct TerminalSession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, TerminalSession>>>,
    next_id: AtomicU64,
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
        }
    }

    pub fn kill_all(&self) {
        if let Ok(mut map) = self.sessions.lock() {
            for (_, mut session) in map.drain() {
                let _ = session.child.kill();
            }
        }
    }
}

impl Drop for TerminalManager {
    fn drop(&mut self) {
        self.kill_all();
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnTerminalResult {
    pub session_id: String,
    pub shell: String,
    pub cwd: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalDataEvent {
    session_id: String,
    data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExitEvent {
    session_id: String,
    exit_code: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalEnvironmentInfo {
    pub default_shell: String,
    pub home_dir: String,
    pub vibrancy_supported: bool,
    pub platform: String,
}

fn resolve_default_shell() -> String {
    #[cfg(target_os = "windows")]
    {
        if let Ok(comspec) = std::env::var("COMSPEC") {
            if !comspec.trim().is_empty() {
                // Prefer PowerShell if available
                if Path::new(r"C:\Program Files\PowerShell\7\pwsh.exe").exists() {
                    return r"C:\Program Files\PowerShell\7\pwsh.exe".to_string();
                }
                if Path::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe").exists() {
                    return r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".to_string();
                }
                return comspec;
            }
        }
        "powershell.exe".to_string()
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(shell) = std::env::var("SHELL") {
            let trimmed = shell.trim();
            if !trimmed.is_empty() && Path::new(trimmed).exists() {
                return trimmed.to_string();
            }
        }
        #[cfg(target_os = "macos")]
        {
            if Path::new("/bin/zsh").exists() {
                return "/bin/zsh".to_string();
            }
        }
        if Path::new("/bin/bash").exists() {
            return "/bin/bash".to_string();
        }
        "/bin/sh".to_string()
    }
}

fn resolve_cwd(requested: Option<String>) -> PathBuf {
    if let Some(dir) = requested {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_dir() {
                return candidate;
            }
        }
    }
    if let Some(home) = dirs::home_dir() {
        if home.is_dir() {
            return home;
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// Decodes valid UTF-8 from `pending`, retaining any incomplete trailing
/// multi-byte sequence (1-3 bytes) for the next read chunk.
fn drain_utf8_chunk(pending: &mut Vec<u8>) -> String {
    match std::str::from_utf8(pending) {
        Ok(valid) => {
            let out = valid.to_string();
            pending.clear();
            out
        }
        Err(err) => {
            let valid_up_to = err.valid_up_to();
            let mut out = String::new();
            if valid_up_to > 0 {
                out.push_str(std::str::from_utf8(&pending[..valid_up_to]).unwrap_or_default());
            }
            if let Some(error_len) = err.error_len() {
                // Invalid byte sequence: emit replacement and advance past it
                out.push('\u{FFFD}');
                let remaining = pending.split_off(valid_up_to + error_len);
                *pending = remaining;
                if !pending.is_empty() {
                    out.push_str(&drain_utf8_chunk(pending));
                }
            } else {
                // Incomplete multi-byte UTF-8 sequence at the end: keep it for next chunk
                let remaining = pending.split_off(valid_up_to);
                *pending = remaining;
            }
            out
        }
    }
}

#[tauri::command]
pub fn get_terminal_env_info() -> TerminalEnvironmentInfo {
    let default_shell = resolve_default_shell();
    let home_dir = dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| ".".to_string());

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let vibrancy_supported = true;
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let vibrancy_supported = false;

    TerminalEnvironmentInfo {
        default_shell,
        home_dir,
        vibrancy_supported,
        platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
pub fn terminal_spawn(
    app: AppHandle,
    state: State<'_, TerminalManager>,
    cwd: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
    shell: Option<String>,
    initial_command: Option<String>,
    vault_path: Option<String>,
) -> Result<SpawnTerminalResult, String> {
    let pty_system = native_pty_system();
    let cols = cols.unwrap_or(100).clamp(10, 600);
    let rows = rows.unwrap_or(30).clamp(4, 300);

    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to allocate PTY: {}", e))?;

    let resolved_shell = shell
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(resolve_default_shell);

    let resolved_cwd = resolve_cwd(cwd);
    let cwd_str = resolved_cwd.to_string_lossy().to_string();

    let mut cmd = CommandBuilder::new(&resolved_shell);
    cmd.cwd(&resolved_cwd);

    // On Unix, start interactive login shells so user PATH (Homebrew, nvm, mise,
    // Claude Code, Codex, etc.) is loaded even when launched from Finder/Dock.
    #[cfg(not(target_os = "windows"))]
    {
        let shell_name = Path::new(&resolved_shell)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        if matches!(shell_name, "zsh" | "bash" | "fish" | "ksh") {
            cmd.arg("-l");
        }
    }

    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "MarkVault");
    cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
    if std::env::var("LANG").is_err() {
        cmd.env("LANG", "en_US.UTF-8");
    }
    if let Some(vp) = vault_path.filter(|v| !v.trim().is_empty()) {
        cmd.env("MARKVAULT_VAULT_PATH", vp);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn shell '{}': {}", resolved_shell, e))?;

    // Drop slave handle in parent so EOF propagates cleanly when child exits
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to open PTY reader: {}", e))?;

    let mut writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to open PTY writer: {}", e))?;

    if let Some(init_cmd) = initial_command {
        let trimmed = init_cmd.trim();
        if !trimmed.is_empty() {
            let line = format!("{}\r", trimmed);
            let _ = writer.write_all(line.as_bytes());
            let _ = writer.flush();
        }
    }

    let id_num = state.next_id.fetch_add(1, Ordering::Relaxed);
    let session_id = format!("term-{}", id_num);

    {
        let mut sessions = state
            .sessions
            .lock()
            .map_err(|_| "Terminal state lock poisoned".to_string())?;
        sessions.insert(
            session_id.clone(),
            TerminalSession {
                master: pair.master,
                writer,
                child,
            },
        );
    }

    let sessions_arc = Arc::clone(&state.sessions);
    let emit_session_id = session_id.clone();

    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending: Vec<u8> = Vec::with_capacity(8192);

        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let chunk = drain_utf8_chunk(&mut pending);
                    if !chunk.is_empty() {
                        let _ = app.emit(
                            "terminal:data",
                            TerminalDataEvent {
                                session_id: emit_session_id.clone(),
                                data: chunk,
                            },
                        );
                    }
                }
                Err(_) => break,
            }
        }

        if !pending.is_empty() {
            let leftover = String::from_utf8_lossy(&pending).to_string();
            if !leftover.is_empty() {
                let _ = app.emit(
                    "terminal:data",
                    TerminalDataEvent {
                        session_id: emit_session_id.clone(),
                        data: leftover,
                    },
                );
            }
        }

        let exit_code = if let Ok(mut map) = sessions_arc.lock() {
            if let Some(mut session) = map.remove(&emit_session_id) {
                session
                    .child
                    .try_wait()
                    .ok()
                    .flatten()
                    .map(|status| status.exit_code())
            } else {
                None
            }
        } else {
            None
        };

        let _ = app.emit(
            "terminal:exit",
            TerminalExitEvent {
                session_id: emit_session_id,
                exit_code,
            },
        );
    });

    Ok(SpawnTerminalResult {
        session_id,
        shell: resolved_shell,
        cwd: cwd_str,
    })
}

#[tauri::command]
pub fn terminal_write(
    state: State<'_, TerminalManager>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "Terminal state lock poisoned".to_string())?;
    let session = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Terminal session '{}' not found", session_id))?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed to write to terminal: {}", e))?;
    session
        .writer
        .flush()
        .map_err(|e| format!("Failed to flush terminal: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, TerminalManager>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state
        .sessions
        .lock()
        .map_err(|_| "Terminal state lock poisoned".to_string())?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| format!("Terminal session '{}' not found", session_id))?;
    session
        .master
        .resize(PtySize {
            rows: rows.clamp(2, 300),
            cols: cols.clamp(4, 600),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to resize terminal: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn terminal_kill(
    state: State<'_, TerminalManager>,
    session_id: String,
) -> Result<(), String> {
    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "Terminal state lock poisoned".to_string())?;
    if let Some(mut session) = sessions.remove(&session_id) {
        let _ = session.child.kill();
    }
    Ok(())
}

#[tauri::command]
pub fn set_window_vibrancy(app: AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        if let Some(window) = app.get_webview_window("main") {
            if enabled {
                let effects = EffectsBuilder::new()
                    .effect(Effect::HudWindow)
                    .state(EffectState::Active)
                    .build();
                window
                    .set_effects(Some(effects))
                    .map_err(|e| format!("Failed to enable vibrancy: {}", e))?;
            } else {
                window
                    .set_effects(None)
                    .map_err(|e| format!("Failed to clear vibrancy: {}", e))?;
            }
            return Ok(true);
        }
        return Ok(false);
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(window) = app.get_webview_window("main") {
            if enabled {
                let effects = EffectsBuilder::new()
                    .effect(Effect::Acrylic)
                    .build();
                window
                    .set_effects(Some(effects))
                    .map_err(|e| format!("Failed to enable acrylic vibrancy: {}", e))?;
            } else {
                window
                    .set_effects(None)
                    .map_err(|e| format!("Failed to clear vibrancy: {}", e))?;
            }
            return Ok(true);
        }
        return Ok(false);
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (app, enabled);
        Ok(false)
    }
}

fn looks_like_monospace_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("mono")
        || lower.contains("nerd font")
        || lower.contains("code")
        || lower.contains("console")
        || lower.contains("consolas")
        || lower.contains("courier")
        || lower.contains("menlo")
        || lower.contains("monaco")
        || lower.contains("meslo")
        || lower.contains("hack")
        || lower.contains("iosevka")
        || lower.contains("inconsolata")
        || lower.contains("cascadia")
        || lower.contains("jetbrains")
        || lower.contains("fira")
        || lower.contains("geist")
        || lower.contains("victor")
        || lower.contains("berkeley")
        || lower.contains("maple")
        || lower.contains("commit")
        || lower.contains("fantasque")
        || lower.contains("terminess")
        || lower.contains("ubuntu mono")
        || lower.contains("dejavu sans mono")
        || lower.contains("liberation mono")
}

fn extract_font_families_from_file(path: &Path, out: &mut BTreeSet<String>) {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "ttf" | "otf" | "ttc") {
        return;
    }

    // Skip huge CJK/emoji font files (> 12 MB) to keep scanning instant
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > 12 * 1024 * 1024 {
            return;
        }
    }

    let Ok(bytes) = std::fs::read(path) else {
        return;
    };

    let face_count = ttf_parser::fonts_in_collection(&bytes).unwrap_or(1).min(8);
    for idx in 0..face_count {
        let Ok(face) = ttf_parser::Face::parse(&bytes, idx) else {
            continue;
        };

        let mut family: Option<String> = None;
        let mut typographic_family: Option<String> = None;

        for name in face.names() {
            if !name.is_unicode() {
                continue;
            }
            if name.name_id == ttf_parser::name_id::TYPOGRAPHIC_FAMILY && typographic_family.is_none()
            {
                if let Some(s) = name.to_string() {
                    let trimmed = s.trim().to_string();
                    if !trimmed.is_empty() && !trimmed.starts_with('.') {
                        typographic_family = Some(trimmed);
                    }
                }
            } else if name.name_id == ttf_parser::name_id::FAMILY && family.is_none() {
                if let Some(s) = name.to_string() {
                    let trimmed = s.trim().to_string();
                    if !trimmed.is_empty() && !trimmed.starts_with('.') {
                        family = Some(trimmed);
                    }
                }
            }
        }

        let Some(chosen) = typographic_family.or(family) else {
            continue;
        };

        // Ignore proportional "Nerd Font Propo" variants, symbol/emoji/braille, or internal hidden fonts
        let lower = chosen.to_ascii_lowercase();
        if lower.contains("propo")
            || lower.contains("emoji")
            || lower.contains("braille")
            || lower.contains("symbol")
            || lower.contains("lastresort")
            || lower.contains("wingdings")
            || lower.contains("webdings")
            || lower.contains("zapf dingbats")
            || chosen.starts_with("STIX")
        {
            continue;
        }

        if face.is_monospaced() || looks_like_monospace_name(&chosen) {
            out.insert(chosen);
        }
    }
}

fn scan_font_dir(dir: &Path, depth: usize, out: &mut BTreeSet<String>) {
    if depth > 4 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            scan_font_dir(&path, depth + 1, out);
        } else {
            extract_font_families_from_file(&path, out);
        }
    }
}

static CACHED_MONOSPACE_FONTS: OnceLock<Vec<String>> = OnceLock::new();

fn scan_monospace_fonts_sync() -> Vec<String> {
    let mut found = BTreeSet::new();
    let mut dirs_to_scan: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "macos")]
    {
        dirs_to_scan.push(PathBuf::from("/System/Library/Fonts"));
        dirs_to_scan.push(PathBuf::from("/Library/Fonts"));
        if let Some(home) = dirs::home_dir() {
            dirs_to_scan.push(home.join("Library/Fonts"));
        }
        // Built-in macOS monospace fonts (SF Mono uses CSS ui-monospace in WebKit)
        found.insert("SF Mono".to_string());
        found.insert("Menlo".to_string());
        found.insert("Monaco".to_string());
        found.insert("Courier New".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        dirs_to_scan.push(PathBuf::from("/usr/share/fonts"));
        dirs_to_scan.push(PathBuf::from("/usr/local/share/fonts"));
        if let Some(home) = dirs::home_dir() {
            dirs_to_scan.push(home.join(".local/share/fonts"));
            dirs_to_scan.push(home.join(".fonts"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        dirs_to_scan.push(PathBuf::from(r"C:\Windows\Fonts"));
        if let Some(local) = dirs::data_local_dir() {
            dirs_to_scan.push(local.join(r"Microsoft\Windows\Fonts"));
        }
        found.insert("Consolas".to_string());
        found.insert("Courier New".to_string());
    }

    for dir in dirs_to_scan {
        scan_font_dir(&dir, 0, &mut found);
    }

    found.into_iter().collect()
}

#[tauri::command]
pub async fn list_monospace_fonts() -> Vec<String> {
    if let Some(cached) = CACHED_MONOSPACE_FONTS.get() {
        return cached.clone();
    }
    tauri::async_runtime::spawn_blocking(|| {
        CACHED_MONOSPACE_FONTS
            .get_or_init(scan_monospace_fonts_sync)
            .clone()
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::drain_utf8_chunk;

    #[test]
    fn preserves_incomplete_multibyte_utf8_across_chunks() {
        // "Olá 🚀" split right in the middle of the 4-byte rocket emoji
        let full = "Olá 🚀".as_bytes();
        let split_at = full.len() - 2;

        let mut pending = full[..split_at].to_vec();
        let first = drain_utf8_chunk(&mut pending);
        assert_eq!(first, "Olá ");
        assert_eq!(pending.len(), 2);

        pending.extend_from_slice(&full[split_at..]);
        let second = drain_utf8_chunk(&mut pending);
        assert_eq!(second, "🚀");
        assert!(pending.is_empty());
    }
}
