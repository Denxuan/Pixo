use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

static PINNED_OVERLAYS: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Capture overlays stay off-screen for the whole scroll, including the result preview.
static CAPTURE_PARKED: AtomicBool = AtomicBool::new(false);
/// AppKit frames saved before a scroll parks the capture windows off-screen.
#[cfg(target_os = "macos")]
static PARKED_FRAMES: Mutex<Vec<(String, f64, f64, f64, f64)>> = Mutex::new(Vec::new());
/// Desktop frame stashed while the overlay paints off-screen.
#[cfg(target_os = "macos")]
static PENDING_FRAMES: Mutex<Vec<(String, f64, f64, f64, f64)>> = Mutex::new(Vec::new());
/// Where a capture overlay belongs on the desktop.
#[cfg(target_os = "macos")]
static HOME_FRAMES: Mutex<Vec<(String, f64, f64, f64, f64)>> = Mutex::new(Vec::new());
/// Pins that currently ignore the mouse. Option or Alt over the pin restores it.
static PIN_CLICK_THROUGH: Mutex<[bool; 8]> = Mutex::new([false; 8]);
static PIN_CLICK_POLL: AtomicBool = AtomicBool::new(false);

/// Far enough left that a full-size overlay is not on any display.
#[cfg(target_os = "macos")]
const OFFSCREEN_X: f64 = -20_000.0;

/// The frame covering the desktop. An off-screen or tiny window is only a
/// parking spot, not a place to put the overlay back.
fn capture_home_frame(x: f64, y: f64, width: f64, height: f64) -> Option<(f64, f64, f64, f64)> {
    if width > 32.0 && height > 32.0 && x > -8_000.0 {
        Some((x, y, width, height))
    } else {
        None
    }
}

/// A library pin sits under screenshots that are already stuck to the desktop.
/// A capture window that has been ordered out still has a black page; showing
/// it again covers the whole display.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn keep_overlay_above_pin(visible: bool, alpha: f64) -> bool {
    visible && alpha >= 0.5
}

/// The frozen capture can sit on the desktop only when this shot's picture is
/// already in front of the webview and we know the display rect. Otherwise the
/// window stays off-screen, where a black page cannot flash.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn should_show_frozen(covered: bool, has_home: bool) -> bool {
    covered && has_home
}

/// A cover the page never took over must leave the desktop. A newer shot, a pin,
/// a scroll, or a page that already revealed keeps its window.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn should_park_unrevealed(
    current: Option<u64>,
    revealed: bool,
    pinned: bool,
    parked: bool,
    ticket: u64,
) -> bool {
    current == Some(ticket) && !revealed && !pinned && !parked
}

fn is_pinned(label: &str) -> bool {
    PINNED_OVERLAYS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .any(|item| item == label)
}

fn remember_pin(label: &str) {
    let mut pinned = PINNED_OVERLAYS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if pinned.iter().any(|item| item == label) {
        return;
    }
    pinned.push(label.to_string());
}

fn forget_pin(label: &str) {
    PINNED_OVERLAYS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .retain(|item| item != label);
}

/// The capture session a window was armed for. A reused pin still has the
/// previous picture painted, so an older ready event must not show it.
static ARMED_OVERLAYS: Mutex<Vec<(String, u64)>> = Mutex::new(Vec::new());

fn remember_armed(label: &str, session: u64) {
    let mut armed = ARMED_OVERLAYS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if let Some(existing) = armed.iter_mut().find(|(name, _)| name == label) {
        existing.1 = session;
        return;
    }
    armed.push((label.to_string(), session));
}

fn armed_session(label: &str) -> Option<u64> {
    ARMED_OVERLAYS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .find(|(name, _)| name == label)
        .map(|(_, session)| *session)
}

fn disarm(label: &str) {
    ARMED_OVERLAYS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .retain(|(name, _)| name != label);
}

fn logical_span(pixels: u32, scale: f64) -> f64 {
    f64::from(pixels) / scale.max(1.0)
}

fn logical_x(pixels: i32, scale: f64) -> f64 {
    f64::from(pixels) / scale.max(1.0)
}

fn logical_y(pixels: i32, scale: f64) -> f64 {
    f64::from(pixels) / scale.max(1.0)
}

/// AppKit frames use a bottom-left origin on the main display. `top` is the
/// top-left coordinate shared with the captured image.
#[cfg(any(target_os = "macos", test))]
fn appkit_origin_y(top: f64, height: f64, main_height: f64) -> f64 {
    main_height - top - height
}

use super::error::ScreenshotError;

pub fn warm_overlay(
    app: &AppHandle,
    slot: usize,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
) -> Result<(), ScreenshotError> {
    let label = overlay_label(slot);
    if app.get_webview_window(&label).is_some() {
        return Ok(());
    }
    create_overlay(app, &label, x, y, width, height, scale, None)
}

pub fn open_overlay(
    app: &AppHandle,
    slot: usize,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
) -> Result<String, ScreenshotError> {
    let preferred = overlay_label(slot);
    if !is_pinned(&preferred) {
        return open_named_overlay(app, &preferred, slot, x, y, width, height, scale, false);
    }
    // The monitor's overlay is already a pin. A spare window takes the next shot.
    let spare = spare_overlay_label(app, slot);
    open_named_overlay(app, &spare, slot, x, y, width, height, scale, true)
}

fn open_named_overlay(
    app: &AppHandle,
    label: &str,
    slot: usize,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
    monitor_query: bool,
) -> Result<String, ScreenshotError> {
    let left = logical_x(x, scale);
    let top = logical_y(y, scale);
    let frame_width = logical_span(width, scale);
    let frame_height = logical_span(height, scale);
    if let Some(existing) = app.get_webview_window(label) {
        if !is_pinned(label) {
            position_overlay(&existing, left, top, frame_width, frame_height);
            conceal(&existing);
            return Ok(label.to_string());
        }
    }
    create_overlay(
        app,
        label,
        x,
        y,
        width,
        height,
        scale,
        monitor_query.then_some(slot),
    )?;
    Ok(label.to_string())
}

fn spare_overlay_label(app: &AppHandle, slot: usize) -> String {
    for generation in 1..32 {
        let label = format!("screenshot-overlay-m{slot}-{generation}");
        if app.get_webview_window(&label).is_none() || !is_pinned(&label) {
            return label;
        }
    }
    format!("screenshot-overlay-m{slot}-overflow")
}

fn overlay_label(slot: usize) -> String {
    format!("screenshot-overlay-{}", slot + 1)
}

fn monitor_slot(label: &str) -> Option<usize> {
    if let Some(rest) = label.strip_prefix("screenshot-overlay-m") {
        let slot: usize = rest.split('-').next()?.parse().ok()?;
        return (slot < 8).then_some(slot);
    }
    let slot: usize = label.strip_prefix("screenshot-overlay-")?.parse().ok()?;
    (1..=8).contains(&slot).then_some(slot - 1)
}

fn create_overlay(
    app: &AppHandle,
    label: &str,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
    monitor: Option<usize>,
) -> Result<(), ScreenshotError> {
    let _policy = OverlayPolicy::acquire();
    let left = logical_x(x, scale);
    let top = logical_y(y, scale);
    let frame_width = logical_span(width, scale);
    let frame_height = logical_span(height, scale);
    let url = match monitor {
        Some(index) => format!("index.html?view=shot&monitor={index}"),
        None => "index.html?view=shot".to_string(),
    };
    // A new overlay's page is black until the frozen frame is drawn. Build it
    // off the desktop so window creation cannot flash that page over a pin.
    #[cfg(target_os = "macos")]
    let placed_x = OFFSCREEN_X;
    #[cfg(not(target_os = "macos"))]
    let placed_x = left;
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .title("Pixo")
        .decorations(false)
        .transparent(!cfg!(target_os = "macos"))
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        // A pin is often not the active window. The click on its close button
        // must land on the first press, not be spent activating the window.
        .accept_first_mouse(true)
        .position(placed_x, top)
        .inner_size(frame_width, frame_height)
        .background_color(tauri::window::Color(
            0,
            0,
            0,
            if cfg!(target_os = "macos") { 255 } else { 0 },
        ))
        .build()
        .map_err(|error| {
            eprintln!("screenshot overlay: {error}");
            ScreenshotError::new("capture_failed")
        })?;
    position_overlay(&window, left, top, frame_width, frame_height);
    conceal(&window);
    Ok(())
}

