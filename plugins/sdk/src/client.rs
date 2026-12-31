use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

pub fn command(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(Stdio::null()).stderr(Stdio::null());
    cmd
}

// One bounded stdio session per operation. No server survives plugin unload.
pub fn call(path: &Path, tool: &str, args: Value) -> Result<Value> {
    let tracking = args["confirm"] == true
        && matches!(tool, "sdk_install" | "sdk_update")
        && args["tool"] != "rust";
    let mut child = command(path)
        .stderr(if tracking {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .args(["mcp", "serve"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "launch")?;
    let mut input = child.stdin.take();
    let output = child.stdout.take();
    let timeout = if args["confirm"] == true {
        1800
    } else if tool.is_empty() {
        10
    } else {
        180
    };
    let session = if tracking {
        input.take().map(transfer::Session::start)
    } else {
        None
    };
    std::thread::scope(|scope| {
        if let Some(stderr) = child.stderr.take() {
            scope.spawn(move || transfer::observe(stderr));
        }
        let tracked = session.as_ref();
        let (tx, rx) = mpsc::channel();
        scope.spawn(move || {
            let result = match (tracked, input, output) {
                (Some(w), _, Some(r)) => exchange(w, BufReader::new(r), tool, args),
                (_, Some(w), Some(r)) => exchange(w, BufReader::new(r), tool, args),
                _ => Err("launch"),
            };
            let _ = tx.send(result);
        });
        let result = rx
            .recv_timeout(Duration::from_secs(timeout))
            .unwrap_or(Err("timeout"));
        let _ = child.kill();
        let _ = child.wait();
        if result.is_err() && session.as_ref().is_some_and(|s| s.cancelled()) {
            Err("cancelled")
        } else {
            result
        }
    })
}
fn receive(reader: &mut impl BufRead, id: u64) -> Result<Value> {
    loop {
        let mut line = Vec::new();
        let n = reader
            .take(8 * 1024 * 1024)
            .read_until(b'\n', &mut line)
            .map_err(|_| "protocol")?;
        if n == 0 || line.last() != Some(&b'\n') {
            return Err("protocol");
        }
        let value: Value = serde_json::from_slice(&line).map_err(|_| "protocol")?;
        if value["id"] != id {
            continue;
        }
        if !value["error"].is_null() || value["result"]["isError"] == true {
            return Err("operation");
        }
        return Ok(value["result"].clone());
    }
}
fn exchange(
    mut writer: impl Write,
    mut reader: impl BufRead,
    tool: &str,
    args: Value,
) -> Result<Value> {
    let mut send = |v: Value| {
        writeln!(writer, "{v}")
            .and_then(|_| writer.flush())
            .map_err(|_| "protocol")
    };
    send(
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Pixo","version":"1.0.0"}}}),
    )?;
    let info = receive(&mut reader, 1)?;
    if info["serverInfo"]["name"] != "sdk" {
        return Err("protocol");
    }
    send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))?;
    send(json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}))?;
    let available = receive(&mut reader, 2)?;
    let names: Vec<_> = available["tools"]
        .as_array()
        .ok_or("protocol")?
        .iter()
        .filter_map(|t| t["name"].as_str())
        .collect();
    if !names.contains(&"sdk_list_installed") {
        return Err("protocol");
    }
    if tool.is_empty() {
        return Ok(json!({"version":info["serverInfo"]["version"],"tools":names,"connected":true}));
    }
    if !names.contains(&tool) {
        return Err("unsupported");
    }
    send(
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":tool,"arguments":args}}),
    )?;
    let response = receive(&mut reader, 3)?;
    let data = response.get("structuredContent").ok_or("protocol")?;
    // Never expose project environment variables, credentials or raw diagnostics to JS.
    match tool {
        "sdk_project_versions" => {
            Ok(json!({"found":data["found"],"file":data["file"],"versions":data["versions"]}))
        }
        "sdk_doctor" => Ok(
            json!({"checks":data["checks"].as_array().ok_or("protocol")?.iter().map(|c|json!({"name":c["name"],"status":c["status"],"path":if c["status"]=="ok"{c["detail"].as_str()}else{None}})).collect::<Vec<_>>()}),
        ),
        _ => Ok(data.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn handshake_filters_project_secrets() {
        let replies = [
            json!({"id":1,"result":{"serverInfo":{"name":"sdk"}}}),
            json!({"method":"notifications/message"}),
            json!({"id":2,"result":{"tools":[{"name":"sdk_list_installed"},{"name":"sdk_project_versions"}]}}),
            json!({"id":3,"result":{"structuredContent":{"versions":{"go":"1.27"},"found":true,"environment":{"TOKEN":"hidden"}}}}),
        ];
        let input = replies.iter().map(|v| format!("{v}\n")).collect::<String>();
        let value = exchange(
            Vec::new(),
            input.as_bytes(),
            "sdk_project_versions",
            json!({}),
        )
        .unwrap();
        assert_eq!(value["versions"]["go"], "1.27");
        assert!(value.get("environment").is_none());
    }
    #[test]
    fn failures_do_not_return_internal_messages() {
        let mut input =
            &b"{\"id\":3,\"result\":{\"isError\":true,\"content\":[\"private\"]}}\n"[..];
        assert_eq!(receive(&mut input, 3), Err("operation"));
    }
}
