use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = entries.filter_map(|e| e.ok()).collect();
    items.sort_by_key(|e| e.file_name());
    for entry in items {
        let path = entry.path();
        if path.is_dir() {
            collect_files(root, &path, out);
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let posix = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().to_string())
                    .collect::<Vec<_>>()
                    .join("/");
                out.push((posix, path));
            }
        }
    }
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let dist_dir = manifest_dir.join("..").join("..").join("dist");
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let dest = out_dir.join("embedded_dist.rs");

    println!("cargo:rerun-if-changed={}", dist_dir.display());

    let mut files = Vec::new();
    if dist_dir.is_dir() {
        collect_files(&dist_dir, &dist_dir, &mut files);
        for (_, full) in &files {
            println!("cargo:rerun-if-changed={}", full.display());
        }
    } else {
        println!(
            "cargo:warning=dist/ directory not found at {}. Run `npm run build` before building markvault-server to embed the Web UI.",
            dist_dir.display()
        );
    }

    let mut f = fs::File::create(&dest).expect("Failed to create embedded_dist.rs");
    writeln!(f, "pub fn get_embedded_asset(path: &str) -> Option<&'static [u8]> {{").unwrap();
    writeln!(f, "    match path {{").unwrap();
    for (rel, full) in &files {
        let abs = fs::canonicalize(full).unwrap_or_else(|_| full.clone());
        let abs_str = abs.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        let rel_str = rel.replace('\\', "\\\\").replace('"', "\\\"");
        writeln!(
            f,
            "        \"{}\" => Some(include_bytes!(\"{}\")),",
            rel_str, abs_str
        )
        .unwrap();
    }
    writeln!(f, "        _ => None,").unwrap();
    writeln!(f, "    }}").unwrap();
    writeln!(f, "}}").unwrap();
    writeln!(f, "pub const EMBEDDED_ASSET_COUNT: usize = {};", files.len()).unwrap();
}