fn position_overlay(window: &tauri::WebviewWindow, left: f64, top: f64, width: f64, height: f64) {
    forget_parked_frame(window.label());
    #[cfg(target_os = "macos")]
    {
        let window = window.clone();
        let app = window.app_handle().clone();
        // Capture now runs off the main thread. AppKit frame changes cannot.
        on_main(&app, move || {
            prepare_capture_window(&window);
            park_capture_offscreen(&window, left, top, width, height);
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        raise_overlay(window, left, top, width, height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(width, height));
    }
}

pub fn arm_labels(app: &AppHandle, labels: &[String], frames: &[Vec<u8>], session: u64) {
    let mut windows = Vec::new();
    for label in labels {
        if is_pinned(label) {
            continue;
        }
        let Some(window) = app.get_webview_window(label) else {
            continue;
        };
        // The page may still be showing the last pin. Remember which session
        // this window belongs to before its picture is put in front.
        remember_armed(label, session);
        windows.push(window);
    }
    #[cfg(target_os = "macos")]
    place_armed_windows(app, windows, frames);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = frames;
        for window in &windows {
            arm(window, false);
        }
    }
}

/// Install each cover and, when it lands, show that frozen picture immediately.
/// The webview used to stay off-screen until it had copied the whole frame.
#[cfg(target_os = "macos")]
fn place_armed_windows(app: &AppHandle, windows: Vec<tauri::WebviewWindow>, frames: &[Vec<u8>]) {
    use objc2::MainThreadMarker;
    fn place(window: &tauri::WebviewWindow, frame: Option<&[u8]>) {
        let covered = frame.is_some_and(|bytes| install_shot_cover(window, bytes));
        arm(window, covered);
    }
    // Already on the main thread: use the frame in place. Hopping would copy
    // another full-screen buffer for no reason.
    if MainThreadMarker::new().is_some() {
        for window in &windows {
            let frame = monitor_slot(window.label())
                .and_then(|slot| frames.get(slot))
                .map(Vec::as_slice);
            place(window, frame);
        }
        return;
    }
    let owned: Vec<(tauri::WebviewWindow, Option<Vec<u8>>)> = windows
        .into_iter()
        .map(|window| {
            let frame = monitor_slot(window.label())
                .and_then(|slot| frames.get(slot))
                .cloned();
            (window, frame)
        })
        .collect();
    on_main(app, move || {
        for (window, frame) in &owned {
            place(window, frame.as_deref());
        }
    });
}

/// Hide the app's own windows on the main thread and report which were visible.
/// AppKit calls stay here; tao's hide() from a waited callback deadlocks.
pub fn hide_app_windows(app: &AppHandle, labels: &[String], hide: bool) -> Vec<(String, bool)> {
    #[cfg(target_os = "macos")]
    {
        let labels = labels.to_vec();
        let app_for_work = app.clone();
        return on_main(app, move || {
            let mut hidden = Vec::with_capacity(labels.len());
            for label in labels {
                let Some(window) = app_for_work.get_webview_window(&label) else {
                    continue;
                };
                let Some(ns_window) = retained(&window) else {
                    hidden.push((label, false));
                    continue;
                };
                let visible = ns_window.isVisible();
                if hide && visible {
                    ns_window.orderOut(None);
                }
                hidden.push((label, visible));
            }
            hidden
        })
        .unwrap_or_default();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut hidden = Vec::with_capacity(labels.len());
        for label in labels {
            let Some(window) = app.get_webview_window(label) else {
                continue;
            };
            let visible = window.is_visible().unwrap_or(false);
            if hide && visible {
                let _ = window.hide();
            }
            hidden.push((label.clone(), visible));
        }
        hidden
    }
}

pub fn conceal_overlays(app: &AppHandle) {
    CAPTURE_PARKED.store(false, Ordering::Release);
    clear_parked_frames();
    for (label, window) in app.webview_windows() {
        if label.starts_with("screenshot-overlay-") && !is_pinned(&label) {
            conceal(&window);
        }
        if label.starts_with("screenshot-scroll") {
            #[cfg(target_os = "macos")]
            dismiss_overlay(&window);
            #[cfg(not(target_os = "macos"))]
            conceal(&window);
        }
    }
}

fn hide_capture_overlays(app: &AppHandle) {
    CAPTURE_PARKED.store(true, Ordering::Release);
    for (label, window) in app.webview_windows() {
        if label.starts_with("screenshot-overlay-") && !is_pinned(&label) {
            #[cfg(target_os = "macos")]
            park_capture_window(&window);
            #[cfg(not(target_os = "macos"))]
            conceal(&window);
        }
    }
}

fn forget_parked_frame(label: &str) {
    #[cfg(target_os = "macos")]
    {
        PARKED_FRAMES
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .retain(|(name, _, _, _, _)| name != label);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = label;
    }
}

fn clear_parked_frames() {
    #[cfg(target_os = "macos")]
    PARKED_FRAMES
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clear();
}

#[cfg(target_os = "macos")]
fn remember_pending_frame(label: &str, frame: (f64, f64, f64, f64)) {
    let mut frames = PENDING_FRAMES
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if let Some(existing) = frames.iter_mut().find(|(name, _, _, _, _)| name == label) {
        *existing = (label.to_string(), frame.0, frame.1, frame.2, frame.3);
        return;
    }
    frames.push((label.to_string(), frame.0, frame.1, frame.2, frame.3));
}

#[cfg(target_os = "macos")]
fn take_pending_frame(label: &str) -> Option<(f64, f64, f64, f64)> {
    let mut frames = PENDING_FRAMES
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let index = frames.iter().position(|(name, _, _, _, _)| name == label)?;
    let (_, x, y, width, height) = frames.remove(index);
    Some((x, y, width, height))
}

fn forget_pending_frame(label: &str) {
    #[cfg(target_os = "macos")]
    {
        PENDING_FRAMES
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .retain(|(name, _, _, _, _)| name != label);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = label;
    }
}

#[cfg(target_os = "macos")]
fn remember_named_frame(
    frames: &Mutex<Vec<(String, f64, f64, f64, f64)>>,
    label: &str,
    frame: (f64, f64, f64, f64),
) {
    let mut frames = frames.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(existing) = frames.iter_mut().find(|(name, _, _, _, _)| name == label) {
        *existing = (label.to_string(), frame.0, frame.1, frame.2, frame.3);
        return;
    }
    frames.push((label.to_string(), frame.0, frame.1, frame.2, frame.3));
}

#[cfg(target_os = "macos")]
fn named_frame(
    frames: &Mutex<Vec<(String, f64, f64, f64, f64)>>,
    label: &str,
) -> Option<(f64, f64, f64, f64)> {
    frames
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .find(|(name, _, _, _, _)| name == label)
        .map(|(_, x, y, width, height)| (*x, *y, *width, *height))
}

/// Move the opaque capture window off the desktop. orderOut alone can lose
/// to a later show, and alpha 0 on this window is a black sheet.
#[cfg(target_os = "macos")]
fn park_capture_window(window: &tauri::WebviewWindow) {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let Some(ns_window) = retained(window) else {
        return;
    };
    let frame = ns_window.frame();
    let label = window.label();
    let home = capture_home_frame(
        frame.origin.x,
        frame.origin.y,
        frame.size.width,
        frame.size.height,
    )
    .or_else(|| take_pending_frame(&label));
    if let Some(home) = home
        && let Some((x, y, width, height)) = capture_home_frame(home.0, home.1, home.2, home.3)
    {
        let mut frames = PARKED_FRAMES
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(existing) = frames.iter_mut().find(|(name, _, _, _, _)| name == &label) {
            *existing = (label.to_string(), x, y, width, height);
        } else {
            frames.push((label.to_string(), x, y, width, height));
        }
    }
    ns_window.setAlphaValue(1.0);
    ns_window.setSharingType(objc2_app_kit::NSWindowSharingType::None);
    ns_window.setIgnoresMouseEvents(true);
    ns_window.setContentMinSize(NSSize::new(1.0, 1.0));
    ns_window.setContentMaxSize(NSSize::new(16_000.0, 16_000.0));
    ns_window.setFrame_display(
        NSRect::new(NSPoint::new(-12_000.0, -12_000.0), NSSize::new(1.0, 1.0)),
        false,
    );
    ns_window.orderOut(None);
}

#[cfg(target_os = "macos")]
fn restore_parked_frames(app: &AppHandle) {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let frames = std::mem::take(
        &mut *PARKED_FRAMES
            .lock()
            .unwrap_or_else(|error| error.into_inner()),
    );
    for (label, x, y, width, height) in frames {
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        let Some(ns_window) = retained(&window) else {
            continue;
        };
        ns_window.setContentMinSize(NSSize::new(1.0, 1.0));
        ns_window.setContentMaxSize(NSSize::new(width.max(1.0), height.max(1.0)));
        ns_window.setFrame_display(
            NSRect::new(
                NSPoint::new(x, y),
                NSSize::new(width.max(1.0), height.max(1.0)),
            ),
            false,
        );
        ns_window.setContentMaxSize(NSSize::new(16_000.0, 16_000.0));
        ns_window.setAlphaValue(1.0);
    }
}

pub fn reveal_capture_overlays(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        on_main(app, move || {
            CAPTURE_PARKED.store(false, Ordering::Release);
            restore_parked_frames(&app_for_work);
            for (label, window) in app_for_work.webview_windows() {
                if label.starts_with("screenshot-overlay-") && !is_pinned(&label) {
                    include_in_capture(&window);
                    show_content(&window);
                    order_front(&window);
                    if label == "screenshot-overlay-1" {
                        focus_overlay(&window);
                    }
                }
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        CAPTURE_PARKED.store(false, Ordering::Release);
        for (label, window) in app.webview_windows() {
            if label.starts_with("screenshot-overlay-") && !is_pinned(&label) {
                reveal(&window);
            }
        }
    }
}

const RECORDER_LABEL: &str = "screenshot-recorder";
const CAMERA_LABEL: &str = "screenshot-camera";
const SCROLL_LABEL: &str = "screenshot-scroll";
const DELAY_LABEL: &str = "screenshot-delay";
const DELAY_SIZE: f64 = 148.0;
const SCROLL_FRAME_LABELS: [&str; 4] = [
    "screenshot-scroll-frame-top",
    "screenshot-scroll-frame-right",
    "screenshot-scroll-frame-bottom",
    "screenshot-scroll-frame-left",
];

fn recorder_window(
    app: &AppHandle,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<tauri::WebviewWindow, ScreenshotError> {
    if let Some(window) = app.get_webview_window(RECORDER_LABEL) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(
        app,
        RECORDER_LABEL,
        WebviewUrl::App("index.html?view=recorder".into()),
    )
    .title("Pixo")
    .decorations(false)
    .transparent(true)
    // The recording bar draws its own rounded shadow. A native window shadow
    // stays rectangular and makes the bottom of the bar look square.
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .focused(false)
    // The recording clock stays above a fullscreen app without taking focus.
    // The stop button still has to receive that first click.
    .accept_first_mouse(true)
    .position(left, top)
    .inner_size(width, height)
    .background_color(tauri::window::Color(0, 0, 0, 0))
    .build()
    .map_err(|error| {
        eprintln!("screenshot recorder: {error}");
        ScreenshotError::new("capture_failed")
    })
}

pub fn open_recorder(
    app: &AppHandle,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<(), ScreenshotError> {
    let _window = recorder_window(app, left, top, width, height)?;
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        // Record start runs off the main thread. AppKit level, Space membership,
        // and the frame have to be set there, and tao's show() makes the window
        // key. That pulls a fullscreen app off its Space, and the clock only
        // appears after that app leaves fullscreen.
        let shown = on_main(app, move || {
            let Some(window) = app_for_work.get_webview_window(RECORDER_LABEL) else {
                return false;
            };
            super::macos_chrome::promote(&window);
            raise_overlay(&window, left, top, width, height);
            exclude_from_capture(&window);
            restore_page(&window);
            show_content(&window);
            set_recorder_shadow(&window, false);
            order_front(&window);
            raise_overlay(&window, left, top, width, height);
            true
        });
        if shown != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let Some(window) = app.get_webview_window(RECORDER_LABEL) else {
            return Err(ScreenshotError::new("capture_failed"));
        };
        raise_overlay(&window, left, top, width, height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(width, height));
        set_recorder_shadow(&window, false);
        show_content(&window);
        let _ = window.show();
        order_front(&window);
        let _ = window.set_focus();
        Ok(())
    }
}

pub fn close_recorder(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(RECORDER_LABEL) {
        conceal(&window);
    }
}

pub fn show_delay(app: &AppHandle) -> Result<(), ScreenshotError> {
    let monitor = super::capture::monitor_under_cursor()
        .or_else(|| super::capture::monitor_layout().into_iter().next())
        .ok_or_else(|| ScreenshotError::new("capture_failed"))?;
    let scale = monitor.scale_factor.max(1.0);
    let width = logical_span(monitor.width, scale);
    let height = logical_span(monitor.height, scale);
    let left = logical_x(monitor.origin_x, scale) + (width - DELAY_SIZE) / 2.0;
    let top = logical_y(monitor.origin_y, scale) + (height - DELAY_SIZE) / 2.0;
    if app.get_webview_window(DELAY_LABEL).is_none() {
        WebviewWindowBuilder::new(
            app,
            DELAY_LABEL,
            WebviewUrl::App("index.html?view=delay".into()),
        )
        .title("Pixo")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .accept_first_mouse(true)
        .position(left, top)
        .inner_size(DELAY_SIZE, DELAY_SIZE)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .build()
        .map_err(|error| {
            eprintln!("screenshot delay: {error}");
            ScreenshotError::new("capture_failed")
        })?;
    }
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let shown = on_main(app, move || {
            let Some(window) = app_for_work.get_webview_window(DELAY_LABEL) else {
                return false;
            };
            raise_overlay(&window, left, top, DELAY_SIZE, DELAY_SIZE);
            restore_page(&window);
            show_content(&window);
            focus_overlay(&window);
            true
        });
        if shown != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri::{LogicalPosition, LogicalSize};
        let Some(window) = app.get_webview_window(DELAY_LABEL) else {
            return Err(ScreenshotError::new("capture_failed"));
        };
        raise_overlay(&window, left, top, DELAY_SIZE, DELAY_SIZE);
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(DELAY_SIZE, DELAY_SIZE));
        show_content(&window);
        let _ = window.show();
        let _ = window.set_focus();
        order_front(&window);
        Ok(())
    }
}

pub fn close_delay(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(DELAY_LABEL) {
        conceal(&window);
    }
}

fn camera_page(device_id: &str) -> String {
    let device_id = device_id.trim();
    if device_id.is_empty() {
        return "index.html?view=camera".to_string();
    }
    format!("index.html?view=camera&device={}", encode_query(device_id))
}

fn encode_query(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn tell_camera(window: &tauri::WebviewWindow, device_id: &str) {
    let detail = serde_json::to_string(device_id.trim()).unwrap_or_else(|_| "\"\"".to_string());
    let script = format!(
        "window.__pixoCameraDevice={detail};window.dispatchEvent(new CustomEvent('pixo-camera',{{detail:{detail}}}));"
    );
    let _ = window.eval(&script);
}

fn camera_window(
    app: &AppHandle,
    left: f64,
    top: f64,
    size: f64,
    device_id: &str,
) -> Result<tauri::WebviewWindow, ScreenshotError> {
    if let Some(window) = app.get_webview_window(CAMERA_LABEL) {
        tell_camera(&window, device_id);
        return Ok(window);
    }
    WebviewWindowBuilder::new(
        app,
        CAMERA_LABEL,
        WebviewUrl::App(camera_page(device_id).into()),
    )
    .title("Pixo")
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .focused(false)
    .position(left, top)
    .inner_size(size, size)
    .min_inner_size(1.0, 1.0)
    .background_color(tauri::window::Color(0, 0, 0, 0))
    .build()
    .map_err(|error| {
        eprintln!("screenshot camera: {error}");
        ScreenshotError::new("capture_failed")
    })
}

pub fn open_camera(
    app: &AppHandle,
    left: f64,
    top: f64,
    size: f64,
    device_id: &str,
) -> Result<(), ScreenshotError> {
    let _window = camera_window(app, left, top, size, device_id)?;
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let shown = on_main(app, move || {
            let Some(window) = app_for_work.get_webview_window(CAMERA_LABEL) else {
                return false;
            };
            super::macos_chrome::promote(&window);
            raise_camera(&window, left, top, size);
            show_content(&window);
            if let Some(ns_window) = retained(&window) {
                ns_window.setIgnoresMouseEvents(true);
            }
            order_front(&window);
            raise_camera(&window, left, top, size);
            true
        });
        if shown != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let Some(window) = app.get_webview_window(CAMERA_LABEL) else {
            return Err(ScreenshotError::new("capture_failed"));
        };
        raise_camera(&window, left, top, size);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(size, size));
        let _ = window.set_ignore_cursor_events(true);
        show_content(&window);
        let _ = window.show();
        order_front(&window);
        Ok(())
    }
}

pub fn close_camera(app: &AppHandle) {
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        if let Some(window) = app.get_webview_window(CAMERA_LABEL) {
            let _ = window.close();
        }
    });
}

