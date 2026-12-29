use std::collections::HashSet;
use std::path::Path;

use sha2::{Digest, Sha256};

use super::model::ClipKind;

pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let digest = Sha256::digest(bytes);
    let mut encoded = String::with_capacity(digest.len() * 2);
    for byte in digest {
        encoded.push(HEX[(byte >> 4) as usize] as char);
        encoded.push(HEX[(byte & 0x0f) as usize] as char);
    }
    encoded
}

pub fn hash_text(text: &str) -> String {
    format!("text:{}", sha256_hex(text.as_bytes()))
}

pub fn hash_rich(text: &super::model::RichText) -> String {
    // The same words are one history entry, so copying them again moves that entry up.
    hash_text(&text.plain)
}

pub fn hash_files(paths: &[String]) -> String {
    let mut raw = Vec::new();
    for (index, path) in paths.iter().enumerate() {
        if index > 0 {
            raw.push(0);
        }
        raw.extend(path.as_bytes());
    }
    sha256_hex(&raw)
}

pub const PRODUCED_IMAGE_LIMIT: u64 = 80 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipOffer {
    Files,
    Text,
    Image,
}

/// Files stay first. When a copy has both text and a bitmap preview, keep the text.
pub fn preferred_clip_offer(files: bool, text: bool, image: bool) -> Option<ClipOffer> {
    if files {
        Some(ClipOffer::Files)
    } else if text {
        Some(ClipOffer::Text)
    } else if image {
        Some(ClipOffer::Image)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProducedHistory {
    Added,
    SkippedDisabled,
    SkippedTooLarge,
}

impl ProducedHistory {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Added => "added",
            Self::SkippedDisabled => "skipped_disabled",
            Self::SkippedTooLarge => "skipped_too_large",
        }
    }
}

pub fn produced_image_history(
    enabled: bool,
    paused: bool,
    record_image: bool,
    bytes: u64,
) -> ProducedHistory {
    if !enabled || paused || !record_image {
        ProducedHistory::SkippedDisabled
    } else if bytes > PRODUCED_IMAGE_LIMIT {
        ProducedHistory::SkippedTooLarge
    } else {
        ProducedHistory::Added
    }
}

/// History hashes decoded pixels, so a produced PNG is armed with that hash
/// before the clipboard write.
pub fn produced_png_hash(png: &[u8]) -> Result<String, image::ImageError> {
    let (width, height, rgba) = decode_png(png)?;
    Ok(hash_image(width, height, &rgba))
}

pub fn hash_image(width: u32, height: u32, rgba: &[u8]) -> String {
    let mut raw = Vec::with_capacity(8 + rgba.len());
    raw.extend(width.to_le_bytes());
    raw.extend(height.to_le_bytes());
    raw.extend(rgba);
    sha256_hex(&raw)
}

pub fn image_rgba_len(width: u32, height: u32) -> Option<usize> {
    usize::try_from(
        u64::from(width)
            .checked_mul(u64::from(height))?
            .checked_mul(4)?,
    )
    .ok()
}

pub fn preview_text(text: &str) -> String {
    let mut preview = String::new();
    for (index, ch) in text.chars().enumerate() {
        if index >= 200 {
            break;
        }
        if ch == '\n' || ch == '\r' || ch == '\t' {
            if !preview.ends_with(' ') {
                preview.push(' ');
            }
        } else {
            preview.push(ch);
        }
    }
    preview
}

pub fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| path.to_string())
}

pub fn files_size_bytes(paths: &[String]) -> i64 {
    paths
        .iter()
        .filter_map(|path| std::fs::metadata(path).ok())
        .map(|meta| i64::try_from(meta.len()).unwrap_or(i64::MAX))
        .sum()
}

