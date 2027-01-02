mod app_icon;
mod app_update;
mod clipboard;
mod command_list;
mod diagnostics;
mod panel_anchor;
mod permissions;
mod plugin_host;
mod plugin_runtime;
mod plugins;
mod screenshot;
mod semver;
mod shortcut;
mod system_settings;
mod tray;
mod window_drop;
mod window_material;

use tauri::window::Color;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub fn run() {
    plugin_host::run_worker();
    let builder = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("pixorecord", |context, request, responder| {
            if context.webview_label() != "screenshot-recorder" {
                responder.respond(tauri::http::Response::builder().status(403).body(Vec::<u8>::new()).unwrap());
                return;
            }
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(screenshot::preview::serve(request));
            });
        })
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|arg| arg == "--clipboard-panel") {
                shortcut::show_panel(app);
            } else if args.iter().any(|arg| arg == "--screenshot") {
                screenshot::commands::screenshot_open_capture(app.clone());
            } else if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(shortcut::PaletteBinding::default())
        .manage(system_settings::BackgroundMode::default())
        .manage(window_material::WindowMaterial::default())
        .on_window_event(system_settings::hide_on_close)
        .setup(|app| {
            diagnostics::init(app.handle());
            let state = clipboard::initialize(app.handle().clone()).map_err(|error| {
                eprintln!("clipboard init: {error}");
                Box::new(error) as Box<dyn std::error::Error>
            })?;
            app.manage(state);
            if let Ok(screenshot) = screenshot::initialize(app.handle().clone()) {
                app.manage(screenshot);
            } else {
                eprintln!("screenshot init failed");
            }
            plugin_host::load_installed(app.handle());
            #[cfg(target_os = "macos")]
            if let Err(error) = shortcut::prepare_panel(app.handle()) {
                eprintln!("clipboard panel: {error}");
            }
            if let Err(error) = tray::install(app.handle()) {
                eprintln!("clipboard tray: {error}");
            }
            ensure_main_window(app.handle())?;
            if std::env::args().any(|arg| arg == "--clipboard-panel") {
                shortcut::show_panel(app.handle());
                permissions::prepare();
            }
            if std::env::args().any(|arg| arg == "--screenshot") {
                screenshot::commands::screenshot_open_capture(app.handle().clone());
            }
            Ok(())
        });
    let builder = plugins::bind(builder);

    builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) { plugin_host::shutdown(app); }
        });
}

pub(crate) fn ensure_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        window_drop::install(&window);
        return Ok(());
    }
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("pixo")
        .inner_size(1440.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .background_color(window_canvas());
    #[cfg(target_os = "macos")]
    let builder = builder
        .transparent(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 18.0))
        .background_color(Color(0, 0, 0, 0));
    #[cfg(target_os = "windows")]
    let builder = builder
        .transparent(true)
        .background_color(Color(0, 0, 0, 0));
    let window = builder.build()?;
    let material = window_material::apply_main(&window);
    window_material::remember(app, material);
    if material == "opaque" {
        let _ = window.set_background_color(Some(window_canvas()));
    }
    window_drop::install(&window);
    Ok(())
}

fn window_canvas() -> Color {
    if startup_dark() {
        Color(18, 18, 20, 255)
    } else {
        Color(235, 235, 239, 255)
    }
}

#[cfg(target_os = "macos")]
fn startup_dark() -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;

    let Some(marker) = MainThreadMarker::new() else {
        return false;
    };
    NSApplication::sharedApplication(marker)
        .effectiveAppearance()
        .name()
        .to_string()
        .to_ascii_lowercase()
        .contains("dark")
}

#[cfg(target_os = "windows")]
fn startup_dark() -> bool {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};
    use windows::core::w;

    let mut value = 1u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut value).cast()),
            Some(&mut size),
        )
    };
    status.is_ok() && value == 0
}

#[cfg(target_os = "linux")]
fn startup_dark() -> bool {
    if std::env::var("GTK_THEME")
        .ok()
        .is_some_and(|theme| theme.to_ascii_lowercase().contains("dark"))
    {
        return true;
    }
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join(".config"))
        });
    let Some(config) = config else {
        return false;
    };
    for relative in ["gtk-4.0/settings.ini", "gtk-3.0/settings.ini", "kdeglobals"] {
        let Ok(text) = std::fs::read_to_string(config.join(relative)) else {
            continue;
        };
        if config_prefers_dark(&text) {
            return true;
        }
    }
    false
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn startup_dark() -> bool {
    false
}

#[cfg(any(test, target_os = "linux"))]
fn config_prefers_dark(text: &str) -> bool {
    let mut settings = false;
    for raw in text.lines() {
        let line = raw.trim();
        if let Some(name) = line
            .strip_prefix('[')
            .and_then(|line| line.strip_suffix(']'))
        {
            settings =
                name.eq_ignore_ascii_case("Settings") || name.eq_ignore_ascii_case("General");
            continue;
        }
        if !settings {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        if key == "gtk-application-prefer-dark-theme"
            && (value == "1" || value.eq_ignore_ascii_case("true"))
        {
            return true;
        }
        if key == "gtk-theme-name" && value.to_ascii_lowercase().contains("dark") {
            return true;
        }
        if key == "ColorScheme" && value.to_ascii_lowercase().contains("dark") {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::config_prefers_dark;

    #[test]
    fn gtk_and_kde_dark_settings_are_recognized() {
        assert!(config_prefers_dark(
            "[Settings]\ngtk-application-prefer-dark-theme=1\n"
        ));
        assert!(config_prefers_dark(
            "[Settings]\ngtk-theme-name=Adwaita-dark\n"
        ));
        assert!(config_prefers_dark("[General]\nColorScheme=BreezeDark\n"));
        assert!(!config_prefers_dark(
            "[Settings]\ngtk-application-prefer-dark-theme=0\n"
        ));
        assert!(!config_prefers_dark(
            "dark theme mentioned outside a setting\n"
        ));
    }
}
