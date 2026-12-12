use std::sync::Arc;

use russh::Channel;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;

pub(crate) struct X11Local {
    pub(crate) fake: [u8; 16],
    real: [u8; 16],
    pub(crate) screen: u32,
    endpoint: Endpoint,
}

enum Endpoint {
    #[cfg(unix)]
    Unix(String),
    Tcp(String, u16),
}

pub(crate) fn prepare(enabled: bool) -> Option<Arc<X11Local>> {
    if !enabled {
        return None;
    }
    let display = display_value()?;
    let (endpoint, screen) = endpoint(&display)?;
    let fake = random_cookie()?;
    let real = real_cookie(&display).unwrap_or([0; 16]);
    Some(Arc::new(X11Local {
        fake,
        real,
        screen,
        endpoint,
    }))
}

pub(crate) fn cookie_hex(bytes: &[u8; 16]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(32);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0xf) as usize] as char);
    }
    out
}

pub(crate) async fn relay(channel: Channel<russh::client::Msg>, state: Arc<X11Local>) {
    let mut remote = channel.into_stream();
    match connect(&state.endpoint).await {
        Ok(local) => copy(local, &mut remote, &state).await,
        Err(_) => {}
    }
}

async fn connect(endpoint: &Endpoint) -> std::io::Result<LocalStream> {
    match endpoint {
        Endpoint::Tcp(host, port) => Ok(LocalStream::Tcp(TcpStream::connect((host.as_str(), *port)).await?)),
        #[cfg(unix)]
        Endpoint::Unix(path) => Ok(LocalStream::Unix(tokio::net::UnixStream::connect(path).await?)),
        #[cfg(not(unix))]
        Endpoint::Unix(_) => Err(std::io::Error::other("x11 unix socket")),
    }
}

enum LocalStream {
    Tcp(TcpStream),
    #[cfg(unix)]
    Unix(tokio::net::UnixStream),
}

async fn copy<R>(local: LocalStream, remote: &mut R, state: &X11Local)
where
    R: AsyncRead + AsyncWrite + Unpin,
{
    match local {
        LocalStream::Tcp(stream) => rewrite_and_copy(stream, remote, state).await,
        #[cfg(unix)]
        LocalStream::Unix(stream) => rewrite_and_copy(stream, remote, state).await,
    }
}

async fn rewrite_and_copy<L, R>(mut local: L, remote: &mut R, state: &X11Local)
where
    L: AsyncRead + AsyncWrite + Unpin,
    R: AsyncRead + AsyncWrite + Unpin,
{
    let mut header = [0u8; 12];
    if remote.read_exact(&mut header).await.is_err() {
        return;
    }
    let mut packet = header.to_vec();
    if let Some(total) = setup_len(&header) {
        if total > 12 && total <= 4096 {
            packet.resize(total, 0);
            if remote.read_exact(&mut packet[12..]).await.is_err() {
                return;
            }
            replace_cookie(&mut packet, &state.fake, &state.real);
        }
    }
    if local.write_all(&packet).await.is_err() {
        return;
    }
    let _ = tokio::io::copy_bidirectional(&mut local, remote).await;
}

fn setup_len(header: &[u8; 12]) -> Option<usize> {
    let big = match header[0] {
        b'B' => true,
        b'l' => false,
        _ => return None,
    };
    let name = read_u16(header, 6, big);
    let data = read_u16(header, 8, big);
    if name > 256 || data > 256 {
        return None;
    }
    Some(12 + pad4(name) + pad4(data))
}

fn replace_cookie(packet: &mut [u8], fake: &[u8; 16], real: &[u8; 16]) {
    if real.iter().all(|byte| *byte == 0) {
        return;
    }
    let big = packet.first().copied() == Some(b'B');
    let name = read_u16(packet, 6, big);
    let data = read_u16(packet, 8, big);
    if data != 16 {
        return;
    }
    let start = 12 + pad4(name);
    let end = start + 16;
    if packet.len() < end || packet[start..end] != fake[..] {
        return;
    }
    packet[start..end].copy_from_slice(real);
}

fn read_u16(bytes: &[u8], index: usize, big: bool) -> usize {
    let pair = [bytes[index], bytes[index + 1]];
    usize::from(if big { u16::from_be_bytes(pair) } else { u16::from_le_bytes(pair) })
}

