mod assets;
mod server;

use markvault_core::mcp::{self, McpConfig};
use markvault_core::security;
use markvault_core::vaults;
use server::{is_loopback_host, ServerConfig, ServerState, SERVER_VERSION};
use std::env;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

fn default_data_dir() -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = env::var_os("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("com.markvault.desktop");
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = env::var_os("APPDATA") {
            return PathBuf::from(appdata).join("com.markvault.desktop");
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = env::var_os("XDG_CONFIG_HOME") {
            return PathBuf::from(xdg).join("com.markvault.desktop");
        }
        if let Some(home) = env::var_os("HOME") {
            return PathBuf::from(home)
                .join(".config")
                .join("com.markvault.desktop");
        }
    }
    PathBuf::from(".markvault")
}

fn env_bool(key: &str) -> Option<bool> {
    env::var(key).ok().map(|v| {
        matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}

fn print_help() {
    println!(
        r#"MarkVault Headless Self-Hosted Web & MCP Server v{version}

USAGE:
  markvault-server [OPTIONS]

OPTIONS:
  --vault <path>                 Path to a vault folder (repeatable for multiple vaults)
                                 [env: MARKVAULT_VAULT_PATH (comma-separated supported)]
  --host <addr>                  Bind address (default: 127.0.0.1) [env: MARKVAULT_HOST]
  --port <port>                  TCP port (default: 8787) [env: MARKVAULT_PORT]
  --data-dir <dir>               Config directory for vaults.json, security.json, mcp.json
                                 [env: MARKVAULT_DATA_DIR]
  --password <pwd>               Bootstrap/update Argon2id login password (required when
                                 binding beyond 127.0.0.1) [env: MARKVAULT_PASSWORD]
  --mcp-enabled / --mcp-disabled Enable or disable /mcp endpoint (default: enabled)
                                 [env: MARKVAULT_MCP_ENABLED]
  --mcp-token <token>            Set Bearer token for /mcp [env: MARKVAULT_MCP_TOKEN]
  --mcp-allow-write              Enable opt-in MCP write tools (no delete)
                                 [env: MARKVAULT_MCP_ALLOW_WRITE]
  --mcp-write-folders <a,b>      Restrict MCP writes to specific folders (comma-separated)
                                 [env: MARKVAULT_MCP_WRITE_FOLDERS]
  --static-dir <dir>             Serve Web UI assets from a directory instead of embedded dist/
                                 [env: MARKVAULT_STATIC_DIR]
  --allow-insecure-remote        Allow binding beyond 127.0.0.1 without a password (not recommended)
                                 [env: MARKVAULT_ALLOW_INSECURE_REMOTE]
  -v, --version                  Print version and exit
  -h, --help                     Print help and exit

EXAMPLES:
  markvault-server --vault /data/vault
  markvault-server --vault /data/personal --vault /data/work --host 0.0.0.0 --port 8787 --password "strong-pass"
"#,
        version = SERVER_VERSION
    );
}

fn main() {
    let args: Vec<String> = env::args().collect();

    let mut host = env::var("MARKVAULT_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
    let mut port: u16 = env::var("MARKVAULT_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8787);
    let mut data_dir = env::var("MARKVAULT_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| default_data_dir());
    let mut static_dir = env::var("MARKVAULT_STATIC_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut vault_paths: Vec<String> = env::var("MARKVAULT_VAULT_PATH")
        .ok()
        .map(|raw| {
            raw.split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let mut password = env::var("MARKVAULT_PASSWORD")
        .ok()
        .filter(|s| !s.trim().is_empty());
    let mut mcp_enabled_override = env_bool("MARKVAULT_MCP_ENABLED");
    let mut mcp_token_override = env::var("MARKVAULT_MCP_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty());
    let mut mcp_allow_write_override = env_bool("MARKVAULT_MCP_ALLOW_WRITE");
    let mut mcp_write_folders_override: Option<Vec<String>> = env::var("MARKVAULT_MCP_WRITE_FOLDERS")
        .ok()
        .map(|raw| {
            raw.split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        });
    let mut allow_insecure_remote = env_bool("MARKVAULT_ALLOW_INSECURE_REMOTE").unwrap_or(false);

    let mut i = 1;
    while i < args.len() {
        let arg = args[i].as_str();
        match arg {
            "-h" | "--help" => {
                print_help();
                return;
            }
            "-v" | "--version" => {
                println!("markvault-server {}", SERVER_VERSION);
                return;
            }
            "--vault" => {
                if let Some(val) = args.get(i + 1) {
                    vault_paths.push(val.clone());
                    i += 2;
                    continue;
                }
            }
            "--host" => {
                if let Some(val) = args.get(i + 1) {
                    host = val.clone();
                    i += 2;
                    continue;
                }
            }
            "--port" => {
                if let Some(val) = args.get(i + 1) {
                    port = val.parse().unwrap_or_else(|_| {
                        eprintln!("error: invalid --port value '{}'", val);
                        std::process::exit(2);
                    });
                    i += 2;
                    continue;
                }
            }
            "--data-dir" => {
                if let Some(val) = args.get(i + 1) {
                    data_dir = PathBuf::from(val);
                    i += 2;
                    continue;
                }
            }
            "--static-dir" => {
                if let Some(val) = args.get(i + 1) {
                    static_dir = Some(PathBuf::from(val));
                    i += 2;
                    continue;
                }
            }
            "--password" => {
                if let Some(val) = args.get(i + 1) {
                    password = Some(val.clone());
                    i += 2;
                    continue;
                }
            }
            "--mcp-enabled" => {
                mcp_enabled_override = Some(true);
                i += 1;
                continue;
            }
            "--mcp-disabled" => {
                mcp_enabled_override = Some(false);
                i += 1;
                continue;
            }
            "--mcp-token" => {
                if let Some(val) = args.get(i + 1) {
                    mcp_token_override = Some(val.clone());
                    i += 2;
                    continue;
                }
            }
            "--mcp-allow-write" => {
                mcp_allow_write_override = Some(true);
                i += 1;
                continue;
            }
            "--mcp-write-folders" => {
                if let Some(val) = args.get(i + 1) {
                    mcp_write_folders_override = Some(
                        val.split(',')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect(),
                    );
                    i += 2;
                    continue;
                }
            }
            "--allow-insecure-remote" => {
                allow_insecure_remote = true;
                i += 1;
                continue;
            }
            other => {
                if let Some(v) = other.strip_prefix("--vault=") {
                    vault_paths.push(v.to_string());
                } else if let Some(v) = other.strip_prefix("--host=") {
                    host = v.to_string();
                } else if let Some(v) = other.strip_prefix("--port=") {
                    port = v.parse().unwrap_or(8787);
                } else if let Some(v) = other.strip_prefix("--data-dir=") {
                    data_dir = PathBuf::from(v);
                } else if let Some(v) = other.strip_prefix("--password=") {
                    password = Some(v.to_string());
                } else if let Some(v) = other.strip_prefix("--mcp-token=") {
                    mcp_token_override = Some(v.to_string());
                } else if let Some(v) = other.strip_prefix("--mcp-write-folders=") {
                    mcp_write_folders_override = Some(
                        v.split(',')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect(),
                    );
                } else if let Some(v) = other.strip_prefix("--static-dir=") {
                    static_dir = Some(PathBuf::from(v));
                } else {
                    eprintln!("error: unknown option '{}' (use --help)", other);
                    std::process::exit(2);
                }
            }
        }
        i += 1;
    }

    if let Err(e) = fs::create_dir_all(&data_dir) {
        eprintln!("error: failed to create data dir {}: {}", data_dir.display(), e);
        std::process::exit(1);
    }

    let security_path = data_dir.join("security.json");
    let vaults_path = data_dir.join("vaults.json");
    let mcp_path = data_dir.join("mcp.json");

    // Bootstrap Argon2id password if provided via --password / MARKVAULT_PASSWORD
    if let Some(ref pwd) = password {
        if let Err(e) = security::bootstrap_password_at(&security_path, pwd) {
            eprintln!("error: {}", e);
            std::process::exit(1);
        }
    }

    let lock_status = security::get_lock_status_at(&security_path).unwrap_or(security::LockStatus {
        enabled: false,
        auto_lock_minutes: 0,
    });

    if !is_loopback_host(&host) && !lock_status.enabled && !allow_insecure_remote {
        eprintln!(
            "error: refusing to bind to non-loopback address '{}' without password authentication.\n\
             Set a password via --password <pwd> or MARKVAULT_PASSWORD=<pwd> (min 4 chars),\n\
             or bind to 127.0.0.1 behind a local reverse proxy.",
            host
        );
        std::process::exit(1);
    }

    // Register any vaults provided via --vault / MARKVAULT_VAULT_PATH
    let mut active_vault_path: Option<String> = None;
    for (idx, vp) in vault_paths.iter().enumerate() {
        let p = PathBuf::from(vp);
        if !p.exists() {
            let _ = fs::create_dir_all(&p);
        }
        match vaults::register_vault_at(&vaults_path, vp, None, None, idx == 0) {
            Ok(st) => {
                if idx == 0 {
                    active_vault_path = st
                        .active_vault_id
                        .as_deref()
                        .and_then(|id| st.vaults.iter().find(|v| v.id == id))
                        .map(|v| v.path.clone());
                }
            }
            Err(e) => {
                eprintln!("warning: could not register vault '{}': {}", vp, e);
            }
        }
    }

    if active_vault_path.is_none() {
        if let Ok(st) = vaults::list_vaults_at(&vaults_path) {
            active_vault_path = st
                .active_vault_id
                .as_deref()
                .and_then(|id| st.vaults.iter().find(|v| v.id == id))
                .map(|v| v.path.clone());
        }
    }

    // Load or initialize MCP config
    let mut mcp_cfg = mcp::load_config(&mcp_path).unwrap_or_else(|_| {
        let mut d = McpConfig::default();
        d.enabled = true;
        d
    });
    if !mcp_path.exists() {
        mcp_cfg.enabled = true;
    }
    mcp_cfg.port = port;
    if let Some(enabled) = mcp_enabled_override {
        mcp_cfg.enabled = enabled;
    }
    if let Some(tok) = mcp_token_override {
        mcp_cfg.auth_token = tok;
        mcp_cfg.require_auth = true;
    }
    if let Some(aw) = mcp_allow_write_override {
        mcp_cfg.allow_write = aw;
    }
    if let Some(folders) = mcp_write_folders_override {
        match mcp::normalize_write_folders(&folders) {
            Ok(clean) => mcp_cfg.allowed_write_folders = clean,
            Err(e) => {
                eprintln!("error: {}", e);
                std::process::exit(1);
            }
        }
    }
    if active_vault_path.is_some() {
        mcp_cfg.active_vault_path = active_vault_path.clone();
    }
    let _ = mcp::save_config(&mcp_path, &mcp_cfg);

    let display_host = if host == "0.0.0.0" {
        "127.0.0.1"
    } else {
        host.as_str()
    };

    println!("MarkVault Server v{}", SERVER_VERSION);
    println!("  Web UI:    http://{}:{}/", display_host, port);
    if mcp_cfg.enabled {
        println!(
            "  MCP:       http://{}:{}/mcp (auth: {}, write: {})",
            display_host,
            port,
            if mcp_cfg.require_auth { "Bearer token" } else { "open" },
            if mcp_cfg.allow_write { "enabled (no delete)" } else { "read-only" }
        );
    } else {
        println!("  MCP:       disabled");
    }
    println!(
        "  Auth:      {}",
        if lock_status.enabled {
            "Argon2id password + HttpOnly session cookie"
        } else {
            "disabled (loopback only)"
        }
    );
    println!("  Data dir:  {}", data_dir.display());
    if let Some(ref vp) = active_vault_path {
        println!("  Vault:     {}", vp);
    }
    println!(
        "  Frontend:  {}",
        if let Some(ref dir) = static_dir {
            format!("static dir ({})", dir.display())
        } else {
            format!("embedded ({} files)", assets::EMBEDDED_ASSET_COUNT)
        }
    );

    let state = Arc::new(ServerState::new(
        ServerConfig {
            host,
            port,
            data_dir,
            static_dir,
            allow_insecure_remote,
        },
        mcp_cfg,
    ));

    if let Err(e) = server::run_server(state) {
        eprintln!("error: {}", e);
        std::process::exit(1);
    }
}