#[cfg(target_os = "macos")]
fn raise_camera(window: &tauri::WebviewWindow, x: f64, y: f64, size: f64) {
    use objc2_app_kit::NSScreenSaverWindowLevel;
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setLevel(NSScreenSaverWindowLevel + 1);
    ns_window.setCollectionBehavior(fullscreen_overlay_behavior());
    ns_window.setHidesOnDeactivate(false);
    ns_window.setMovable(false);
    place_frame(&ns_window, x, y, size, size);
}

#[cfg(not(target_os = "macos"))]
fn raise_camera(window: &tauri::WebviewWindow, _x: f64, _y: f64, _size: f64) {
    let _ = window.set_always_on_top(true);
}

fn scroll_hud_window(
    app: &AppHandle,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<tauri::WebviewWindow, ScreenshotError> {
    if let Some(window) = app.get_webview_window(SCROLL_LABEL) {
        return Ok(window);
    }
    // Build off the main thread. Tauri creates the window by waiting on the
    // event loop, so doing this inside on_main deadlocks.
    WebviewWindowBuilder::new(
        app,
        SCROLL_LABEL,
        WebviewUrl::App("index.html?view=scroll".into()),
    )
    .title("Pixo")
    .decorations(false)
    .transparent(false)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .focused(false)
    .accept_first_mouse(true)
    .position(left, top)
    .inner_size(width, height)
    .min_inner_size(1.0, 1.0)
    .background_color(tauri::window::Color(28, 28, 28, 255))
    .build()
    .map_err(|error| {
        eprintln!("screenshot scroll hud: {error}");
        ScreenshotError::new("capture_failed")
    })
}

fn scroll_edge_window(
    app: &AppHandle,
    label: &str,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<tauri::WebviewWindow, ScreenshotError> {
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("record-frame.html".into()))
        .title("Pixo")
        .decorations(false)
        .transparent(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .position(left, top)
        .inner_size(width, height)
        .min_inner_size(1.0, 1.0)
        .background_color(tauri::window::Color(59, 130, 246, 255))
        .build()
        .map_err(|error| {
            eprintln!("screenshot scroll frame: {error}");
            ScreenshotError::new("capture_failed")
        })
}

fn prepare_scroll_edges(
    app: &AppHandle,
    edges: [Option<(f64, f64, f64, f64)>; 4],
) -> Result<(), ScreenshotError> {
    for (label, edge) in SCROLL_FRAME_LABELS.iter().zip(edges) {
        if let Some((left, top, width, height)) = edge {
            scroll_edge_window(app, label, left, top, width, height)?;
        }
    }
    Ok(())
}

fn place_scroll_edges(app: &AppHandle, edges: [Option<(f64, f64, f64, f64)>; 4]) {
    for (label, edge) in SCROLL_FRAME_LABELS.iter().zip(edges) {
        let Some(window) = app.get_webview_window(label) else {
            continue;
        };
        match edge {
            Some((left, top, width, height)) => {
                raise_overlay(&window, left, top, width, height);
                #[cfg(target_os = "macos")]
                {
                    exclude_from_capture(&window);
                    show_passthrough(&window);
                }
                #[cfg(not(target_os = "macos"))]
                {
                    use tauri::{LogicalPosition, LogicalSize};
                    let _ = window.set_position(LogicalPosition::new(left, top));
                    let _ = window.set_size(LogicalSize::new(width, height));
                    let _ = window.set_ignore_cursor_events(true);
                    let _ = window.show();
                }
                order_front(&window);
            }
            None => {
                #[cfg(target_os = "macos")]
                dismiss_overlay(&window);
                #[cfg(not(target_os = "macos"))]
                conceal(&window);
            }
        }
    }
}

/// Hide the full-screen capture layer, outline the selection, and show the live preview.
/// The capture window is opaque black; leaving it up covers the page being scrolled.
pub fn open_scroll_hud(
    app: &AppHandle,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
    edges: [Option<(f64, f64, f64, f64)>; 4],
) -> Result<(), ScreenshotError> {
    let _window = scroll_hud_window(app, left, top, width, height)?;
    prepare_scroll_edges(app, edges)?;
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let shown = on_main(app, move || {
            hide_capture_overlays(&app_for_work);
            place_scroll_edges(&app_for_work, edges);
            let Some(window) = app_for_work.get_webview_window(SCROLL_LABEL) else {
                return false;
            };
            raise_overlay(&window, left, top, width, height);
            exclude_from_capture(&window);
            show_content(&window);
            order_front(&window);
            // The previous result grows this window. setFrame can be ignored
            // until the window is on screen, which leaves a near-fullscreen
            // black sheet over the page on the next scroll.
            raise_overlay(&window, left, top, width, height);
            restore_page(&window);
            focus_overlay(&window);
            true
        });
        if shown != Some(true) {
            close_scroll_hud(app);
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        hide_capture_overlays(app);
        let Some(window) = app.get_webview_window(SCROLL_LABEL) else {
            reveal_capture_overlays(app);
            return Err(ScreenshotError::new("capture_failed"));
        };
        place_scroll_edges(app, edges);
        raise_overlay(&window, left, top, width, height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(width, height));
        show_content(&window);
        let _ = window.show();
        order_front(&window);
        let _ = window.set_focus();
        Ok(())
    }
}

pub fn close_scroll_hud(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        on_main(app, move || {
            for label in SCROLL_FRAME_LABELS {
                if let Some(window) = app_for_work.get_webview_window(label) {
                    dismiss_overlay(&window);
                }
            }
            if let Some(window) = app_for_work.get_webview_window(SCROLL_LABEL) {
                dismiss_overlay(&window);
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        for label in SCROLL_FRAME_LABELS {
            if let Some(window) = app.get_webview_window(label) {
                conceal(&window);
            }
        }
        if let Some(window) = app.get_webview_window(SCROLL_LABEL) {
            conceal(&window);
        }
    }
    reveal_capture_overlays(app);
}

/// Keep the scroll window up, drop the selection outline, and grow it into the result preview.
pub fn present_scroll_result(
    app: &AppHandle,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> bool {
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        return on_main(app, move || {
            for label in SCROLL_FRAME_LABELS {
                if let Some(window) = app_for_work.get_webview_window(label) {
                    dismiss_overlay(&window);
                }
            }
            let Some(window) = app_for_work.get_webview_window(SCROLL_LABEL) else {
                return false;
            };
            raise_overlay(&window, left, top, width, height);
            exclude_from_capture(&window);
            show_content(&window);
            order_front(&window);
            raise_overlay(&window, left, top, width, height);
            restore_page(&window);
            focus_overlay(&window);
            true
        })
        .unwrap_or(false);
    }
    #[cfg(not(target_os = "macos"))]
    {
        for label in SCROLL_FRAME_LABELS {
            if let Some(window) = app.get_webview_window(label) {
                conceal(&window);
            }
        }
        let Some(window) = app.get_webview_window(SCROLL_LABEL) else {
            return false;
        };
        raise_overlay(&window, left, top, width, height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(width, height));
        show_content(&window);
        let _ = window.show();
        order_front(&window);
        let _ = window.set_focus();
        true
    }
}

pub fn show_record_preview(
    app: &AppHandle,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<(), ScreenshotError> {
    if app.get_webview_window(RECORDER_LABEL).is_none() {
        let _ = recorder_window(app, left, top, width, height)?;
    }
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        // Same path as a pin: move the window with AppKit on the main thread.
        // tao's show() inside this waited callback deadlocks, and the preview never appears.
        let placed = on_main(app, move || {
            let Some(window) = app_for_work.get_webview_window(RECORDER_LABEL) else {
                return false;
            };
            super::macos_chrome::promote(&window);
            raise_overlay(&window, left, top, width, height);
            include_in_capture(&window);
            restore_page(&window);
            show_content(&window);
            set_recorder_shadow(&window, true);
            order_front(&window);
            raise_overlay(&window, left, top, width, height);
            true
        });
        if placed != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let Some(window) = app.get_webview_window(RECORDER_LABEL) else {
            return Err(ScreenshotError::new("capture_failed"));
        };
        raise_overlay(&window, left, top, width, height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(width, height));
        set_recorder_shadow(&window, true);
        show_content(&window);
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.show();
        order_front(&window);
        Ok(())
    }
}

fn set_recorder_shadow(window: &tauri::WebviewWindow, shadow: bool) {
    #[cfg(target_os = "macos")]
    if let Some(ns_window) = retained(window) {
        ns_window.setHasShadow(shadow);
        return;
    }
    let _ = window.set_shadow(shadow);
}

const FRAME_LABELS: [&str; 4] = [
    "screenshot-record-frame-top",
    "screenshot-record-frame-right",
    "screenshot-record-frame-bottom",
    "screenshot-record-frame-left",
];

pub fn open_record_frame(
    app: &AppHandle,
    edges: [Option<(f64, f64, f64, f64)>; 4],
) -> Result<(), ScreenshotError> {
    for (label, edge) in FRAME_LABELS.iter().zip(edges) {
        match edge {
            Some((left, top, width, height)) => {
                show_frame_edge(app, label, left, top, width, height)?
            }
            None => {
                if let Some(window) = app.get_webview_window(label) {
                    conceal(&window);
                }
            }
        }
    }
    Ok(())
}

pub fn close_record_frame(app: &AppHandle) {
    for label in FRAME_LABELS {
        if let Some(window) = app.get_webview_window(label) {
            conceal(&window);
        }
    }
}

fn show_frame_edge(
    app: &AppHandle,
    label: &str,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<(), ScreenshotError> {
    if app.get_webview_window(label).is_none() {
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("record-frame.html".into()))
            .title("Pixo")
            .decorations(false)
            .transparent(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .focused(false)
            .position(left, top)
            .inner_size(width, height)
            .min_inner_size(1.0, 1.0)
            .background_color(tauri::window::Color(59, 130, 246, 255))
            .build()
            .map_err(|error| {
                eprintln!("screenshot record frame: {error}");
                ScreenshotError::new("capture_failed")
            })?;
    }
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let label = label.to_string();
        let shown = on_main(app, move || {
            let Some(window) = app_for_work.get_webview_window(&label) else {
                return false;
            };
            super::macos_chrome::promote(&window);
            raise_overlay(&window, left, top, width, height);
            exclude_from_capture(&window);
            show_passthrough(&window);
            order_front(&window);
            raise_overlay(&window, left, top, width, height);
            true
        });
        if shown != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let Some(window) = app.get_webview_window(label) else {
            return Err(ScreenshotError::new("capture_failed"));
        };
        raise_overlay(&window, left, top, width, height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(width, height));
        show_content(&window);
        let _ = window.set_ignore_cursor_events(true);
        let _ = window.show();
        order_front(&window);
        Ok(())
    }
}

/// The bundle id of the app in front, when it is not Pixo.
/// Captured before the overlay activates this process.
pub fn other_front_bundle(app: &AppHandle) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        return on_main(app, read_other_front_bundle).flatten();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}

/// Hide the screenshot layer, put Pixo's own windows back where they were,
/// and return to the app that was in front when the shot started.
pub fn settle_after_shot(app: &AppHandle, windows: &[(String, bool)], previous: Option<&str>) {
    let windows: Vec<(String, bool)> = windows.to_vec();
    let previous = previous.map(str::to_string);
    let app = app.clone();
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    if app
        .clone()
        .run_on_main_thread(move || {
            conceal_overlays(&app);
            restore_own_windows(&app, &windows, previous.as_deref());
            #[cfg(target_os = "macos")]
            if let Some(bundle) = previous.as_deref() {
                return_to_app(bundle);
            }
            let _ = sender.send(());
        })
        .is_err()
    {
        return;
    }
    let _ = receiver.recv();
}

fn restore_own_windows(app: &AppHandle, windows: &[(String, bool)], previous: Option<&str>) {
    for (label, was_visible) in windows {
        let Some(window) = app.get_webview_window(label) else {
            continue;
        };
        if *was_visible {
            if previous.is_some() {
                show_without_activating(&window);
            } else {
                // AppKit, not tao show(): this runs inside the waited main-thread callback.
                #[cfg(target_os = "macos")]
                focus_overlay(&window);
                #[cfg(not(target_os = "macos"))]
                let _ = window.show();
            }
        } else if own_window_visible(&window) {
            // Focusing the overlay activates the process and can surface the main window.
            #[cfg(target_os = "macos")]
            if let Some(ns_window) = retained(&window) {
                ns_window.orderOut(None);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = window.hide();
        }
    }
}

fn own_window_visible(window: &tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "macos")]
    {
        retained(window).is_some_and(|ns_window| ns_window.isVisible())
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.is_visible().unwrap_or(false)
    }
}

fn show_without_activating(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    if let Some(ns_window) = retained(window) {
        ns_window.orderFront(None);
        return;
    }
    let _ = window.show();
}

fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    // Already on the main thread: waiting for a queued callback never runs.
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_some() {
        return Some(work());
    }
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ = sender.send(work());
    })
    .ok()?;
    receiver.recv().ok()
}

