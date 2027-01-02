use crate::{PortsError, sockets::output};
use serde_json::{Value, json};
use std::process::Command;

pub fn mappings() -> Result<Value, PortsError> {
    #[cfg(windows)]
    let endpoint = "npipe:////./pipe/docker_engine".to_owned();
    #[cfg(unix)]
    let endpoint = {
        let mut sockets = vec![std::path::PathBuf::from("/var/run/docker.sock")];
        if let Some(home) = std::env::var_os("HOME") {
            let home = std::path::PathBuf::from(home);
            sockets.push(home.join(".docker/run/docker.sock"));
            sockets.push(home.join(".docker/desktop/docker.sock"));
        }
        if let Some(dir) = std::env::var_os("XDG_RUNTIME_DIR") {
            sockets.push(std::path::PathBuf::from(dir).join("docker.sock"))
        }
        format!(
            "unix://{}",
            sockets
                .iter()
                .find(|p| p.exists())
                .ok_or(PortsError::new("docker"))?
                .display()
        )
    };
    #[cfg(target_os = "macos")]
    let executable = [
        "/usr/local/bin/docker",
        "/opt/homebrew/bin/docker",
        "/Applications/Docker.app/Contents/Resources/bin/docker",
    ]
    .into_iter()
    .find(|s| std::path::Path::new(s).is_file())
    .unwrap_or("docker");
    #[cfg(not(target_os = "macos"))]
    let executable = "docker";
    let data = output(
        Command::new(executable)
            .env_remove("DOCKER_CONTEXT")
            .env_remove("DOCKER_HOST")
            .args([
                "--host",
                &endpoint,
                "ps",
                "--format",
                "{{.Names}}\t{{.Ports}}",
            ]),
    )
    .map_err(|_| PortsError::new("docker"))?;
    Ok(parse(&data))
}
fn parse(data: &str) -> Value {
    let mut entries = vec![];
    for line in data.lines() {
        let Some((name, ports)) = line.split_once('\t') else {
            continue;
        };
        for item in ports.split(',') {
            let Some((host, destination)) = item.trim().split_once("->") else {
                continue;
            };
            let Some((address, range)) = host.rsplit_once(':') else {
                continue;
            };
            let Some((_, protocol)) = destination.split_once('/') else {
                continue;
            };
            let (a, b) = range.split_once('-').unwrap_or((range, range));
            if let (Ok(from), Ok(to)) = (a.parse::<u16>(), b.parse::<u16>()) {
                entries.push(json!({"name":name,"address":address.trim_matches(['[',']']),"from":from,"to":to,"protocol":protocol.to_uppercase(),"destination":destination}))
            }
        }
    }
    json!(entries)
}
#[test]
fn published() {
    let rows = parse("app\t80/tcp, 0.0.0.0:8080->80/tcp, [::]:100-102->10-12/udp");
    assert_eq!(rows[0]["from"], 8080);
    assert_eq!(rows[1]["to"], 102);
    assert_eq!(rows[1]["address"], "::");
}
