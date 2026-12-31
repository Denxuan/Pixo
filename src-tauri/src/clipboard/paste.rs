use tauri::AppHandle;

#[cfg(target_os = "windows")]
use std::sync::Mutex;
#[cfg(target_os = "windows")]
use std::thread;
#[cfg(target_os = "windows")]
use std::time::Duration;

#[cfg(target_os = "windows")]
static PREVIOUS_WINDOW: Mutex<isize> = Mutex::new(0);

/// Combined session state, matching Maccy and Clipy.
#[cfg(target_os = "macos")]
const EVENT_SOURCE_COMBINED_SESSION: u32 = 0;
/// Session tap, so the keystroke follows the current key window.
#[cfg(target_os = "macos")]
const SESSION_EVENT_TAP: u32 = 1;
#[cfg(target_os = "macos")]
const COMMAND_FLAG: u64 = 0x0010_0000;
/// Left-command device bit used by Flycut, Clipy, and Maccy.
#[cfg(target_os = "macos")]
const LEFT_COMMAND_DEVICE: u64 = 0x0000_0008;
#[cfg(target_os = "macos")]
const PERMIT_LOCAL_MOUSE_AND_SYSTEM: u32 = 0x1 | 0x4;
#[cfg(target_os = "macos")]
const SUPPRESSION_INTERVAL: u32 = 0;
#[cfg(target_os = "macos")]
const KEY_V: u16 = 9;
#[cfg(target_os = "macos")]
const KEY_SHIFT: u16 = 56;
#[cfg(target_os = "macos")]
const KEY_RIGHT_SHIFT: u16 = 60;
#[cfg(target_os = "macos")]
const KEY_COMMAND: u16 = 55;
#[cfg(target_os = "macos")]
const KEY_RIGHT_COMMAND: u16 = 54;

#[cfg(target_os = "windows")]
pub fn remember_target() {
    remember_windows(&PREVIOUS_WINDOW);
}

#[cfg(target_os = "windows")]
fn remember_windows(slot: &Mutex<isize>) {
    let hwnd = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    let value = hwnd.0 as isize;
    if value == 0 {
        return;
    }
    if let Ok(mut slot) = slot.lock() {
        *slot = value;
    }
}

/// Close the panel, then paste into the app that stayed in front.
/// Permission is checked before the panel closes, so a denied paste can stay open.
pub fn paste_now(app: &AppHandle) -> Result<(), &'static str> {
    available()?;
    let dismissed = app.clone();
    run_on_main(app, move || {
        #[cfg(target_os = "macos")]
        {
            // Maccy closes first, then posts Command-V. The previous app never
            // lost the front, so there is no restore or wait.
            crate::shortcut::prepare_paste_handoff();
            crate::shortcut::hide_panel_window(&dismissed);
            send_command_v();
            crate::shortcut::resign_panel_activation();
        }
        #[cfg(not(target_os = "macos"))]
        crate::shortcut::dismiss_panel(&dismissed);
    })?;
    #[cfg(not(target_os = "macos"))]
    {
        send_paste();
        Ok(())
    }
    #[cfg(target_os = "macos")]
    Ok(())
}

fn run_on_main(app: &AppHandle, work: impl FnOnce() + Send + 'static) -> Result<(), &'static str> {
    if on_main_thread() {
        work();
        return Ok(());
    }
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        work();
        let _ = sender.send(());
    })
    .map_err(|_| "unsupported")?;
    receiver.recv().map_err(|_| "unsupported")
}