#[cfg(target_os = "macos")]
fn dismiss_overlay(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        ns_window.orderOut(None);
    }
}

#[cfg(target_os = "macos")]
fn focus_overlay(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        ns_window.makeKeyAndOrderFront(None);
    }
}

#[cfg(target_os = "macos")]
fn show_passthrough(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        ns_window.setAlphaValue(1.0);
        ns_window.setIgnoresMouseEvents(true);
    }
}

#[cfg(target_os = "macos")]
fn exclude_from_capture(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        ns_window.setSharingType(objc2_app_kit::NSWindowSharingType::None);
    }
}

#[cfg(target_os = "macos")]
fn include_in_capture(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        ns_window.setSharingType(objc2_app_kit::NSWindowSharingType::ReadOnly);
    }
}

/// Show the overlay only when the page has painted this capture. A spare
/// window loads as soon as it is created and would otherwise reveal the
/// picture that was just pinned.
pub fn reveal_armed(window: &tauri::WebviewWindow, session_id: u64, active: Option<u64>) {
    let label = window.label();
    if !label.starts_with("screenshot-overlay-") || is_pinned(label) {
        return;
    }
    if armed_session(label) != Some(session_id) || active != Some(session_id) {
        return;
    }
    reveal(window);
}

pub fn reveal(window: &tauri::WebviewWindow) {
    // Scroll keeps the capture layer parked. A late ready event must not
    // bring that full-screen window back over the page.
    if CAPTURE_PARKED.load(Ordering::Acquire) {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        // The page has the picture. A late fallback must not park this window.
        mark_cover_revealed(window.label());
        restore_pending_frame(window);
        include_in_capture(window);
    }
    show_content(window);
    let _ = window.show();
    order_front(window);
    if wants_capture_focus(&window.label()) {
        let _ = window.set_focus();
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(ns_window) = retained(window) {
            ns_window.displayIfNeeded();
        }
        // The frozen frame stays in front until the webview has composited.
        schedule_cover_drop(window);
    }
}

fn wants_capture_focus(label: &str) -> bool {
    if is_pinned(label) {
        return false;
    }
    if label == "screenshot-overlay-1" {
        return true;
    }
    // The monitor's own overlay is the pin, so the spare window takes the keyboard.
    label.starts_with("screenshot-overlay-m") && is_pinned("screenshot-overlay-1")
}