/// Split resolved paths into those still on disk and those that are gone.
/// A directory counts as present so a copied folder can be shown in the file manager.
pub fn partition_existing_paths(paths: &[String]) -> (Vec<String>, Vec<String>) {
    let mut existing = Vec::new();
    let mut missing = Vec::new();
    for path in paths {
        if std::fs::metadata(path).is_ok() {
            existing.push(path.clone());
        } else {
            missing.push(path.clone());
        }
    }
    (existing, missing)
}

/// Cache files that only carry an image follow the image switch, not files.
pub fn records_opaque_cache_image(image_enabled: bool) -> bool {
    image_enabled
}

pub fn opaque_cache_file(path: &str) -> bool {
    let name = file_name(path);
    let stem = match name.rsplit_once('.') {
        Some((stem, extension)) if image_extension(extension) => stem,
        Some(_) => return false,
        None => name.as_str(),
    };
    matches!(stem.len(), 32 | 40 | 64) && stem.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn image_extension(extension: &str) -> bool {
    matches!(
        extension.to_ascii_lowercase().as_str(),
        "bmp" | "gif" | "heic" | "heif" | "jpeg" | "jpg" | "png" | "tif" | "tiff" | "webp"
    )
}

pub fn decode_image_bytes(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    let image = image::load_from_memory(bytes).ok()?.into_rgba8();
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 || image_rgba_len(width, height).is_none() {
        return None;
    }
    Some((width, height, image.into_raw()))
}

pub fn like_pattern(query: &str) -> String {
    let mut pattern = String::from("%");
    for ch in query.chars() {
        if ch == '\\' || ch == '%' || ch == '_' {
            pattern.push('\\');
        }
        pattern.push(ch);
    }
    pattern.push('%');
    pattern
}

pub fn macos_sensitive(types: &[String]) -> bool {
    const MARKERS: [&str; 3] = [
        "org.nspasteboard.ConcealedType",
        "org.nspasteboard.TransientType",
        "org.nspasteboard.AutoGeneratedType",
    ];
    types
        .iter()
        .any(|ty| MARKERS.iter().any(|marker| ty == marker))
}

/// Sensitive copies are dropped only while the skip setting is on.
pub fn drops_sensitive_capture(sensitive: bool, skip_sensitive: bool) -> bool {
    sensitive && skip_sensitive
}

#[cfg(any(test, target_os = "linux"))]
pub fn kde_secret(value: &str) -> bool {
    value.trim() == "secret"
}

#[cfg(any(test, target_os = "windows"))]
pub fn windows_history_excluded(exclude_format_present: bool, can_include: Option<u32>) -> bool {
    exclude_format_present || can_include == Some(0)
}

/// Registered Windows formats keep their names. Predefined formats use the
/// CF_* names, because GetClipboardFormatName does not return those.
#[cfg(any(test, target_os = "windows"))]
pub fn windows_clipboard_type_name(format: u32, registered: Option<&str>) -> Option<String> {
    if let Some(name) = registered.map(str::trim).filter(|name| !name.is_empty()) {
        return Some(name.to_string());
    }
    let name = match format {
        1 => "CF_TEXT",
        2 => "CF_BITMAP",
        3 => "CF_METAFILEPICT",
        4 => "CF_SYLK",
        5 => "CF_DIF",
        6 => "CF_TIFF",
        7 => "CF_OEMTEXT",
        8 => "CF_DIB",
        9 => "CF_PALETTE",
        10 => "CF_PENDATA",
        11 => "CF_RIFF",
        12 => "CF_WAVE",
        13 => "CF_UNICODETEXT",
        14 => "CF_ENHMETAFILE",
        15 => "CF_HDROP",
        16 => "CF_LOCALE",
        17 => "CF_DIBV5",
        _ => return None,
    };
    Some(name.to_string())
}

pub fn app_excluded(source: Option<&str>, excluded: &[String]) -> bool {
    source.is_some_and(|app| {
        excluded.iter().any(|entry| {
            if cfg!(target_os = "windows") {
                entry.eq_ignore_ascii_case(app)
            } else {
                entry == app
            }
        })
    })
}

pub const PIN_KEYS: &str = "abcdefghijklmnopqrstuvwxyz123456789";

pub fn next_pin_key(used: &HashSet<String>) -> Option<String> {
    PIN_KEYS
        .chars()
        .map(|key| key.to_string())
        .find(|key| !used.contains(key))
}

/// A clipboard change spends ignore-next even when that change is not stored.
pub fn skip_spends_ignore_next(manual: bool) -> bool {
    !manual
}

/// Reading the current clipboard still stores only while history is recording.
pub fn read_now_block(enabled: bool, paused: bool) -> Option<&'static str> {
    if !enabled {
        Some("disabled")
    } else if paused {
        Some("paused")
    } else {
        None
    }
}

