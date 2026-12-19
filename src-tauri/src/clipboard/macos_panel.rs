//! Convert the Tauri clipboard window into a Maccy-style nonactivating panel.
//!
//! Tao creates a `TaoWindow`. Industry clipboard panels are `NSPanel`s created
//! with `nonactivatingPanel`, so the previous app stays frontmost and Command-V
//! lands in the field that summoned the panel. `NSPanel` matches `NSWindow`,
//! and the Tao window is a few bytes larger, so the existing object can be
//! reclassed in place.

use objc2::runtime::{AnyClass, AnyObject};
use objc2::{ClassType, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{NSEvent, NSEventType, NSPanel, NSWindow, NSWindowStyleMask};
use objc2_foundation::NSObject;
use tauri::WebviewWindow;

define_class!(
    #[unsafe(super(NSPanel, NSWindow, objc2_app_kit::NSResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "PixoClipboardPanel"]
    struct ClipboardPanel;

    impl ClipboardPanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key_window(&self) -> bool {
            true
        }

        #[unsafe(method(canBecomeMainWindow))]
        fn can_become_main_window(&self) -> bool {
            false
        }

        #[unsafe(method(_isNonactivatingPanel))]
        fn is_nonactivating_panel(&self) -> bool {
            true
        }

        #[unsafe(method(sendEvent:))]
        fn send_event(&self, event: &NSEvent) {
            // Tao starts a background drag here. The class swap would otherwise
            // drop that override and the panel header could no longer move.
            if event.r#type() == NSEventType::LeftMouseDown && self.isMovableByWindowBackground() {
                self.performWindowDragWithEvent(event);
            }
            unsafe {
                let _: () = msg_send![super(self), sendEvent: event];
            }
        }

        #[unsafe(method(setStyleMask:))]
        fn set_style_mask(&self, mask: NSWindowStyleMask) {
            let mask = mask | NSWindowStyleMask::NonactivatingPanel;
            unsafe {
                let _: () = msg_send![super(self), setStyleMask: mask];
            }
            prevent_activation(self, true);
        }
    }
);

pub fn prepare(window: &WebviewWindow) {
    let Some(ns_window) = retained_window(window) else {
        return;
    };
    convert(&ns_window);
    configure(&ns_window);
}

fn convert(ns_window: &NSWindow) {
    let object = unsafe { &*(std::ptr::from_ref::<NSWindow>(ns_window).cast::<AnyObject>()) };
    if is_clipboard_panel(object.class()) {
        return;
    }
    unsafe {
        // TaoWindow is larger than NSPanel because of Tao's own ivars. The
        // panel only reads the NSWindow prefix, and the allocation stays alive.
        // objc2's set_class rejects that size difference in debug builds.
        objc2::ffi::object_setClass(
            std::ptr::from_ref(object).cast_mut(),
            ClipboardPanel::class(),
        );
        ns_window.setReleasedWhenClosed(false);
    }
}

fn configure(ns_window: &NSWindow) {
    let mask = ns_window.styleMask() | NSWindowStyleMask::NonactivatingPanel;
    ns_window.setStyleMask(mask);
    prevent_activation(ns_window, true);
    let panel = unsafe { &*(std::ptr::from_ref::<NSWindow>(ns_window).cast::<NSPanel>()) };
    panel.setFloatingPanel(true);
    panel.setBecomesKeyOnlyIfNeeded(false);
    ns_window.setHidesOnDeactivate(false);
}

fn prevent_activation(window: &NSWindow, prevent: bool) {
    let selector = objc2::sel!(_setPreventsActivation:);
    let responds: bool = unsafe { msg_send![window, respondsToSelector: selector] };
    if responds {
        let _: () = unsafe { msg_send![window, _setPreventsActivation: prevent] };
    }
}

fn is_clipboard_panel(class: &AnyClass) -> bool {
    let mut current = Some(class);
    while let Some(class) = current {
        if class.name() == c"PixoClipboardPanel" {
            return true;
        }
        current = class.superclass();
    }
    false
}

fn retained_window(window: &WebviewWindow) -> Option<objc2::rc::Retained<NSWindow>> {
    let raw = window.ns_window().ok()?;
    unsafe { objc2::rc::Retained::retain(raw.cast::<NSWindow>()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::runtime::AnyClass;

    #[test]
    fn nspanel_matches_nswindow_instance_size() {
        let window = AnyClass::get(c"NSWindow").expect("NSWindow");
        let panel = AnyClass::get(c"NSPanel").expect("NSPanel");
        assert_eq!(window.instance_size(), panel.instance_size());
    }

    #[test]
    fn clipboard_panel_is_a_nonactivating_nspanel() {
        let class = ClipboardPanel::class();
        assert_eq!(class.name().to_bytes(), b"PixoClipboardPanel");
        assert!(is_clipboard_panel(class));
        assert_eq!(
            class.superclass().map(|class| class.name().to_bytes()),
            Some(b"NSPanel".as_slice())
        );
        assert_eq!(
            class.instance_size(),
            NSPanel::class().instance_size(),
            "the panel subclass must not add ivars on top of NSPanel"
        );
    }
}