fn arm(window: &tauri::WebviewWindow, covered: bool) {
    if CAPTURE_PARKED.load(Ordering::Acquire) {
        return;
    }
    // A cover is this capture, so the window can be on the desktop at once.
    // Without one, the page is still black: alpha 0 on this opaque window is a
    // black sheet, and the window stays off-screen instead.
    #[cfg(target_os = "macos")]
    let has_home = named_frame(&HOME_FRAMES, window.label()).is_some();
    #[cfg(not(target_os = "macos"))]
    let has_home = false;
    if should_show_frozen(covered, has_home) {
        #[cfg(target_os = "macos")]
        if let Some(home) = named_frame(&HOME_FRAMES, window.label()) {
            present_covered(window, home);
            return;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = named_frame(&HOME_FRAMES, window.label()) {
            remember_pending_frame(window.label(), home);
        }
        include_in_capture(window);
        show_content(window);
        hold_overlay_offscreen(window);
        return;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window.hide();
}

/// Put the covered window on its display without going through tao's show().
/// show() waits on the main queue, and this runs inside that queue.
#[cfg(target_os = "macos")]
fn present_covered(window: &tauri::WebviewWindow, home: (f64, f64, f64, f64)) {
    remember_pending_frame(window.label(), home);
    include_in_capture(window);
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setAlphaValue(1.0);
    // Clicks pass through the cover. Ignore them until the page has this frame,
    // so they cannot land on the previous pin.
    ns_window.setIgnoresMouseEvents(true);
    restore_pending_frame(window);
    order_front(window);
    if wants_capture_focus(window.label()) {
        focus_overlay(window);
    }
    if let Some(ns_window) = retained(window) {
        ns_window.setIgnoresMouseEvents(true);
        ns_window.displayIfNeeded();
    }
    schedule_present_timeout(window);
}

fn conceal(window: &tauri::WebviewWindow) {
    let label = window.label();
    forget_pending_frame(&label);
    disarm(&label);
    // Recording finishes on a background thread. AppKit throws if these run
    // there, and that exception aborts the process.
    #[cfg(target_os = "macos")]
    {
        order_out_on_main(window);
        // tao's hide() runs inline on the main thread. Inside a waited
        // main-thread callback that call deadlocks, so only queue it from
        // a background thread.
        if objc2::MainThreadMarker::new().is_none() {
            let _ = window.hide();
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window.hide();
}

#[cfg(target_os = "macos")]
fn order_out_window(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        remove_shot_cover(window);
        ns_window.setAlphaValue(1.0);
        ns_window.orderOut(None);
    }
}

#[cfg(target_os = "macos")]
fn order_out_on_main(window: &tauri::WebviewWindow) {
    if objc2::MainThreadMarker::new().is_some() {
        order_out_window(window);
        return;
    }
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let queued = app.clone();
    let _ = on_main(&app, move || {
        let Some(window) = queued.get_webview_window(&label) else {
            return;
        };
        order_out_window(&window);
    });
}

/// Order the overlay in at its real size, but off to the left, so the webview
/// can paint the screenshot before the window covers the desktop.
#[cfg(target_os = "macos")]
fn hold_overlay_offscreen(window: &tauri::WebviewWindow) {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let Some(ns_window) = retained(window) else {
        return;
    };
    let frame = ns_window.frame();
    if let Some(home) = capture_home_frame(
        frame.origin.x,
        frame.origin.y,
        frame.size.width,
        frame.size.height,
    ) {
        remember_pending_frame(&window.label(), home);
    }
    let width = frame.size.width.max(1.0);
    let height = frame.size.height.max(1.0);
    ns_window.setIgnoresMouseEvents(true);
    ns_window.setFrame_display(
        NSRect::new(
            NSPoint::new(OFFSCREEN_X, frame.origin.y),
            NSSize::new(width, height),
        ),
        false,
    );
    ns_window.orderFrontRegardless();
}

#[cfg(target_os = "macos")]
fn restore_pending_frame(window: &tauri::WebviewWindow) {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let Some((x, y, width, height)) = take_pending_frame(&window.label()) else {
        return;
    };
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setContentMinSize(NSSize::new(1.0, 1.0));
    ns_window.setContentMaxSize(NSSize::new(width.max(1.0), height.max(1.0)));
    ns_window.setFrame_display(
        NSRect::new(
            NSPoint::new(x, y),
            NSSize::new(width.max(1.0), height.max(1.0)),
        ),
        true,
    );
    ns_window.setContentMaxSize(NSSize::new(16_000.0, 16_000.0));
}

#[cfg(target_os = "macos")]
fn order_front(window: &tauri::WebviewWindow) {
    if let Some(ns_window) = retained(window) {
        ns_window.orderFrontRegardless();
    }
}

#[cfg(not(target_os = "macos"))]
fn order_front(window: &tauri::WebviewWindow) {
    let _ = window.set_always_on_top(true);
}

/// Shrink the live overlay to the selection. The page is already painted, so this
/// does not encode a PNG or open another window. Returns whether the page was cropped
/// in place; other platforms only move the window.
pub fn adopt_overlay(
    app: &AppHandle,
    label: &str,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
    crop_x: f64,
    crop_y: f64,
    page_w: f64,
    page_h: f64,
) -> Result<bool, ScreenshotError> {
    if !label.starts_with("screenshot-overlay-") || app.get_webview_window(label).is_none() {
        return Err(ScreenshotError::new("not_found"));
    }
    let left = logical_x(x, scale);
    let top = logical_y(y, scale);
    let frame_width = logical_span(width, scale);
    let frame_height = logical_span(height, scale);
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let owned = label.to_string();
        let cropped = on_main(&app.clone(), {
            let label = owned.clone();
            move || {
                let Some(window) = app_for_work.get_webview_window(&label) else {
                    return false;
                };
                remove_shot_cover(&window);
                disarm(&label);
                // Keep the webview filling the window. The page shifts the selection
                // to the origin itself, so the window shows that rectangle.
                raise_pin(&window, left, top, frame_width, frame_height);
                loosen_pin(&window);
                restore_page(&window);
                show_content(&window);
                order_front(&window);
                let _ = (crop_x, crop_y, page_w, page_h);
                true
            }
        });
        if cropped != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        remember_pin(&owned);
        queue_spare_overlay(app, &owned);
        return Ok(true);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let Some(window) = app.get_webview_window(label) else {
            return Err(ScreenshotError::new("not_found"));
        };
        disarm(label);
        raise_pin(&window, left, top, frame_width, frame_height);
        use tauri::{LogicalPosition, LogicalSize};
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(frame_width, frame_height));
        let _ = window.show();
        order_front(&window);
        remember_pin(label);
        queue_spare_overlay(app, label);
        let _ = (crop_x, crop_y, page_w, page_h);
        Ok(false)
    }
}

// The macOS capture surface stays opaque while parked. A cropped pin uses
// window alpha so the desktop, not the black capture backing, shows through.
pub fn set_overlay_opacity(
    window: tauri::WebviewWindow,
    opacity: f64,
) -> Result<(), ScreenshotError> {
    if !is_pinned(window.label()) || !(0.2..=1.0).contains(&opacity) {
        return Err(ScreenshotError::new("invalid_input"));
    }
    #[cfg(target_os = "macos")]
    {
        let app = window.app_handle().clone();
        return on_main(&app, move || {
            if !is_pinned(window.label()) {
                return Err(ScreenshotError::new("cancelled"));
            }
            let native = retained(&window).ok_or_else(|| ScreenshotError::new("not_found"))?;
            native.setAlphaValue(opacity);
            Ok(())
        })
        .ok_or_else(|| ScreenshotError::new("capture_failed"))?;
    }
    #[cfg(not(target_os = "macos"))]
    Err(ScreenshotError::new("unsupported"))
}

pub fn release_overlay(app: &AppHandle, label: &str) -> Result<(), ScreenshotError> {
    if !label.starts_with("screenshot-overlay-") {
        return Err(ScreenshotError::new("not_found"));
    }
    forget_pin(label);
    let Some(window) = app.get_webview_window(label) else {
        return Ok(());
    };
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let owned = label.to_string();
        let _ = on_main(&app.clone(), move || {
            let Some(window) = app_for_work.get_webview_window(&owned) else {
                return;
            };
            restore_page(&window);
        });
    }
    conceal(&window);
    Ok(())
}

#[cfg(target_os = "macos")]
fn largest_subview(
    content: &objc2_app_kit::NSView,
) -> Option<objc2::rc::Retained<objc2_app_kit::NSView>> {
    let subviews = content.subviews();
    if subviews.count() == 0 {
        return None;
    }
    let mut chosen = subviews.objectAtIndex(0);
    let mut best = {
        let size = chosen.frame().size;
        size.width * size.height
    };
    let mut index = 1;
    while index < subviews.count() {
        let view = subviews.objectAtIndex(index);
        let size = view.frame().size;
        let area = size.width * size.height;
        if area > best {
            best = area;
            chosen = view;
        }
        index += 1;
    }
    Some(chosen)
}

#[cfg(target_os = "macos")]
fn loosen_pin(window: &tauri::WebviewWindow) {
    use objc2_app_kit::NSWindowCollectionBehavior;
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setHasShadow(true);
    ns_window.setHidesOnDeactivate(false);
    ns_window.setMovable(true);
    ns_window.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
}

#[cfg(target_os = "macos")]
fn restore_page(window: &tauri::WebviewWindow) {
    use objc2_app_kit::NSAutoresizingMaskOptions;
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let Some(ns_window) = retained(window) else {
        return;
    };
    let Some(content) = ns_window.contentView() else {
        return;
    };
    let Some(page) = largest_subview(&content) else {
        return;
    };
    let size = content.frame().size;
    page.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    page.setFrame(NSRect::new(
        NSPoint::new(0.0, 0.0),
        NSSize::new(size.width.max(1.0), size.height.max(1.0)),
    ));
}

pub fn show_pin(
    app: &AppHandle,
    slot: u8,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
) -> Result<(), ScreenshotError> {
    let label = format!("screenshot-pin-{slot}");
    let left = logical_x(x, scale);
    let top = logical_y(y, scale);
    let frame_width = logical_span(width, scale);
    let frame_height = logical_span(height, scale);
    if app.get_webview_window(&label).is_none() {
        create_pin_window(app, &label, left, top, frame_width, frame_height)?;
    }
    clear_pin_click_through(slot);
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let label = label.clone();
        let shown = on_main(&app.clone(), move || {
            let Some(window) = app_for_work.get_webview_window(&label) else {
                return false;
            };
            // Floating level stays under the screensaver overlay. The page can
            // paint the image there; direct AppKit calls avoid tao's show().
            raise_pin(&window, left, top, frame_width, frame_height);
            restore_page(&window);
            show_content(&window);
            order_front(&window);
            hold_overlays_above(&app_for_work);
            true
        });
        if shown != Some(true) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri::{LogicalPosition, LogicalSize};
        let Some(window) = app.get_webview_window(&label) else {
            return Err(ScreenshotError::new("capture_failed"));
        };
        raise_pin(&window, left, top, frame_width, frame_height);
        let _ = window.set_position(LogicalPosition::new(left, top));
        let _ = window.set_size(LogicalSize::new(frame_width, frame_height));
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.show();
        order_front(&window);
        Ok(())
    }
}

pub fn conceal_pin(app: &AppHandle, slot: u8) {
    clear_pin_click_through(slot);
    apply_pin_mouse_ignore(app, slot, false);
    if let Some(window) = app.get_webview_window(&format!("screenshot-pin-{slot}")) {
        conceal(&window);
    }
}