pub fn type_ignored(types: &[String], ignored: &[String]) -> bool {
    types
        .iter()
        .any(|kind| ignored.iter().any(|entry| entry == kind))
}

pub fn kind_preview(kind: ClipKind, text: Option<&str>, files: &[String]) -> (String, Vec<String>) {
    match kind {
        ClipKind::Text => (preview_text(text.unwrap_or("")), Vec::new()),
        ClipKind::Image => (String::new(), Vec::new()),
        ClipKind::Files => {
            let names: Vec<String> = files.iter().map(|path| file_name(path)).collect();
            (preview_text(&names.join(", ")), names)
        }
    }
}

pub fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 24 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
    let height = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
    if width == 0 || height == 0 {
        None
    } else {
        Some((width, height))
    }
}

pub fn is_gif(bytes: &[u8]) -> bool {
    bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"))
}

/// First composited frame of a GIF, encoded as PNG so a paste target that
/// cannot play animation still receives a picture.
pub fn gif_still_png(bytes: &[u8]) -> Result<Vec<u8>, &'static str> {
    use image::AnimationDecoder;

    if !is_gif(bytes) {
        return Err("gif");
    }
    let decoder =
        image::codecs::gif::GifDecoder::new(std::io::Cursor::new(bytes)).map_err(|_| "gif")?;
    let mut frames = decoder.into_frames();
    let frame = frames.next().ok_or("gif")?.map_err(|_| "gif")?;
    let image = frame.into_buffer();
    encode_png(image.width(), image.height(), image.as_raw()).map_err(|_| "gif")
}

pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, image::ImageError> {
    use image::{ExtendedColorType, ImageEncoder};
    let mut bytes = Vec::new();
    image::codecs::png::PngEncoder::new(&mut bytes).write_image(
        rgba,
        width,
        height,
        ExtendedColorType::Rgba8,
    )?;
    Ok(bytes)
}

pub fn thumbnail_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, image::ImageError> {
    let image = image::RgbaImage::from_raw(width, height, rgba.to_vec()).ok_or(
        image::ImageError::Parameter(image::error::ParameterError::from_kind(
            image::error::ParameterErrorKind::DimensionMismatch,
        )),
    )?;
    let longest = width.max(height);
    let thumb = if longest <= 256 {
        image
    } else {
        let scale = 256.0 / f64::from(longest);
        let target_width = (f64::from(width) * scale).round().max(1.0) as u32;
        let target_height = (f64::from(height) * scale).round().max(1.0) as u32;
        image::imageops::resize(
            &image,
            target_width,
            target_height,
            image::imageops::FilterType::Triangle,
        )
    };
    encode_png(thumb.width(), thumb.height(), thumb.as_raw())
}

pub fn decode_png(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), image::ImageError> {
    let image = image::load_from_memory(bytes)?.to_rgba8();
    let (width, height) = image.dimensions();
    Ok((width, height, image.into_raw()))
}

#[cfg(any(test, target_os = "linux"))]
pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(
                std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or(""),
                16,
            ) {
                decoded.push(value);
                index += 3;
                continue;
            }
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

