use crate::PortsError;
use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Socket {
    pub port: u16,
    pub protocol: String,
    pub address: String,
    pub v6: bool,
    pub pid: u32,
    pub name: String,
}

pub fn output(cmd: &mut Command) -> Result<String, PortsError> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd
        .env("LC_ALL", "C")
        .output()
        .map_err(|_| PortsError::new("unavailable"))?;
    if !out.status.success() {
        return Err(PortsError::new("denied"));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(windows)]
pub fn powershell(script: &str) -> Result<String, PortsError> {
    let root = std::env::var_os("SystemRoot").ok_or(PortsError::new("unavailable"))?;
    output(Command::new(std::path::PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
 .args(["-NoLogo","-NoProfile","-NonInteractive","-Command",&format!("$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); {script}")]))
}

pub fn list() -> Result<Vec<Socket>, PortsError> {
    #[cfg(target_os = "macos")]
    let mut rows = parse_lsof(&output(Command::new("/usr/sbin/lsof").args([
        "-nP",
        "+c",
        "0",
        "-iTCP",
        "-sTCP:LISTEN",
        "-iUDP",
        "-FpcftPn",
    ]))?);
    #[cfg(target_os = "linux")]
    let mut rows = {
        let mut rows = Vec::new();
        for family in ["-4", "-6"] {
            let text = output(Command::new("ss").args(["-H", "-lnptu", family]))?;
            rows.extend(parse_ss(&text, family == "-6"));
        }
        rows
    };
    #[cfg(windows)]
 let mut rows:Vec<Socket>=serde_json::from_str(&powershell(r#"
 $names=@{}; Get-Process | ForEach-Object { $names[$_.Id]=$_.ProcessName }
 $rows=@(foreach($proto in 'TCP','UDP'){
 if($proto -eq 'TCP'){ $items=Get-NetTCPConnection | Where-Object State -eq Listen }else{ $items=Get-NetUDPEndpoint }
 foreach($s in $items){ [PSCustomObject]@{port=$s.LocalPort;protocol=$proto;address=$s.LocalAddress;v6=$s.LocalAddress.Contains(':');pid=$s.OwningProcess;name=[string]$names[[int]$s.OwningProcess]} }
 }); ConvertTo-Json -InputObject $rows -Compress
 "#)? .trim_start_matches('\u{feff}').trim()).map_err(|_|PortsError::new("unavailable"))?;
    rows.sort();
    rows.dedup();
    Ok(rows)
}

#[cfg(any(unix, test))]
fn socket(endpoint: &str, proto: &str, v6: bool, pid: u32, name: &str) -> Option<Socket> {
    let (address, port) = endpoint
        .split_once("->")
        .map_or(endpoint, |p| p.0)
        .rsplit_once(':')?;
    Some(Socket {
        address: address.trim_matches(['[', ']']).into(),
        port: port.parse().ok()?,
        protocol: proto.to_uppercase(),
        v6,
        pid,
        name: name.into(),
    })
}
#[cfg(any(target_os = "macos", test))]
fn parse_lsof(text: &str) -> Vec<Socket> {
    let (mut pid, mut name, mut proto, mut v6) = (0, "", "", false);
    let mut rows = vec![];
    for line in text.lines() {
        let Some(value) = line.get(1..) else { continue };
        match line.as_bytes()[0] {
            b'p' => {
                pid = value.parse().unwrap_or(0);
                name = ""
            }
            b'c' => name = value,
            b'f' => {
                proto = "";
                v6 = false
            }
            b't' => v6 = value == "IPv6",
            b'P' => proto = value,
            b'n' if matches!(proto, "TCP" | "UDP") => {
                rows.extend(socket(value, proto, v6, pid, name))
            }
            _ => {}
        }
    }
    rows
}

#[cfg(any(target_os = "linux", test))]
fn parse_ss(text: &str, v6: bool) -> Vec<Socket> {
    let mut rows = vec![];
    for line in text.lines() {
        let mut fields = line.split_whitespace();
        let Some(proto @ ("tcp" | "udp")) = fields.next() else {
            continue;
        };
        let Some(endpoint) = fields.nth(3) else {
            continue;
        };
        let before = rows.len();
        for owner in line.split("(\"").skip(1) {
            if let Some((name, rest)) = owner.split_once("\",pid=") {
                if let Some(pid) = rest.split(',').next().and_then(|v| v.parse().ok()) {
                    rows.extend(socket(endpoint, proto, v6, pid, name))
                }
            }
        }
        if before == rows.len() {
            rows.extend(socket(endpoint, proto, v6, 0, ""))
        }
    }
    rows
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ipv6_and_udp() {
        let rows = parse_lsof(
            "p42\ncapp\nf1\ntIPv6\nPTCP\nn[::1]:8080\nf2\ntIPv4\nPUDP\nn*:53->127.0.0.1:99",
        );
        assert_eq!(rows[0].address, "::1");
        assert!(rows[0].v6);
        assert_eq!(rows[1].port, 53);
    }
    #[test]
    fn shared_or_hidden() {
        let rows = parse_ss(
            r#"tcp LISTEN 0 128 [::]:80 [::]:* users:(("a",pid=12,fd=4),("b",pid=13,fd=5))
udp UNCONN 0 0 *:5353 *:*"#,
            true,
        );
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[1].pid, 13);
        assert_eq!(rows[2].pid, 0);
    }
}