/// Swap the pin's width and height and keep its center. A quarter turn uses this
/// so the picture still fills the window.
pub fn rotate_pin(app: &AppHandle, slot: u8) -> Result<(), ScreenshotError> {
    let label = format!("screenshot-pin-{slot}");
    if app.get_webview_window(&label).is_none() {
        return Err(ScreenshotError::new("not_found"));
    }
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        let rotated = on_main(app, move || {
            let Some(window) = app_for_work.get_webview_window(&label) else {
                return false;
            };
            let Some(ns_window) = retained(&window) else {
                return false;
            };
            let frame = ns_window.frame();
            let (x, y, width, height) = rotated_pin_frame(
                frame.origin.x,
                frame.origin.y,
                frame.size.width,
                frame.size.height,
            );
            apply_frame(&ns_window, x, y, width, height, true);
            restore_page(&window);
            true
        });
        if rotated != Some(true) {
            return Err(ScreenshotError::new("not_found"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri::{LogicalPosition, LogicalSize};
        let Some(window) = app.get_webview_window(&label) else {
            return Err(ScreenshotError::new("not_found"));
        };
        let scale = window.scale_factor().unwrap_or(1.0).max(1.0);
        let position = window
            .outer_position()
            .map_err(|_| ScreenshotError::new("capture_failed"))?;
        let size = window
            .inner_size()
            .map_err(|_| ScreenshotError::new("capture_failed"))?;
        let (x, y, width, height) = rotated_pin_frame(
            f64::from(position.x) / scale,
            f64::from(position.y) / scale,
            f64::from(size.width) / scale,
            f64::from(size.height) / scale,
        );
        window
            .set_size(LogicalSize::new(width, height))
            .map_err(|_| ScreenshotError::new("capture_failed"))?;
        window
            .set_position(LogicalPosition::new(x, y))
            .map_err(|_| ScreenshotError::new("capture_failed"))?;
        Ok(())
    }
}

pub fn set_pin_click_through(
    app: &AppHandle,
    slot: u8,
    enabled: bool,
) -> Result<(), ScreenshotError> {
    let index = pin_index(slot).ok_or_else(|| ScreenshotError::new("not_found"))?;
    if app
        .get_webview_window(&format!("screenshot-pin-{slot}"))
        .is_none()
    {
        return Err(ScreenshotError::new("not_found"));
    }
    if enabled && !pin_click_through_recoverable() {
        return Err(ScreenshotError::with_params(
            "unsupported",
            serde_json::json!({ "reason": "pin_click_through" }),
        ));
    }
    {
        let mut flags = PIN_CLICK_THROUGH
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        flags[index] = enabled;
    }
    apply_pin_mouse_ignore(app, slot, enabled);
    if enabled {
        start_pin_click_poll(app.clone());
    }
    Ok(())
}

fn create_pin_window(
    app: &AppHandle,
    label: &str,
    left: f64,
    top: f64,
    frame_width: f64,
    frame_height: f64,
) -> Result<tauri::WebviewWindow, ScreenshotError> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html?view=pin".into()))
        .title("Pixo")
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .accept_first_mouse(true)
        .position(left, top)
        .inner_size(frame_width, frame_height)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .build()
        .map_err(|error| {
            eprintln!("screenshot pin: {error}");
            ScreenshotError::new("capture_failed")
        })
}

fn pin_index(slot: u8) -> Option<usize> {
    let index = slot.checked_sub(1)? as usize;
    (index < 8).then_some(index)
}

fn rotated_pin_frame(x: f64, y: f64, width: f64, height: f64) -> (f64, f64, f64, f64) {
    let next_width = height.max(1.0);
    let next_height = width.max(1.0);
    (
        x + (width - next_width) / 2.0,
        y + (height - next_height) / 2.0,
        next_width,
        next_height,
    )
}

fn pin_click_through_recoverable() -> bool {
    if super::capture::is_wayland() {
        return false;
    }
    true
}

fn clear_pin_click_through(slot: u8) {
    let Some(index) = pin_index(slot) else {
        return;
    };
    let mut flags = PIN_CLICK_THROUGH
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    flags[index] = false;
}

fn any_pin_click_through() -> bool {
    PIN_CLICK_THROUGH
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .any(|enabled| *enabled)
}

fn pin_click_through_enabled(slot: u8) -> bool {
    pin_index(slot).is_some_and(|index| {
        PIN_CLICK_THROUGH
            .lock()
            .unwrap_or_else(|error| error.into_inner())[index]
    })
}

fn apply_pin_mouse_ignore(app: &AppHandle, slot: u8, ignore: bool) {
    let label = format!("screenshot-pin-{slot}");
    let app_for_work = app.clone();
    let _ = on_main(app, move || {
        let Some(window) = app_for_work.get_webview_window(&label) else {
            return;
        };
        #[cfg(target_os = "macos")]
        if let Some(ns_window) = retained(&window) {
            ns_window.setIgnoresMouseEvents(ignore);
            return;
        }
        let _ = window.set_ignore_cursor_events(ignore);
    });
}

fn start_pin_click_poll(app: AppHandle) {
    if PIN_CLICK_POLL.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(40));
            if !any_pin_click_through() {
                PIN_CLICK_POLL.store(false, Ordering::SeqCst);
                if any_pin_click_through() && !PIN_CLICK_POLL.swap(true, Ordering::SeqCst) {
                    continue;
                }
                break;
            }
            let app_for_work = app.clone();
            let _ = on_main(&app, move || refresh_pin_click_through(&app_for_work));
        }
    });
}

fn refresh_pin_click_through(app: &AppHandle) {
    let restore = pin_restore_held();
    for slot in 1..=8 {
        if !pin_click_through_enabled(slot) {
            continue;
        }
        let over = pin_contains_pointer(app, slot);
        apply_pin_mouse_ignore_now(app, slot, !(restore && over));
    }
}

fn apply_pin_mouse_ignore_now(app: &AppHandle, slot: u8, ignore: bool) {
    let Some(window) = app.get_webview_window(&format!("screenshot-pin-{slot}")) else {
        return;
    };
    #[cfg(target_os = "macos")]
    if let Some(ns_window) = retained(&window) {
        ns_window.setIgnoresMouseEvents(ignore);
        return;
    }
    let _ = window.set_ignore_cursor_events(ignore);
}

#[cfg(target_os = "macos")]
fn pin_restore_held() -> bool {
    use objc2_app_kit::NSEvent;
    NSEvent::modifierFlags_class().contains(objc2_app_kit::NSEventModifierFlags::Option)
}

#[cfg(target_os = "windows")]
fn pin_restore_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_MENU};
    unsafe { GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000 != 0 }
}

#[cfg(target_os = "linux")]
fn pin_restore_held() -> bool {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{ConnectionExt, KeyButMask};

    if super::capture::is_wayland() {
        return false;
    }
    let Ok((connection, screen_index)) = x11rb::connect(None) else {
        return false;
    };
    let Some(root) = connection
        .setup()
        .roots
        .get(screen_index)
        .map(|screen| screen.root)
    else {
        return false;
    };
    connection
        .query_pointer(root)
        .ok()
        .and_then(|cookie| cookie.reply().ok())
        .is_some_and(|reply| reply.mask.contains(KeyButMask::MOD1))
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn pin_restore_held() -> bool {
    false
}

#[cfg(target_os = "macos")]
fn pin_contains_pointer(app: &AppHandle, slot: u8) -> bool {
    use objc2_app_kit::NSEvent;
    let Some(window) = app.get_webview_window(&format!("screenshot-pin-{slot}")) else {
        return false;
    };
    let Some(ns_window) = retained(&window) else {
        return false;
    };
    let frame = ns_window.frame();
    let point = NSEvent::mouseLocation();
    point.x >= frame.origin.x
        && point.x <= frame.origin.x + frame.size.width
        && point.y >= frame.origin.y
        && point.y <= frame.origin.y + frame.size.height
}

#[cfg(not(target_os = "macos"))]
fn pin_contains_pointer(app: &AppHandle, slot: u8) -> bool {
    let Some((x, y)) = super::capture::desktop_cursor() else {
        return false;
    };
    let Some(window) = app.get_webview_window(&format!("screenshot-pin-{slot}")) else {
        return false;
    };
    let Ok(position) = window.outer_position() else {
        return false;
    };
    let Ok(size) = window.outer_size() else {
        return false;
    };
    x >= f64::from(position.x)
        && y >= f64::from(position.y)
        && x <= f64::from(position.x) + f64::from(size.width)
        && y <= f64::from(position.y) + f64::from(size.height)
}

#[cfg(target_os = "macos")]
fn hold_overlays_above(app: &AppHandle) {
    use objc2_app_kit::NSScreenSaverWindowLevel;
    for slot in 1..=8 {
        let Some(overlay) = app.get_webview_window(&format!("screenshot-overlay-{slot}")) else {
            continue;
        };
        let Some(ns_window) = retained(&overlay) else {
            continue;
        };
        // A finished capture is only ordered out. Its page is cleared, so
        // bringing that full-screen window back paints the desktop black.
        if !keep_overlay_above_pin(ns_window.isVisible(), ns_window.alphaValue()) {
            continue;
        }
        ns_window.setLevel(NSScreenSaverWindowLevel);
        ns_window.orderFrontRegardless();
    }
}

#[cfg(target_os = "macos")]
fn raise_overlay(window: &tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) {
    prepare_capture_window(window);
    let Some(ns_window) = retained(window) else {
        return;
    };
    place_frame(&ns_window, x, y, width, height);
}

#[cfg(target_os = "macos")]
fn fullscreen_overlay_behavior() -> objc2_app_kit::NSWindowCollectionBehavior {
    use objc2_app_kit::NSWindowCollectionBehavior;
    // CanJoinAllSpaces alone leaves a new window on the desktop Space.
    // The fullscreen Space of the app in front, including on an extended
    // display, only admits a window that can join that app.
    NSWindowCollectionBehavior::CanJoinAllSpaces
        | NSWindowCollectionBehavior::FullScreenAuxiliary
        | NSWindowCollectionBehavior::Stationary
        | NSWindowCollectionBehavior::CanJoinAllApplications
}

#[cfg(target_os = "macos")]
fn prepare_capture_window(window: &tauri::WebviewWindow) {
    use objc2_app_kit::NSScreenSaverWindowLevel;
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setLevel(NSScreenSaverWindowLevel);
    ns_window.setCollectionBehavior(fullscreen_overlay_behavior());
    ns_window.setHidesOnDeactivate(false);
    ns_window.setMovable(false);
}

/// Put the recording clock and selection frame back onto the Space that is
/// in front after the capture overlay leaves. A window ordered in while the
/// overlay was key can stay on the desktop Space and only show up after the
/// fullscreen app exits.
pub fn restick_record_chrome(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let app_for_work = app.clone();
        on_main(app, move || restick_record_chrome_now(&app_for_work));
        let delayed = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let app_for_work = delayed.clone();
            on_main(&delayed, move || restick_record_chrome_now(&app_for_work));
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
}

#[cfg(target_os = "macos")]
fn restick_record_chrome_now(app: &AppHandle) {
    for label in FRAME_LABELS {
        if let Some(window) = app.get_webview_window(label) {
            stick_visible_capture_window(&window);
        }
    }
    // The bar sits just outside the selection. Raise it after the frame so the
    // stop button and its hover tip stay above the outline.
    if let Some(window) = app.get_webview_window(RECORDER_LABEL) {
        stick_visible_capture_window(&window);
    }
    if let Some(window) = app.get_webview_window(CAMERA_LABEL) {
        if retained(&window).is_some_and(|ns_window| ns_window.isVisible()) {
            super::macos_chrome::promote(&window);
            raise_camera_level(&window);
            order_front(&window);
            raise_camera_level(&window);
        }
    }
}

#[cfg(target_os = "macos")]
fn stick_visible_capture_window(window: &tauri::WebviewWindow) {
    let Some(ns_window) = retained(window) else {
        return;
    };
    if !ns_window.isVisible() {
        return;
    }
    super::macos_chrome::promote(window);
    prepare_capture_window(window);
    order_front(window);
    prepare_capture_window(window);
}

#[cfg(target_os = "macos")]
fn raise_camera_level(window: &tauri::WebviewWindow) {
    use objc2_app_kit::NSScreenSaverWindowLevel;
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setLevel(NSScreenSaverWindowLevel + 1);
    ns_window.setCollectionBehavior(fullscreen_overlay_behavior());
    ns_window.setHidesOnDeactivate(false);
}

/// Remember the desktop rect and move the window off to the left at that size.
/// A spare overlay's webview is still black here; putting it on the display flashes.
#[cfg(target_os = "macos")]
fn park_capture_offscreen(window: &tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) {
    let Some(ns_window) = retained(window) else {
        return;
    };
    let Some((home_x, home_y, home_w, home_h)) = desktop_rect(x, y, width, height) else {
        place_frame(&ns_window, x, y, width, height);
        return;
    };
    remember_named_frame(
        &HOME_FRAMES,
        &window.label(),
        (home_x, home_y, home_w, home_h),
    );
    apply_frame(&ns_window, OFFSCREEN_X, home_y, home_w, home_h, false);
}

#[cfg(target_os = "macos")]
const SHOT_COVER_TAG: isize = 910_241;

/// Which cover is current. A late drop must not peel off the next capture.
#[cfg(target_os = "macos")]
static COVER_TICKETS: Mutex<Vec<(String, u64)>> = Mutex::new(Vec::new());

#[cfg(target_os = "macos")]
static COVER_NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Covers whose page has called reveal. The fallback must not park those.
#[cfg(target_os = "macos")]
static REVEALED_COVERS: Mutex<Vec<(String, u64)>> = Mutex::new(Vec::new());

#[cfg(target_os = "macos")]
fn note_cover(label: &str) -> u64 {
    let ticket = COVER_NEXT.fetch_add(1, Ordering::Relaxed);
    let mut tickets = COVER_TICKETS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if let Some(existing) = tickets.iter_mut().find(|(name, _)| name == label) {
        existing.1 = ticket;
        return ticket;
    }
    tickets.push((label.to_string(), ticket));
    ticket
}

#[cfg(target_os = "macos")]
fn cover_ticket(label: &str) -> Option<u64> {
    COVER_TICKETS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .find(|(name, _)| name == label)
        .map(|(_, ticket)| *ticket)
}

/// The current capture, drawn in front of the webview. Clicks pass through.
/// A reused window still has the last pin in its webview until that view composites.
#[cfg(target_os = "macos")]
mod shot_cover {
    use objc2::rc::Retained;
    use objc2::{MainThreadOnly, define_class, msg_send};
    use objc2_app_kit::{NSImage, NSImageView, NSView};
    use objc2_foundation::{NSPoint, NSRect};

    define_class!(
        #[unsafe(super(NSImageView))]
        #[thread_kind = MainThreadOnly]
        #[name = "PixoShotCover"]
        pub(super) struct ShotCover;

        impl ShotCover {
            #[unsafe(method_id(hitTest:))]
            fn hit_test(&self, _point: NSPoint) -> Option<Retained<NSView>> {
                None
            }
        }
    );

    impl ShotCover {
        pub(super) fn new(
            marker: objc2::MainThreadMarker,
            frame: NSRect,
            image: &NSImage,
        ) -> Retained<Self> {
            let this = Self::alloc(marker).set_ivars(());
            let this: Retained<Self> = unsafe { msg_send![super(this), initWithFrame: frame] };
            let view: &NSImageView = &this;
            view.setImage(Some(image));
            view.setEditable(false);
            // Fill the window. A gap would show the previous pin underneath.
            let _: () = unsafe { msg_send![&*this, setImageScaling: 1usize] };
            this
        }
    }
}

/// Paint this capture in front of the webview. The webview keeps the previous
/// pin until it composites, and that layer is what used to flash on screen.
#[cfg(target_os = "macos")]
fn install_shot_cover(window: &tauri::WebviewWindow, encoded: &[u8]) -> bool {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSBitmapImageRep, NSDeviceRGBColorSpace, NSImage, NSView};
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let Ok((width, height, _)) = super::frame::header(encoded) else {
        return false;
    };
    let pixels = &encoded[16..];
    let Some(marker) = MainThreadMarker::new() else {
        return false;
    };
    let Some(ns_window) = retained(window) else {
        return false;
    };
    let Some(content) = ns_window.contentView() else {
        return false;
    };
    remove_shot_cover(window);
    let row = (width as usize).saturating_mul(4);
    if height == 0 || pixels.len() != row.saturating_mul(height as usize) {
        return false;
    }
    let Some(rep) = (unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(),
            std::ptr::null_mut(),
            width as isize,
            height as isize,
            8,
            4,
            true,
            false,
            NSDeviceRGBColorSpace,
            row as isize,
            32,
        )
    }) else {
        return false;
    };
    let dest = rep.bitmapData();
    if dest.is_null() {
        return false;
    }
    let stride = rep.bytesPerRow().max(0) as usize;
    unsafe {
        if stride == row {
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), dest, pixels.len());
        } else if stride > row {
            for line in 0..height as usize {
                std::ptr::copy_nonoverlapping(
                    pixels.as_ptr().add(line * row),
                    dest.add(line * stride),
                    row,
                );
            }
        } else {
            return false;
        }
    }
    let mut bounds = content.bounds();
    if bounds.size.width < 2.0 || bounds.size.height < 2.0 {
        let frame = ns_window.frame();
        bounds.size = frame.size;
    }
    let image = NSImage::initWithSize(
        NSImage::alloc(),
        NSSize::new(bounds.size.width.max(1.0), bounds.size.height.max(1.0)),
    );
    image.addRepresentation(&rep);
    let frame = NSRect::new(
        NSPoint::new(0.0, 0.0),
        NSSize::new(bounds.size.width.max(1.0), bounds.size.height.max(1.0)),
    );
    let cover = shot_cover::ShotCover::new(marker, frame, &image);
    let cover_view: &NSView = &cover;
    cover_view.setAutoresizingMask(
        objc2_app_kit::NSAutoresizingMaskOptions::ViewWidthSizable
            | objc2_app_kit::NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    unsafe {
        let _: () = objc2::msg_send!(&*cover, setTag: SHOT_COVER_TAG);
    }
    content.addSubview_positioned_relativeTo(
        cover_view,
        objc2_app_kit::NSWindowOrderingMode::Above,
        None,
    );
    note_cover(&window.label());
    clear_webview_page(&content);
    true
}

