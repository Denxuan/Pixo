//! Only the recorder webview can request the current draft. Never accept a filesystem path.
use std::io::{Read, Seek, SeekFrom};
use tauri::http::{Method, Request, Response};

const MAX_CHUNK: u64 = 2 * 1024 * 1024;

fn byte_range(header: Option<&str>, length: u64) -> Option<(u64, u64)> {
    let last = length.checked_sub(1)?;
    let (start, end) = match header {
        None => (0, last),
        Some(value) => {
            let (a, b) = value.strip_prefix("bytes=")?.split_once('-')?;
            if a.is_empty() {
                let suffix = b.parse::<u64>().ok()?;
                (length.saturating_sub(suffix), last)
            } else {
                (
                    a.parse::<u64>().ok()?,
                    if b.is_empty() {
                        last
                    } else {
                        b.parse::<u64>().ok()?.min(last)
                    },
                )
            }
        }
    };
    (start <= end).then(|| (start, end.min(start.saturating_add(MAX_CHUNK - 1))))
}

pub(crate) fn serve(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let error = |status| Response::builder().status(status).body(Vec::new()).unwrap();
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return error(405);
    }
    let Some(id) = request
        .uri()
        .path()
        .strip_prefix('/')
        .and_then(|s| s.parse().ok())
    else {
        return error(404);
    };
    let Some(mut file) = super::record::open_video(id) else {
        return error(404);
    };
    let Ok(meta) = file.metadata() else {
        return error(500);
    };
    let length = meta.len();
    let mut response = Response::builder()
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store")
        .header("Content-Type", "video/mp4");
    if request.method() == Method::HEAD {
        return response
            .header("Content-Length", length)
            .body(Vec::new())
            .unwrap();
    }
    let range = request.headers().get("range");
    let Some((start, end)) = byte_range(range.map(|v| v.to_str().unwrap_or("")), length) else {
        return response
            .status(416)
            .header("Content-Range", format!("bytes */{length}"))
            .body(Vec::new())
            .unwrap();
    };
    if range.is_some() || length > MAX_CHUNK {
        response = response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{end}/{length}"));
    }
    let mut data = vec![0; (end - start + 1) as usize];
    if file
        .seek(SeekFrom::Start(start))
        .and_then(|_| file.read_exact(&mut data))
        .is_err()
    {
        return error(500);
    }
    response
        .header("Content-Length", data.len())
        .body(data)
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn range_requests_are_bounded_even_above_four_gib() {
        let size = 1u64 << 33;
        assert_eq!(byte_range(None, size), Some((0, MAX_CHUNK - 1)));
        assert_eq!(byte_range(Some("bytes=0-1"), size), Some((0, 1)));
        assert_eq!(
            byte_range(Some("bytes=-8"), size),
            Some((size - 8, size - 1))
        );
        assert_eq!(
            byte_range(Some("bytes=4294967296-"), size),
            Some((1 << 32, (1 << 32) + MAX_CHUNK - 1))
        );
        for value in ["bytes=2-1", "bytes=10-", "bytes=-0", "bytes=0-1,3-4"] {
            assert_eq!(byte_range(Some(value), 10), None);
        }
    }
}