fn on_main_thread() -> bool {
    #[cfg(target_os = "macos")]
    {
        objc2::MainThreadMarker::new().is_some()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

pub(super) fn available() -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    {
        return if unsafe { AXIsProcessTrusted() } != 0 {
            Ok(())
        } else {
            Err("permission_denied")
        };
    }
    #[cfg(target_os = "windows")]
    {
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        return linux_available();
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        Err("unsupported")
    }
}

#[cfg(not(target_os = "macos"))]
fn send_paste() {
    #[cfg(target_os = "windows")]
    send_ctrl_v();
    #[cfg(target_os = "linux")]
    send_linux_paste();
}

#[cfg(target_os = "macos")]
fn paste_flags() -> u64 {
    COMMAND_FLAG | LEFT_COMMAND_DEVICE
}

#[cfg(target_os = "macos")]
fn send_command_v() {
    // Release the shortcut keys, then press and release Command-V.
    post_key(KEY_V, false, 0);
    post_key(KEY_SHIFT, false, 0);
    post_key(KEY_RIGHT_SHIFT, false, 0);
    post_key(KEY_COMMAND, false, 0);
    post_key(KEY_RIGHT_COMMAND, false, 0);
    let flags = paste_flags();
    post_key(KEY_COMMAND, true, flags);
    post_key(KEY_V, true, flags);
    post_key(KEY_V, false, flags);
    post_key(KEY_COMMAND, false, 0);
}

#[cfg(target_os = "macos")]
fn post_key(keycode: u16, down: bool, flags: u64) {
    unsafe {
        let source = CGEventSourceCreate(EVENT_SOURCE_COMBINED_SESSION);
        if !source.is_null() {
            CGEventSourceSetLocalEventsFilterDuringSuppressionState(
                source,
                PERMIT_LOCAL_MOUSE_AND_SYSTEM,
                SUPPRESSION_INTERVAL,
            );
        }
        let event = CGEventCreateKeyboardEvent(source, keycode, down);
        if !event.is_null() {
            CGEventSetFlags(event, flags);
            CGEventPost(SESSION_EVENT_TAP, event);
            CFRelease(event);
        }
        if !source.is_null() {
            CFRelease(source);
        }
    }
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> u8;
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventSourceCreate(state: u32) -> *mut std::ffi::c_void;
    fn CGEventSourceSetLocalEventsFilterDuringSuppressionState(
        source: *mut std::ffi::c_void,
        filter: u32,
        state: u32,
    );
    fn CGEventCreateKeyboardEvent(
        source: *mut std::ffi::c_void,
        keycode: u16,
        key_down: bool,
    ) -> *mut std::ffi::c_void;
    fn CGEventSetFlags(event: *mut std::ffi::c_void, flags: u64);
    fn CGEventPost(tap: u32, event: *mut std::ffi::c_void);
}

#[cfg(target_os = "macos")]
#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(value: *const std::ffi::c_void);
}

#[cfg(target_os = "windows")]
fn send_ctrl_v() {
    use std::ffi::c_void;

    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput,
        VIRTUAL_KEY, VK_CONTROL, VK_V,
    };
    use windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow;

    let value = PREVIOUS_WINDOW.lock().map(|slot| *slot).unwrap_or(0);
    if value != 0 {
        unsafe {
            let _ = SetForegroundWindow(HWND(value as *mut c_void));
        }
        thread::sleep(Duration::from_millis(40));
    }
    let inputs = [
        key_input(VK_CONTROL, false),
        key_input(VK_V, false),
        key_input(VK_V, true),
        key_input(VK_CONTROL, true),
    ];
    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }

    fn key_input(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }
}

#[cfg(target_os = "linux")]
#[derive(Clone, Copy)]
enum PasteTool {
    Xdotool,
    Wtype,
    Ydotool,
}

#[cfg(target_os = "linux")]
fn linux_available() -> Result<(), &'static str> {
    if paste_tool().is_some() {
        Ok(())
    } else {
        Err("unsupported")
    }
}

#[cfg(target_os = "linux")]
fn send_linux_paste() {
    let Some(tool) = paste_tool() else {
        return;
    };
    let mut command = std::process::Command::new(match tool {
        PasteTool::Xdotool => "xdotool",
        PasteTool::Wtype => "wtype",
        PasteTool::Ydotool => "ydotool",
    });
    match tool {
        PasteTool::Xdotool => {
            command.args(["key", "--clearmodifiers", "ctrl+v"]);
        }
        PasteTool::Wtype => {
            command.args(["-M", "ctrl", "v", "-m", "ctrl"]);
        }
        PasteTool::Ydotool => {
            command.args(["key", "29:1", "47:1", "47:0", "29:0"]);
        }
    }
    let _ = command.status();
}

#[cfg(target_os = "linux")]
fn paste_tool() -> Option<PasteTool> {
    static TOOL: std::sync::OnceLock<Option<PasteTool>> = std::sync::OnceLock::new();
    *TOOL.get_or_init(|| {
        if wayland_without_x() {
            if tool_exists("wtype") {
                return Some(PasteTool::Wtype);
            }
            if tool_exists("ydotool") {
                return Some(PasteTool::Ydotool);
            }
            return None;
        }
        tool_exists("xdotool").then_some(PasteTool::Xdotool)
    })
}

#[cfg(target_os = "linux")]
fn wayland_without_x() -> bool {
    std::env::var_os("DISPLAY").is_none()
        && (std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").ok().as_deref() == Some("wayland"))
}

#[cfg(target_os = "linux")]
fn tool_exists(name: &str) -> bool {
    std::process::Command::new(name)
        .arg("--help")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok()
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn paste_uses_combined_session_source_and_session_tap() {
        assert_eq!(super::EVENT_SOURCE_COMBINED_SESSION, 0);
        assert_eq!(super::SESSION_EVENT_TAP, 1);
        assert_eq!(super::KEY_COMMAND, 55);
        assert_eq!(super::KEY_SHIFT, 56);
        assert_eq!(super::paste_flags(), 0x0010_0000 | 0x0000_0008);
        assert_eq!(super::PERMIT_LOCAL_MOUSE_AND_SYSTEM, 0x5);
        assert_eq!(super::KEY_V, 9);
    }
}
