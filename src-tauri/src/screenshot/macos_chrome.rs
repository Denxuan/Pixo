//! Recording chrome has to be an NSPanel to stay on another app's fullscreen Space.
//!
//! A normal Tao window can carry CanJoinAllSpaces and FullScreenAuxiliary and still
//! stay on the desktop Space. A nonactivating panel with the same flags joins the
//! fullscreen Space on the extended display and does not pull that app out of fullscreen.

use objc2::runtime::{AnyClass, AnyObject};
use objc2::{ClassType, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{NSPanel, NSWindow, NSWindowStyleMask};
use tauri::WebviewWindow;

define_class!(
    #[unsafe(super(NSPanel, NSWindow, objc2_app_kit::NSResponder, objc2_foundation::NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "PixoRecordPanel"]
    struct RecordPanel;

    impl RecordPanel {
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

pub fn promote(window: &WebviewWindow) {
    let Some(ns_window) = retained(window) else {
        return;
    };
    convert(&ns_window);
    configure(&ns_window);
}

fn convert(ns_window: &NSWindow) {
    let object = unsafe { &*(std::ptr::from_ref::<NSWindow>(ns_window).cast::<AnyObject>()) };
    if is_record_panel(object.class()) {
        return;
    }
    unsafe {
        // TaoWindow is larger than NSPanel. The panel only reads the NSWindow prefix,
        // and the allocation stays alive for the life of the Tauri window.
        objc2::ffi::object_setClass(
            std::ptr::from_ref(object).cast_mut(),
            RecordPanel::class(),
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

fn is_record_panel(class: &AnyClass) -> bool {
    let mut current = Some(class);
    while let Some(class) = current {
        if class.name() == c"PixoRecordPanel" {
            return true;
        }
        current = class.superclass();
    }
    false
}

fn retained(window: &WebviewWindow) -> Option<objc2::rc::Retained<NSWindow>> {
    let raw = window.ns_window().ok()?;
    unsafe { objc2::rc::Retained::retain(raw.cast::<NSWindow>()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::runtime::AnyClass;

    #[test]
    fn record_panel_is_a_nonactivating_nspanel() {
        let class = RecordPanel::class();
        assert_eq!(class.name().to_bytes(), b"PixoRecordPanel");
        assert!(is_record_panel(class));
        assert_eq!(
            class.superclass().map(|class| class.name().to_bytes()),
            Some(b"NSPanel".as_slice())
        );
        let window = AnyClass::get(c"NSWindow").expect("NSWindow");
        let panel = AnyClass::get(c"NSPanel").expect("NSPanel");
        assert_eq!(window.instance_size(), panel.instance_size());
    }
}