#[cfg(any(test, target_os = "linux"))]
pub fn file_uri_to_path(uri: &str) -> Option<String> {
    let uri = uri.trim();
    if uri.is_empty() || uri.starts_with('#') {
        return None;
    }
    let rest = uri.strip_prefix("file://")?;
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let decoded = percent_decode(rest);
    if decoded.is_empty() {
        return None;
    }
    #[cfg(windows)]
    {
        let path = decoded.trim_start_matches('/').replace('/', "\\");
        if path.is_empty() { None } else { Some(path) }
    }
    #[cfg(not(windows))]
    {
        Some(decoded)
    }
}

#[cfg(any(test, target_os = "linux", target_os = "macos"))]
pub fn path_to_file_uri(path: &str) -> String {
    let mut uri = String::from("file://");
    #[cfg(windows)]
    let normalized = path.replace('\\', "/");
    #[cfg(not(windows))]
    let normalized = path.to_string();
    if !normalized.starts_with('/') {
        uri.push('/');
    }
    for byte in normalized.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                uri.push(byte as char);
            }
            _ => uri.push_str(&format!("%{byte:02X}")),
        }
    }
    uri
}

#[cfg(any(test, target_os = "linux"))]
pub fn parse_uri_list(data: &str) -> Vec<String> {
    data.lines()
        .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
        .filter_map(file_uri_to_path)
        .collect()
}

#[cfg(any(test, target_os = "linux"))]
pub fn parse_gnome_copied(data: &str) -> Vec<String> {
    data.lines().skip(1).filter_map(file_uri_to_path).collect()
}

#[cfg(any(test, target_os = "linux"))]
pub fn uri_list(paths: &[String]) -> String {
    let mut list = String::new();
    for path in paths {
        list.push_str(&path_to_file_uri(path));
        list.push_str("\r\n");
    }
    list
}

/// 32-bit bottom-up device-independent bitmap without a file header.
#[cfg(any(test, target_os = "windows"))]
pub fn encode_dib(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let pixels = image_rgba_len(width, height)?;
    if rgba.len() != pixels {
        return None;
    }
    let stride = usize::try_from(width).ok()?.checked_mul(4)?;
    let size = stride.checked_mul(usize::try_from(height).ok()?)?;
    let mut dib = vec![0u8; 40 + size];
    dib[0..4].copy_from_slice(&40u32.to_le_bytes());
    dib[4..8].copy_from_slice(&width.to_le_bytes());
    dib[8..12].copy_from_slice(&height.to_le_bytes());
    dib[12..14].copy_from_slice(&1u16.to_le_bytes());
    dib[14..16].copy_from_slice(&32u16.to_le_bytes());
    dib[20..24].copy_from_slice(&u32::try_from(size).ok()?.to_le_bytes());
    for y in 0..height {
        let source_y = usize::try_from(height - 1 - y).ok()?;
        for x in 0..usize::try_from(width).ok()? {
            let source = source_y * stride + x * 4;
            let dest = 40 + usize::try_from(y).ok()? * stride + x * 4;
            dib[dest] = rgba[source + 2];
            dib[dest + 1] = rgba[source + 1];
            dib[dest + 2] = rgba[source];
            dib[dest + 3] = rgba[source + 3];
        }
    }
    Some(dib)
}