#[cfg(target_os = "macos")]
fn mark_cover_revealed(label: &str) {
    let Some(ticket) = cover_ticket(label) else {
        return;
    };
    let mut revealed = REVEALED_COVERS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if let Some(existing) = revealed.iter_mut().find(|(name, _)| name == label) {
        existing.1 = ticket;
        return;
    }
    revealed.push((label.to_string(), ticket));
}

#[cfg(target_os = "macos")]
fn cover_was_revealed(label: &str, ticket: u64) -> bool {
    REVEALED_COVERS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .any(|(name, current)| name == label && *current == ticket)
}

/// The page normally takes over within a frame or two. If it never does, the
/// frozen sheet must not stay on top of the desktop.
#[cfg(target_os = "macos")]
fn schedule_present_timeout(window: &tauri::WebviewWindow) {
    let label = window.label().to_string();
    let Some(ticket) = cover_ticket(&label) else {
        return;
    };
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(8));
        let queued = app.clone();
        let _ = app.run_on_main_thread(move || {
            if !should_park_unrevealed(
                cover_ticket(&label),
                cover_was_revealed(&label, ticket),
                is_pinned(&label),
                CAPTURE_PARKED.load(Ordering::Acquire),
                ticket,
            ) {
                return;
            }
            let Some(window) = queued.get_webview_window(&label) else {
                return;
            };
            hold_overlay_offscreen(&window);
        });
    });
}

/// Take the stand-in down once the window has been on screen long enough for
/// the webview to replace it. Until then the stand-in is this capture, not the pin.
#[cfg(target_os = "macos")]
fn schedule_cover_drop(window: &tauri::WebviewWindow) {
    let label = window.label().to_string();
    let Some(ticket) = cover_ticket(&label) else {
        return;
    };
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(120));
        let queued = app.clone();
        let _ = app.run_on_main_thread(move || {
            if cover_ticket(&label) != Some(ticket) || is_pinned(&label) {
                return;
            }
            let Some(window) = queued.get_webview_window(&label) else {
                return;
            };
            remove_shot_cover(&window);
        });
    });
}

/// Let the page show the frozen frame sitting behind the webview. The page
/// background is transparent, so an opaque under-page color would still be black.
#[cfg(target_os = "macos")]
fn clear_webview_page(view: &objc2_app_kit::NSView) {
    use objc2_foundation::NSObjectProtocol;
    let setter = objc2::sel!(setUnderPageBackgroundColor:);
    if view.respondsToSelector(setter) {
        let color: *mut objc2::runtime::AnyObject =
            unsafe { objc2::msg_send![objc2::class!(NSColor), clearColor] };
        if !color.is_null() {
            unsafe {
                let _: () = objc2::msg_send![view, setUnderPageBackgroundColor: color];
            }
        }
        let opaque = objc2::sel!(setOpaque:);
        if view.respondsToSelector(opaque) {
            unsafe {
                let _: () = objc2::msg_send![view, setOpaque: false];
            }
        }
        return;
    }
    let subviews = view.subviews();
    let mut index = 0;
    while index < subviews.count() {
        clear_webview_page(&subviews.objectAtIndex(index));
        index += 1;
    }
}

#[cfg(target_os = "macos")]
fn remove_shot_cover(window: &tauri::WebviewWindow) {
    use objc2::ClassType;
    use objc2_app_kit::NSImageView;
    use objc2_foundation::NSObjectProtocol;
    let Some(ns_window) = retained(window) else {
        return;
    };
    let Some(content) = ns_window.contentView() else {
        return;
    };
    let subviews = content.subviews();
    let mut index = 0;
    while index < subviews.count() {
        let view = subviews.objectAtIndex(index);
        index += 1;
        if !view.isKindOfClass(NSImageView::class()) {
            continue;
        }
        let tag: isize = unsafe { objc2::msg_send![&*view, tag] };
        if tag == SHOT_COVER_TAG {
            view.removeFromSuperview();
            return;
        }
    }
}

fn queue_spare_overlay(app: &AppHandle, pinned_label: &str) {
    let Some(slot) = monitor_slot(pinned_label) else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let layout = super::capture::monitor_layout();
        let Some(monitor) = layout.into_iter().nth(slot) else {
            return;
        };
        let queued = app.clone();
        let _ = app.run_on_main_thread(move || {
            warm_spare_window(&queued, slot, &monitor);
        });
    });
}

fn warm_spare_window(app: &AppHandle, slot: usize, monitor: &super::capture::MonitorLayout) {
    let label = spare_overlay_label(app, slot);
    if is_pinned(&label) || app.get_webview_window(&label).is_some() {
        return;
    }
    let _ = create_overlay(
        app,
        &label,
        monitor.origin_x,
        monitor.origin_y,
        monitor.width,
        monitor.height,
        monitor.scale_factor,
        Some(slot),
    );
}

#[cfg(not(target_os = "macos"))]
fn raise_overlay(window: &tauri::WebviewWindow, _x: f64, _y: f64, _width: f64, _height: f64) {
    let _ = window.set_always_on_top(true);
}

