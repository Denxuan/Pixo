#[tauri::command]
pub fn set_app_icon(window: tauri::WebviewWindow, dark: bool) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("invalid_window");
    }
    #[cfg(target_os = "macos")]
    {
        use objc2::{AnyThread, MainThreadMarker};
        use objc2_app_kit::{NSApplication, NSImage};
        use objc2_foundation::NSData;

        let marker = MainThreadMarker::new().ok_or("main_thread_required")?;
        let bytes: &[u8] = if dark {
            include_bytes!("../app-icon.png")
        } else {
            include_bytes!("../app-icon-light.png")
        };
        let icon = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(bytes))
            .ok_or("invalid_icon")?;
        // Synchronous Tauri commands run on the main thread, checked above.
        unsafe { NSApplication::sharedApplication(marker).setApplicationIconImage(Some(&icon)) };
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let bytes: &[u8] = if dark {
            include_bytes!("../../public/pixo-icon.png")
        } else {
            include_bytes!("../../public/pixo-icon-light.png")
        };
        let rgba = image::load_from_memory(bytes)
            .map_err(|_| "invalid_icon")?
            .into_rgba8();
        let (width, height) = rgba.dimensions();
        window
            .set_icon(tauri::image::Image::new_owned(
                rgba.into_raw(),
                width,
                height,
            ))
            .map_err(|_| "set_icon_failed")
    }
}
