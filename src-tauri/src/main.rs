// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn configure_linux_desktop_identity() {
    // Match `/usr/share/applications/MarkVault.desktop` so GNOME Wayland and XWayland
    // resolve the running window icon in the dock/taskbar.
    glib::set_prgname(Some("MarkVault"));
    glib::set_application_name("MarkVault");
}

#[cfg(target_os = "linux")]
fn configure_linux_appimage_env() {
    // Only adjust environment when running inside an AppImage bundle.
    // Native .rpm/.deb packages use the host's GTK3/WebKitGTK libraries directly.
    if std::env::var_os("APPIMAGE").is_none() {
        return;
    }

    // Ensure host icon/cursor themes remain discoverable inside the AppImage mount.
    let current_xdg = std::env::var("XDG_DATA_DIRS").unwrap_or_default();
    if !current_xdg.contains("/usr/share") {
        let updated = if current_xdg.is_empty() {
            "/usr/local/share:/usr/share".to_string()
        } else {
            format!("{}:/usr/local/share:/usr/share", current_xdg)
        };
        std::env::set_var("XDG_DATA_DIRS", updated);
    }

    // Fallback cursor theme to avoid GTK3 Wayland cursor_theme_name assertion crashes.
    if std::env::var_os("XCURSOR_THEME").is_none() {
        std::env::set_var("XCURSOR_THEME", "Adwaita");
    }

    // Prefer X11/XWayland backend inside Ubuntu-built AppImages when DISPLAY is present,
    // avoiding GTK3 Wayland cursor crashes on newer distros (e.g. Fedora).
    if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
}

fn main() {
    if let Some(exit_code) = markvault_lib::mcp::try_run_stdio_from_args() {
        std::process::exit(exit_code);
    }

    #[cfg(target_os = "linux")]
    {
        configure_linux_appimage_env();
        configure_linux_desktop_identity();
    }

    markvault_lib::run()
}