#[cfg(target_os = "macos")]
fn raise_pin(window: &tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) {
    use objc2_app_kit::NSFloatingWindowLevel;
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setLevel(NSFloatingWindowLevel);
    ns_window.setHidesOnDeactivate(false);
    ns_window.setMovable(true);
    place_frame(&ns_window, x, y, width, height);
}

#[cfg(not(target_os = "macos"))]
fn raise_pin(window: &tauri::WebviewWindow, _x: f64, _y: f64, _width: f64, _height: f64) {
    let _ = window.set_always_on_top(true);
}

#[cfg(target_os = "macos")]
fn desktop_rect(x: f64, y: f64, width: f64, height: f64) -> Option<(f64, f64, f64, f64)> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSScreen;
    let main_height = primary_height()?;
    let origin_y = appkit_origin_y(y, height, main_height);
    let mut rect = (x, origin_y, width, height);
    let Some(marker) = MainThreadMarker::new() else {
        return Some(rect);
    };
    let screens = NSScreen::screens(marker);
    let mut index = 0;
    while index < screens.count() {
        let screen = screens.objectAtIndex(index);
        index += 1;
        let frame = screen.frame();
        let same_screen = (frame.origin.x - x).abs() < 1.0
            && (frame.origin.y - origin_y).abs() < 1.0
            && (frame.size.width - width).abs() < 1.0
            && (frame.size.height - height).abs() < 1.0;
        if same_screen {
            rect = (
                frame.origin.x,
                frame.origin.y,
                frame.size.width,
                frame.size.height,
            );
            break;
        }
    }
    Some(rect)
}

#[cfg(target_os = "macos")]
fn apply_frame(
    window: &objc2_app_kit::NSWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    display: bool,
) {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    // A reused window keeps the previous result size unless the content limit
    // is lowered before setFrame.
    window.setContentMinSize(NSSize::new(1.0, 1.0));
    window.setContentMaxSize(NSSize::new(width.max(1.0), height.max(1.0)));
    window.setFrame_display(
        NSRect::new(
            NSPoint::new(x, y),
            NSSize::new(width.max(1.0), height.max(1.0)),
        ),
        display,
    );
    window.setContentMaxSize(NSSize::new(16_000.0, 16_000.0));
}

#[cfg(target_os = "macos")]
fn place_frame(window: &objc2_app_kit::NSWindow, x: f64, y: f64, width: f64, height: f64) {
    let Some((x, y, width, height)) = desktop_rect(x, y, width, height) else {
        return;
    };
    let display = objc2::MainThreadMarker::new().is_some();
    apply_frame(window, x, y, width, height, display);
}

#[cfg(target_os = "macos")]
fn primary_height() -> Option<f64> {
    let bounds = unsafe { CGDisplayBounds(CGMainDisplayID()) };
    if bounds.size.height > 1.0 {
        Some(bounds.size.height)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Clone, Copy)]
struct CGPoint {
    x: f64,
    y: f64,
}

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Clone, Copy)]
struct CGSize {
    width: f64,
    height: f64,
}

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Clone, Copy)]
struct CGRect {
    origin: CGPoint,
    size: CGSize,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGMainDisplayID() -> u32;
    fn CGDisplayBounds(display: u32) -> CGRect;
}

#[cfg(target_os = "macos")]
fn show_content(window: &tauri::WebviewWindow) {
    let Some(ns_window) = retained(window) else {
        return;
    };
    ns_window.setIgnoresMouseEvents(false);
    ns_window.setAlphaValue(1.0);
}

#[cfg(not(target_os = "macos"))]
fn show_content(_window: &tauri::WebviewWindow) {}

#[cfg(target_os = "macos")]
fn retained(window: &tauri::WebviewWindow) -> Option<objc2::rc::Retained<objc2_app_kit::NSWindow>> {
    let raw = window.ns_window().ok()?;
    unsafe { objc2::rc::Retained::retain(raw.cast::<objc2_app_kit::NSWindow>()) }
}

#[cfg(target_os = "macos")]
struct OverlayPolicy {
    app: objc2::rc::Retained<objc2_app_kit::NSApplication>,
    previous: isize,
}

#[cfg(target_os = "macos")]
impl OverlayPolicy {
    fn acquire() -> Option<Self> {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};
        let marker = MainThreadMarker::new()?;
        let app = NSApplication::sharedApplication(marker);
        let previous = app.activationPolicy().0;
        if previous != NSApplicationActivationPolicy::Accessory.0 {
            let _ = app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        }
        Some(Self { app, previous })
    }
}

#[cfg(target_os = "macos")]
impl Drop for OverlayPolicy {
    fn drop(&mut self) {
        use objc2_app_kit::NSApplicationActivationPolicy;
        if self.previous != NSApplicationActivationPolicy::Accessory.0 {
            let _ = self
                .app
                .setActivationPolicy(NSApplicationActivationPolicy(self.previous));
        }
    }
}

#[cfg(not(target_os = "macos"))]
struct OverlayPolicy;

#[cfg(not(target_os = "macos"))]
impl OverlayPolicy {
    fn acquire() -> Option<Self> {
        Some(Self)
    }
}

#[cfg(target_os = "macos")]
fn read_other_front_bundle() -> Option<String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSRunningApplication, NSWorkspace};
    let _marker = MainThreadMarker::new()?;
    let front = NSWorkspace::sharedWorkspace().frontmostApplication()?;
    let front_id = front.bundleIdentifier()?.to_string();
    let own_id = NSRunningApplication::currentApplication()
        .bundleIdentifier()?
        .to_string();
    (front_id != own_id).then_some(front_id)
}

#[cfg(target_os = "macos")]
fn return_to_app(bundle_id: &str) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSApplicationActivationOptions, NSRunningApplication};
    use objc2_foundation::NSString;
    let apps = NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(
        bundle_id,
    ));
    if apps.count() > 0 {
        let _ = apps
            .objectAtIndex(0)
            .activateWithOptions(NSApplicationActivationOptions::empty());
    }
    let Some(marker) = MainThreadMarker::new() else {
        return;
    };
    if front_is_ours() {
        NSApplication::sharedApplication(marker).deactivate();
    }
}

#[cfg(target_os = "macos")]
fn front_is_ours() -> bool {
    use objc2_app_kit::{NSRunningApplication, NSWorkspace};
    let Some(front) = NSWorkspace::sharedWorkspace().frontmostApplication() else {
        return false;
    };
    let Some(front_id) = front.bundleIdentifier() else {
        return false;
    };
    NSRunningApplication::currentApplication()
        .bundleIdentifier()
        .is_some_and(|own| own.to_string() == front_id.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn camera_page_keeps_the_device_in_the_query() {
        assert_eq!(super::camera_page(""), "index.html?view=camera");
        assert_eq!(super::camera_page("  "), "index.html?view=camera");
        assert_eq!(
            super::camera_page("abc"),
            "index.html?view=camera&device=abc"
        );
        assert_eq!(
            super::camera_page("a b/c"),
            "index.html?view=camera&device=a%20b%2Fc"
        );
    }

    use super::appkit_origin_y;

    #[test]
    fn overlay_frame_covers_each_display_including_the_menu_bar() {
        assert_eq!(appkit_origin_y(0.0, 982.0, 982.0), 0.0);
        assert_eq!(appkit_origin_y(-56.0, 1080.0, 982.0), -42.0);
    }

    #[test]
    fn frozen_capture_stays_offscreen_until_its_cover_has_a_home() {
        assert!(super::should_show_frozen(true, true));
        assert!(!super::should_show_frozen(false, true));
        assert!(!super::should_show_frozen(true, false));
    }

    #[test]
    fn an_unrevealed_cover_is_the_only_one_that_leaves_the_desktop() {
        assert!(super::should_park_unrevealed(
            Some(3),
            false,
            false,
            false,
            3
        ));
        assert!(!super::should_park_unrevealed(
            Some(3),
            true,
            false,
            false,
            3
        ));
        assert!(!super::should_park_unrevealed(
            Some(4),
            false,
            false,
            false,
            3
        ));
        assert!(!super::should_park_unrevealed(
            Some(3),
            false,
            true,
            false,
            3
        ));
        assert!(!super::should_park_unrevealed(
            Some(3),
            false,
            false,
            true,
            3
        ));
    }

    #[test]
    fn a_hidden_capture_does_not_cover_the_desktop_when_pinning() {
        assert!(super::keep_overlay_above_pin(true, 1.0));
        assert!(!super::keep_overlay_above_pin(false, 1.0));
        assert!(!super::keep_overlay_above_pin(true, 0.0));
    }

    #[test]
    fn offscreen_overlay_is_not_remembered_as_the_desktop_frame() {
        assert_eq!(
            super::capture_home_frame(0.0, 0.0, 1440.0, 900.0),
            Some((0.0, 0.0, 1440.0, 900.0))
        );
        assert_eq!(
            super::capture_home_frame(-20_000.0, 40.0, 1440.0, 900.0),
            None
        );
        assert_eq!(super::capture_home_frame(0.0, 0.0, 1.0, 1.0), None);
    }

    #[test]
    fn overlay_ready_follows_the_session_that_armed_the_window() {
        let label = "screenshot-overlay-arm-test";
        super::remember_armed(label, 7);
        assert_eq!(super::armed_session(label), Some(7));
        super::remember_armed(label, 8);
        assert_eq!(super::armed_session(label), Some(8));
        super::disarm(label);
        assert_eq!(super::armed_session(label), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn shot_cover_class_matches_its_superclass() {
        use objc2::ClassType;
        // Registers the class and checks the hitTest override against NSImageView.
        let _ = super::shot_cover::ShotCover::class();
    }

    #[test]
    fn spare_overlay_keeps_its_monitor_slot() {
        assert_eq!(super::monitor_slot("screenshot-overlay-1"), Some(0));
        assert_eq!(super::monitor_slot("screenshot-overlay-2"), Some(1));
        assert_eq!(super::monitor_slot("screenshot-overlay-m0-1"), Some(0));
        assert_eq!(super::monitor_slot("screenshot-overlay-m2-4"), Some(2));
        assert_eq!(
            super::monitor_slot("screenshot-overlay-m0-overflow"),
            Some(0)
        );
        assert_eq!(super::monitor_slot("screenshot-pin-1"), None);
    }

    #[test]
    fn quarter_turn_swaps_the_pin_and_keeps_its_center() {
        let (x, y, width, height) = super::rotated_pin_frame(10.0, 20.0, 80.0, 40.0);
        assert_eq!((width, height), (40.0, 80.0));
        assert_eq!((x + width / 2.0, y + height / 2.0), (50.0, 40.0));
        let (x, y, width, height) = super::rotated_pin_frame(x, y, width, height);
        assert_eq!((x, y, width, height), (10.0, 20.0, 80.0, 40.0));
    }
}
