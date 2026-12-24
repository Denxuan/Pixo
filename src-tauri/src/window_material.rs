use std::sync::Mutex;

use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{AppHandle, Manager, WebviewWindow};

pub struct WindowMaterial(pub Mutex<&'static str>);

impl Default for WindowMaterial {
    fn default() -> Self {
        Self(Mutex::new("opaque"))
    }
}

pub fn apply_main(window: &WebviewWindow) -> &'static str {
    apply(window, MaterialTarget::Main)
}

pub fn apply_panel(window: &WebviewWindow) -> &'static str {
    apply(window, MaterialTarget::Panel)
}

pub fn clear(window: &WebviewWindow) {
    let _ = window.set_effects(None);
}

pub fn remember(app: &AppHandle, material: &'static str) {
    if let Some(state) = app.try_state::<WindowMaterial>() {
        if let Ok(mut current) = state.0.lock() {
            *current = material;
        }
    }
}

pub fn current(app: &AppHandle) -> &'static str {
    app.try_state::<WindowMaterial>()
        .and_then(|state| state.0.lock().ok().map(|value| *value))
        .unwrap_or("opaque")
}

pub fn set_reduced_transparency(app: &AppHandle, enabled: bool) -> Result<&'static str, String> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok("opaque");
    };
    if enabled {
        clear(&window);
        let dark = window
            .theme()
            .map(|theme| theme == tauri::Theme::Dark)
            .unwrap_or(false);
        let color = if dark {
            tauri::window::Color(18, 18, 20, 255)
        } else {
            tauri::window::Color(235, 235, 239, 255)
        };
        window
            .set_background_color(Some(color))
            .map_err(|error| error.to_string())?;
        remember(app, "opaque");
        if let Some(panel) = app.get_webview_window("clipboard-panel") {
            clear(&panel);
        }
        return Ok("opaque");
    }
    let material = apply_main(&window);
    remember(app, material);
    if material != "opaque" {
        let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
    }
    if let Some(panel) = app.get_webview_window("clipboard-panel") {
        let _ = apply_panel(&panel);
    }
    Ok(material)
}

#[derive(Clone, Copy)]
enum MaterialTarget {
    Main,
    Panel,
}

fn apply(window: &WebviewWindow, target: MaterialTarget) -> &'static str {
    #[cfg(target_os = "macos")]
    {
        let effects = match target {
            MaterialTarget::Main => EffectsBuilder::new()
                .effects([Effect::LiquidGlassRegular, Effect::Sidebar])
                .state(EffectState::FollowsWindowActiveState)
                .build(),
            MaterialTarget::Panel => EffectsBuilder::new()
                .effects([Effect::LiquidGlassRegular, Effect::HudWindow])
                .state(EffectState::FollowsWindowActiveState)
                .build(),
        };
        if window.set_effects(effects).is_ok() {
            return macos_material_name(macos_major_version(), target);
        }
        "opaque"
    }
    #[cfg(target_os = "windows")]
    {
        let _ = target;
        let effects = EffectsBuilder::new().effect(Effect::Mica).build();
        if window.set_effects(effects).is_ok() {
            "mica"
        } else {
            "opaque"
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (window, target);
        "opaque"
    }
}

fn macos_material_name(major: isize, target: MaterialTarget) -> &'static str {
    if major >= 26 {
        "liquidGlass"
    } else if matches!(target, MaterialTarget::Panel) {
        "sidebar"
    } else {
        "sidebar"
    }
}

#[cfg(target_os = "macos")]
fn macos_major_version() -> isize {
    use objc2_foundation::NSProcessInfo;
    NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion
}

#[cfg(test)]
mod tests {
    use super::{MaterialTarget, macos_material_name};

    #[test]
    fn macos_26_reports_liquid_glass() {
        assert_eq!(macos_material_name(26, MaterialTarget::Main), "liquidGlass");
        assert_eq!(
            macos_material_name(27, MaterialTarget::Panel),
            "liquidGlass"
        );
    }

    #[test]
    fn earlier_macos_reports_sidebar() {
        assert_eq!(macos_material_name(15, MaterialTarget::Main), "sidebar");
        assert_eq!(macos_material_name(14, MaterialTarget::Panel), "sidebar");
    }
}