fn pad4(value: usize) -> usize {
    value.saturating_add(3) & !3
}

fn display_value() -> Option<String> {
    if let Ok(value) = std::env::var("DISPLAY") {
        let value = value.trim();
        if !value.is_empty() {
            return Some(value.to_string());
        }
    }
    #[cfg(unix)]
    if std::path::Path::new("/tmp/.X11-unix/X0").exists() || std::path::Path::new("/private/tmp/.X11-unix/X0").exists() {
        return Some(":0".to_string());
    }
    None
}

fn endpoint(display: &str) -> Option<(Endpoint, u32)> {
    let (location, rest) = display.rsplit_once(':')?;
    let mut parts = rest.split('.');
    let number: u32 = parts.next()?.parse().ok()?;
    let screen = parts.next().and_then(|value| value.parse().ok()).unwrap_or(0);
    let port = 6000u16.checked_add(u16::try_from(number).ok()?)?;
    let local = location.is_empty()
        || location.eq_ignore_ascii_case("unix")
        || location.eq_ignore_ascii_case("localhost")
        || location == "127.0.0.1";
    if local {
        #[cfg(unix)]
        {
            let primary = format!("/tmp/.X11-unix/X{number}");
            let fallback = format!("/private/tmp/.X11-unix/X{number}");
            let path = if std::path::Path::new(&fallback).exists() && !std::path::Path::new(&primary).exists() {
                fallback
            } else {
                primary
            };
            return Some((Endpoint::Unix(path), screen));
        }
        #[cfg(not(unix))]
        {
            return Some((Endpoint::Tcp("127.0.0.1".to_string(), port), screen));
        }
    }
    if location.is_empty() || location.contains(['/', '\\']) {
        return None;
    }
    Some((Endpoint::Tcp(location.to_string(), port), screen))
}

fn random_cookie() -> Option<[u8; 16]> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes)
}

fn real_cookie(display: &str) -> Option<[u8; 16]> {
    for program in xauth_programs() {
        let Ok(output) = std::process::Command::new(program).args(["list", display]).output() else {
            continue;
        };
        if let Some(cookie) = cookie_from_xauth(&String::from_utf8_lossy(&output.stdout)) {
            return Some(cookie);
        }
    }
    None
}

fn xauth_programs() -> Vec<&'static str> {
    let mut programs = vec!["xauth"];
    #[cfg(target_os = "macos")]
    programs.push("/opt/X11/bin/xauth");
    programs
}

fn cookie_from_xauth(text: &str) -> Option<[u8; 16]> {
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let Some(_display) = parts.next() else { continue };
        let Some(protocol) = parts.next() else { continue };
        let Some(cookie) = parts.next() else { continue };
        if protocol == "MIT-MAGIC-COOKIE-1" {
            if let Some(bytes) = decode_hex(cookie) {
                return Some(bytes);
            }
        }
    }
    None
}

fn decode_hex(text: &str) -> Option<[u8; 16]> {
    if text.len() != 32 {
        return None;
    }
    let mut out = [0u8; 16];
    for (index, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::{cookie_from_xauth, replace_cookie, setup_len};

    #[test]
    fn the_first_packet_swaps_only_the_fake_cookie() {
        let mut packet = vec![b'B', 0, 0, 11, 0, 0, 0, 18, 0, 16, 0, 0];
        packet.extend_from_slice(b"MIT-MAGIC-COOKIE-1");
        packet.extend_from_slice(&[0, 0]);
        let fake = [1u8; 16];
        let real = [2u8; 16];
        packet.extend_from_slice(&fake);
        let header: [u8; 12] = packet[..12].try_into().unwrap();
        assert_eq!(setup_len(&header), Some(packet.len()));
        replace_cookie(&mut packet, &fake, &real);
        assert_eq!(&packet[packet.len() - 16..], &real);
    }

    #[test]
    fn xauth_list_yields_the_cookie() {
        let cookie = cookie_from_xauth("localhost/unix:0  MIT-MAGIC-COOKIE-1  00112233445566778899aabbccddeeff\n");
        assert_eq!(cookie.unwrap()[0], 0x00);
        assert_eq!(cookie.unwrap()[15], 0xff);
    }
}