/// Decode a device-independent bitmap stored without a file header.
#[cfg(any(test, target_os = "windows"))]
pub fn decode_dib(data: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if data.len() < 40 {
        return None;
    }
    let header_size = u32::from_le_bytes(data[0..4].try_into().ok()?) as usize;
    if header_size < 40 || data.len() < header_size {
        return None;
    }
    let width = i32::from_le_bytes(data[4..8].try_into().ok()?);
    let height_raw = i32::from_le_bytes(data[8..12].try_into().ok()?);
    let planes = u16::from_le_bytes(data[12..14].try_into().ok()?);
    let bit_count = u16::from_le_bytes(data[14..16].try_into().ok()?);
    let compression = u32::from_le_bytes(data[16..20].try_into().ok()?);
    if width <= 0 || planes != 1 || (bit_count != 24 && bit_count != 32) {
        return None;
    }
    let bottom_up = height_raw > 0;
    let height = height_raw.unsigned_abs();
    let width = width as u32;
    const BI_RGB: u32 = 0;
    const BI_BITFIELDS: u32 = 3;
    if compression != BI_RGB && compression != BI_BITFIELDS {
        return None;
    }
    let pixel_offset = if compression == BI_BITFIELDS && header_size == 40 {
        header_size + 12
    } else {
        header_size
    };
    if data.len() < pixel_offset {
        return None;
    }
    let stride = ((usize::try_from(width).ok()? * usize::from(bit_count) + 31) / 32) * 4;
    let needed = pixel_offset + stride.checked_mul(usize::try_from(height).ok()?)?;
    if data.len() < needed {
        return None;
    }
    let pixels = &data[pixel_offset..needed];
    let mut rgba = vec![0u8; image_rgba_len(width, height)?];
    let mut alpha_seen = false;
    for y in 0..height {
        let source_y = if bottom_up { height - 1 - y } else { y };
        let row = &pixels[usize::try_from(source_y).ok()? * stride..];
        for x in 0..width {
            let index = usize::try_from(y).ok()? * usize::try_from(width).ok()? * 4
                + usize::try_from(x).ok()? * 4;
            let source = usize::try_from(x).ok()? * usize::from(bit_count / 8);
            rgba[index] = row[source + 2];
            rgba[index + 1] = row[source + 1];
            rgba[index + 2] = row[source];
            let alpha = if bit_count == 32 {
                row[source + 3]
            } else {
                255
            };
            if alpha != 0 {
                alpha_seen = true;
            }
            rgba[index + 3] = alpha;
        }
    }
    if bit_count == 32 && !alpha_seen {
        for pixel in rgba.chunks_exact_mut(4) {
            pixel[3] = 255;
        }
    }
    Some((width, height, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn like_pattern_escapes_wildcards() {
        assert_eq!(like_pattern("100%_a\\b"), "%100\\%\\_a\\\\b%");
    }

    #[test]
    fn preview_collapses_whitespace_and_limits_length() {
        let preview = preview_text(&format!("a\nb{}", "x".repeat(300)));
        assert!(preview.starts_with("a b"));
        assert_eq!(preview.chars().count(), 200);
    }

    #[test]
    fn opaque_cache_file_matches_hash_images_only() {
        assert!(opaque_cache_file(
            "/tmp/1182d8be4e0d8984fd2f07617e95f00b.png"
        ));
        assert!(opaque_cache_file(
            "/tmp/1182D8BE4E0D8984FD2F07617E95F00B.JPEG"
        ));
        assert!(!opaque_cache_file("/tmp/holiday.png"));
        assert!(!opaque_cache_file(
            "/tmp/1182d8be4e0d8984fd2f07617e95f00b.pdf"
        ));
        assert!(records_opaque_cache_image(true));
        assert!(!records_opaque_cache_image(false));
    }

    #[test]
    fn files_size_bytes_uses_file_length() {
        let directory = std::env::temp_dir().join(format!(
            "pixo-size-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("note.txt");
        std::fs::write(&path, b"hello").unwrap();
        assert_eq!(
            files_size_bytes(&[path.to_string_lossy().into_owned(), "/missing/nope".into()]),
            5
        );
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn partition_existing_paths_keeps_files_and_folders_that_remain() {
        let directory = std::env::temp_dir().join(format!(
            "pixo-reveal-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let folder = directory.join("kept");
        std::fs::create_dir_all(&folder).unwrap();
        let file = directory.join("note.txt");
        std::fs::write(&file, b"hello").unwrap();
        let gone = directory.join("gone.txt");
        let (existing, missing) = partition_existing_paths(&[
            file.to_string_lossy().into_owned(),
            folder.to_string_lossy().into_owned(),
            gone.to_string_lossy().into_owned(),
        ]);
        assert_eq!(
            existing,
            vec![
                file.to_string_lossy().into_owned(),
                folder.to_string_lossy().into_owned(),
            ]
        );
        assert_eq!(missing, vec![gone.to_string_lossy().into_owned()]);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn hashes_keep_file_order() {
        assert_ne!(
            hash_files(&["a".into(), "b".into()]),
            hash_files(&["b".into(), "a".into()])
        );
    }

    #[test]
    fn sensitive_markers_are_exact() {
        assert!(macos_sensitive(&["org.nspasteboard.ConcealedType".into()]));
        assert!(!macos_sensitive(&["public.utf8-plain-text".into()]));
        assert!(drops_sensitive_capture(true, true));
        assert!(!drops_sensitive_capture(true, false));
        assert!(!drops_sensitive_capture(false, true));
        assert!(!drops_sensitive_capture(false, false));
        assert!(kde_secret(" secret "));
        assert!(windows_history_excluded(true, Some(1)));
        assert!(windows_history_excluded(false, Some(0)));
        assert!(!windows_history_excluded(false, None));
        assert!(app_excluded(
            Some("com.example.notes"),
            &["com.example.notes".into()]
        ));
        assert!(type_ignored(
            &[
                "public.utf8-plain-text".into(),
                "com.agilebits.onepassword".into()
            ],
            &["com.agilebits.onepassword".into()]
        ));
        assert!(!type_ignored(
            &["public.utf8-plain-text".into()],
            &["com.agilebits.onepassword".into()]
        ));
        let registered = windows_clipboard_type_name(0xC001, Some("com.agilebits.onepassword"));
        assert_eq!(registered.as_deref(), Some("com.agilebits.onepassword"));
        assert!(type_ignored(
            &[registered.unwrap()],
            &["com.agilebits.onepassword".into()]
        ));
        assert_eq!(
            windows_clipboard_type_name(13, None).as_deref(),
            Some("CF_UNICODETEXT")
        );
        assert_eq!(windows_clipboard_type_name(0xC002, Some("")), None);
        assert!(skip_spends_ignore_next(false));
        assert!(!skip_spends_ignore_next(true));
        assert_eq!(read_now_block(true, false), None);
        assert_eq!(read_now_block(true, true), Some("paused"));
        assert_eq!(read_now_block(false, false), Some("disabled"));
        assert_eq!(read_now_block(false, true), Some("disabled"));
        assert_eq!(
            preferred_clip_offer(false, true, true),
            Some(ClipOffer::Text)
        );
        assert_eq!(
            preferred_clip_offer(false, false, true),
            Some(ClipOffer::Image)
        );
        assert_eq!(
            preferred_clip_offer(true, true, true),
            Some(ClipOffer::Files)
        );
        let mut used = std::collections::HashSet::new();
        let first = next_pin_key(&used).unwrap();
        used.insert(first.clone());
        let second = next_pin_key(&used).unwrap();
        assert_eq!(first, "a");
        assert_eq!(second, "b");
    }

    #[test]
    fn file_uris_round_trip() {
        let uri = path_to_file_uri("/tmp/my file.txt");
        assert_eq!(file_uri_to_path(&uri).as_deref(), Some("/tmp/my file.txt"));
        assert_eq!(
            parse_uri_list("file:///tmp/a.txt\r\n# comment\nfile:///tmp/b.txt\n"),
            vec!["/tmp/a.txt".to_string(), "/tmp/b.txt".to_string()]
        );
        assert_eq!(
            parse_gnome_copied("copy\nfile:///tmp/a.txt\n"),
            vec!["/tmp/a.txt".to_string()]
        );
    }

    #[test]
    fn png_dimensions_read_the_ihdr() {
        let png = encode_png(3, 5, &vec![0u8; 3 * 5 * 4]).unwrap();
        assert_eq!(png_dimensions(&png), Some((3, 5)));
        assert_eq!(png_dimensions(&png[..20]), None);
        assert_eq!(png_dimensions(b"\x89PNG\r\n\x1a\nnot an ihdr!!!!"), None);
    }

    #[test]
    fn png_thumbnail_limits_the_long_edge() {
        let rgba = vec![
            255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
        ];
        let png = encode_png(2, 2, &rgba).unwrap();
        let (width, height, decoded) = decode_png(&png).unwrap();
        assert_eq!((width, height, decoded), (2, 2, rgba));
        let wide = vec![0u8; 400 * 10 * 4];
        let thumb = thumbnail_png(400, 10, &wide).unwrap();
        let (width, height, _) = decode_png(&thumb).unwrap();
        assert_eq!(width.max(height), 256);
    }

    #[test]
    fn gif_still_png_is_the_first_frame() {
        let mut bytes = Vec::new();
        {
            let mut encoder = gif::Encoder::new(&mut bytes, 1, 1, &[]).unwrap();
            let frame = gif::Frame {
                width: 1,
                height: 1,
                buffer: std::borrow::Cow::Borrowed(&[0]),
                palette: Some(vec![10, 20, 30]),
                ..gif::Frame::default()
            };
            encoder.write_frame(&frame).unwrap();
        }
        assert!(is_gif(&bytes));
        assert!(!bytes.windows(8).any(|window| window == b"file://"));
        let png = gif_still_png(&bytes).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        let (width, height, rgba) = decode_png(&png).unwrap();
        assert_eq!((width, height), (1, 1));
        assert_eq!(&rgba[..3], &[10, 20, 30]);
        assert_eq!(
            produced_png_hash(&png).unwrap(),
            hash_image(width, height, &rgba)
        );
        assert!(gif_still_png(b"GIF89a").is_err());
    }

    #[test]
    fn encodes_bottom_up_32bit_dib() {
        let dib = encode_dib(1, 1, &[255, 0, 0, 255]).unwrap();
        let (width, height, rgba) = decode_dib(&dib).unwrap();
        assert_eq!((width, height), (1, 1));
        assert_eq!(rgba, vec![255, 0, 0, 255]);
    }

    #[test]
    fn decodes_bottom_up_32bit_dib() {
        let mut data = vec![0u8; 40 + 4];
        data[0..4].copy_from_slice(&40u32.to_le_bytes());
        data[4..8].copy_from_slice(&1i32.to_le_bytes());
        data[8..12].copy_from_slice(&1i32.to_le_bytes());
        data[12..14].copy_from_slice(&1u16.to_le_bytes());
        data[14..16].copy_from_slice(&32u16.to_le_bytes());
        data[40] = 0;
        data[41] = 0;
        data[42] = 255;
        data[43] = 255;
        let (width, height, rgba) = decode_dib(&data).unwrap();
        assert_eq!((width, height), (1, 1));
        assert_eq!(rgba, vec![255, 0, 0, 255]);
    }

    #[test]
    fn produced_screenshot_history_uses_a_separate_image_limit() {
        let under = 5120_u64 * 2880 * 4;
        let over = 8192_u64 * 2880 * 4;
        assert!(under < PRODUCED_IMAGE_LIMIT);
        assert!(over > PRODUCED_IMAGE_LIMIT);
        assert_eq!(
            produced_image_history(true, false, true, under),
            ProducedHistory::Added
        );
        assert_eq!(
            produced_image_history(true, false, true, over),
            ProducedHistory::SkippedTooLarge
        );
        assert_eq!(
            produced_image_history(false, false, true, under),
            ProducedHistory::SkippedDisabled
        );
        assert_eq!(
            produced_image_history(true, false, false, under),
            ProducedHistory::SkippedDisabled
        );
        assert_eq!(
            produced_image_history(true, true, true, under),
            ProducedHistory::SkippedDisabled
        );
    }
}
