use std::fs;
use std::path::{Component, Path};

include!(concat!(env!("OUT_DIR"), "/embedded_dist.rs"));

pub fn guess_mime_type(path: &str) -> &'static str {
    let ext = path
        .rsplit('.')
        .next()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "txt" => "text/plain; charset=utf-8",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

pub fn inject_server_runtime_meta(html: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(html);
    let meta_tag = r#"<meta name="markvault-runtime" content="server" />"#;
    if text.contains("markvault-runtime") {
        return html.to_vec();
    }
    if let Some(pos) = text.find("</head>") {
        let mut out = String::with_capacity(text.len() + meta_tag.len() + 1);
        out.push_str(&text[..pos]);
        out.push_str("    ");
        out.push_str(meta_tag);
        out.push('\n');
        out.push_str(&text[pos..]);
        out.into_bytes()
    } else {
        html.to_vec()
    }
}

fn is_safe_static_rel(rel: &str) -> bool {
    let p = Path::new(rel);
    for c in p.components() {
        if !matches!(c, Component::Normal(_)) {
            return false;
        }
    }
    !rel.is_empty()
}

pub fn load_static_asset(
    req_path: &str,
    static_dir: Option<&Path>,
) -> Option<(Vec<u8>, &'static str, bool)> {
    let clean = req_path.split('?').next().unwrap_or(req_path);
    let trimmed = clean.trim_start_matches('/');
    let rel = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    if let Some(dir) = static_dir {
        if is_safe_static_rel(rel) {
            let candidate = dir.join(rel);
            if candidate.is_file() {
                if let Ok(bytes) = fs::read(&candidate) {
                    let mime = guess_mime_type(rel);
                    let final_bytes = if rel == "index.html" {
                        inject_server_runtime_meta(&bytes)
                    } else {
                        bytes
                    };
                    let immutable = rel.starts_with("assets/");
                    return Some((final_bytes, mime, immutable));
                }
            }
        }
        // SPA fallback to index.html for non-file routes
        if !rel.contains('.') {
            let index = dir.join("index.html");
            if let Ok(bytes) = fs::read(&index) {
                return Some((
                    inject_server_runtime_meta(&bytes),
                    "text/html; charset=utf-8",
                    false,
                ));
            }
        }
        return None;
    }

    if let Some(bytes) = get_embedded_asset(rel) {
        let mime = guess_mime_type(rel);
        let final_bytes = if rel == "index.html" {
            inject_server_runtime_meta(bytes)
        } else {
            bytes.to_vec()
        };
        let immutable = rel.starts_with("assets/");
        return Some((final_bytes, mime, immutable));
    }

    // SPA fallback to embedded index.html
    if !rel.contains('.') {
        if let Some(bytes) = get_embedded_asset("index.html") {
            return Some((
                inject_server_runtime_meta(bytes),
                "text/html; charset=utf-8",
                false,
            ));
        }
    }

    None
}
