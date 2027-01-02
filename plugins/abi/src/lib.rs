use std::ffi::{c_char, c_void};

/// Host function table passed to `pixo_plugin_start`. Layout is `repr(C)` so the
/// host and the plugin can each link this crate statically.
#[repr(C)]
pub struct HostFns {
    pub size: usize,
    pub api: u32,
    pub user: *mut c_void,
    pub emit: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> i32,
    pub data_dir: unsafe extern "C" fn(*mut c_void, *mut u8, usize) -> isize,
    pub op: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char, *mut *mut c_char) -> i32,
    /// Frees a string allocated by `op`. Plugins must use this, not their own allocator.
    pub free: unsafe extern "C" fn(*mut c_char),
    /// Writes bytes to a stream the interface opened. `kind` 0 is raw bytes, 1 is JSON text and 2 closes the owned stream.
    pub stream: unsafe extern "C" fn(*mut c_void, u64, u8, *const u8, usize) -> i32,
}

unsafe impl Send for HostFns {}
unsafe impl Sync for HostFns {}

pub const API_VERSION: u32 = 1;
