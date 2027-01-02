use crate::{PortsError, docker, process, sockets};
use serde_json::{Value, json};
fn invalid() -> PortsError {
    PortsError::new("invalid")
}
pub fn dispatch(command: &str, p: &Value) -> Result<Value, PortsError> {
    let app = crate::state().ok_or_else(invalid)?;
    match command {
        "ports.status" => app.status(),
        "ports.set_enabled" => app.set_enabled(p["enabled"].as_bool().ok_or_else(invalid)?),
        _ if app.status()?["enabled"] != true => Err(PortsError::new("disabled")),
        "ports.list" => Ok(json!(sockets::list()?)),
        "ports.docker" => docker::mappings(),
        "ports.detail" | "ports.stop" => {
            let row = serde_json::from_value(p["row"].clone()).map_err(|_| invalid())?;
            if command == "ports.detail" {
                process::detail(&row)
            } else {
                process::stop(
                    &row,
                    p["stamp"].as_str().ok_or_else(invalid)?,
                    p["force"].as_bool().ok_or_else(invalid)?,
                )
            }
        }
        "ports.search" => {
            let q = p["query"].as_str().unwrap_or("").trim().to_lowercase();
            if q.is_empty()
                || (!p["scoped"].as_bool().unwrap_or(false) && q.parse::<u16>().is_err())
            {
                return Ok(json!({"items":[]}));
            }
            let mut rows = sockets::list()?;
            rows.retain(|r| {
                r.port.to_string() == q
                    || r.pid.to_string() == q
                    || r.name.to_lowercase().contains(&q)
            });
            rows.sort_by_key(|r| r.port.to_string() != q);
            let items:Vec<_>=rows.iter().take(6).enumerate().map(|(i,r)|json!({"id":format!("{}-{i}",r.port),"title":format!("{} · {} {}",r.port,r.protocol,r.name),"subtitle":format!("{} · PID {}",r.address,r.pid),"focus":r.port.to_string()})).collect();
            Ok(json!({"items":items}))
        }
        _ => Err(invalid()),
    }
}
