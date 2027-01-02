use serde::{Deserialize, Serialize};

use super::error::DockerError;
use super::model::{Endpoint, EndpointDraft, EndpointKind, normalize};

const MAX_ENDPOINTS: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImportCounts {
    pub imported: u32,
    pub skipped: u32,
    pub unmatched: u32,
    pub dropped: u32,
}

#[derive(Debug)]
pub struct EndpointPlan {
    pub create: Vec<super::model::NormalizedEndpoint>,
    pub skipped: u32,
    pub unmatched: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EndpointFileOut<'a> {
    name: &'a str,
    kind: EndpointKind,
    socket_path: Option<&'a str>,
    ssh_host_id: Option<i64>,
    remote_socket: Option<&'a str>,
    host: Option<&'a str>,
    port: Option<u16>,
    ssh_username: Option<&'a str>,
    ssh_host: Option<&'a str>,
    ssh_port: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EndpointFile {
    name: String,
    kind: EndpointKind,
    #[serde(default)]
    socket_path: Option<String>,
    #[serde(default)]
    ssh_host_id: Option<i64>,
    #[serde(default)]
    remote_socket: Option<String>,
    #[serde(default)]
    host: Option<String>,
    #[serde(default)]
    port: Option<u16>,
    #[serde(default)]
    ssh_username: Option<String>,
    #[serde(default)]
    ssh_host: Option<String>,
    #[serde(default)]
    ssh_port: Option<u16>,
}

pub fn endpoint_signature(
    kind: EndpointKind,
    socket: Option<&str>,
    ssh_host: Option<i64>,
    remote: Option<&str>,
) -> String {
    match kind {
        EndpointKind::Local => format!("local:{}", socket.unwrap_or("")),
        EndpointKind::Ssh => format!("ssh:{}:{}", ssh_host.unwrap_or(0), remote.unwrap_or("")),
    }
}

pub fn export_endpoints<'a>(
    endpoints: &'a [Endpoint],
    hosts: &'a [(i64, String, String, u16)],
) -> Result<String, DockerError> {
    let rows = endpoints
        .iter()
        .map(|endpoint| {
            let matched = endpoint
                .ssh_host_id
                .and_then(|id| hosts.iter().find(|(host_id, _, _, _)| *host_id == id));
            EndpointFileOut {
                name: &endpoint.name,
                kind: endpoint.kind,
                socket_path: endpoint.socket_path.as_deref(),
                ssh_host_id: endpoint.ssh_host_id,
                remote_socket: endpoint.remote_socket.as_deref(),
                host: endpoint.host.as_deref(),
                port: endpoint.port,
                ssh_username: matched.map(|(_, username, _, _)| username.as_str()),
                ssh_host: matched.map(|(_, _, host, _)| host.as_str()),
                ssh_port: matched.map(|(_, _, _, port)| *port),
            }
        })
        .collect::<Vec<_>>();
    serde_json::to_string_pretty(&rows).map_err(|_| DockerError::new("storage"))
}

pub fn plan_endpoints(
    body: &str,
    hosts: &[(i64, String, String, u16)],
    existing: &[Endpoint],
) -> Result<EndpointPlan, DockerError> {
    let files: Vec<EndpointFile> =
        serde_json::from_str(body).map_err(|_| DockerError::new("invalid_input"))?;
    if files.len() > MAX_ENDPOINTS {
        return Err(DockerError::new("too_large"));
    }
    let mut known = existing
        .iter()
        .map(|endpoint| {
            endpoint_signature(
                endpoint.kind,
                endpoint.socket_path.as_deref(),
                endpoint.ssh_host_id,
                endpoint.remote_socket.as_deref(),
            )
        })
        .collect::<Vec<_>>();
    let mut create = Vec::new();
    let mut skipped = 0u32;
    let mut unmatched = 0u32;
    for file in files {
        let ssh_host_id = match file.kind {
            EndpointKind::Local => None,
            EndpointKind::Ssh => match resolve_host(&file, hosts) {
                Some(id) => Some(id),
                None => {
                    unmatched += 1;
                    continue;
                }
            },
        };
        let draft = EndpointDraft {
            id: None,
            name: file.name,
            kind: file.kind,
            socket_path: file.socket_path,
            ssh_host_id,
            remote_socket: file.remote_socket,
            host: None,
            port: None,
        };
        let endpoint = normalize(draft)?;
        let signature = endpoint_signature(
            endpoint.kind,
            endpoint.socket_path.as_deref(),
            endpoint.ssh_host_id,
            endpoint.remote_socket.as_deref(),
        );
        if known.iter().any(|item| item == &signature) {
            skipped += 1;
            continue;
        }
        known.push(signature);
        create.push(endpoint);
    }
    Ok(EndpointPlan {
        create,
        skipped,
        unmatched,
    })
}

fn resolve_host(file: &EndpointFile, hosts: &[(i64, String, String, u16)]) -> Option<i64> {
    let username = file.ssh_username.as_deref().map(str::trim).unwrap_or("");
    let host = file
        .ssh_host
        .as_deref()
        .or(file.host.as_deref())
        .map(str::trim)
        .unwrap_or("");
    let port = file.ssh_port.or(file.port).unwrap_or(22);
    if !username.is_empty() && !host.is_empty() && port > 0 {
        if let Some((id, _, _, _)) = hosts
            .iter()
            .find(|(_, known_user, known_host, known_port)| {
                known_user == username && known_host == host && *known_port == port
            })
        {
            return Some(*id);
        }
    }
    file.ssh_host_id
        .filter(|id| hosts.iter().any(|(host_id, _, _, _)| host_id == id))
}

#[cfg(test)]
mod tests {
    use super::super::model::Endpoint;
    use super::*;

    fn host_list() -> Vec<(i64, String, String, u16)> {
        vec![(8, "dev".into(), "10.0.0.8".into(), 22)]
    }

    fn endpoint(id: i64, kind: EndpointKind, socket: Option<&str>, ssh: Option<i64>) -> Endpoint {
        Endpoint {
            id,
            name: "kept".into(),
            kind,
            socket_path: socket.map(str::to_string),
            ssh_host_id: ssh,
            remote_socket: Some("/var/run/docker.sock".into()),
            host: None,
            port: None,
            source: "manual".into(),
            sort_order: 1,
            last_used_at: 0,
        }
    }

    #[test]
    fn an_ssh_connection_follows_the_user_and_address_not_the_old_id() {
        let body = r#"[{"name":"prod","kind":"ssh","sshHostId":4,"remoteSocket":"/run/podman/podman.sock","sshUsername":"dev","sshHost":"10.0.0.8","sshPort":22}]"#;
        let plan = plan_endpoints(body, &host_list(), &[]).unwrap();
        assert_eq!(plan.unmatched, 0);
        assert_eq!(plan.create.len(), 1);
        assert_eq!(plan.create[0].ssh_host_id, Some(8));
        assert_eq!(
            plan.create[0].remote_socket.as_deref(),
            Some("/run/podman/podman.sock")
        );
    }

    #[test]
    fn an_older_file_can_still_use_a_host_id_that_exists() {
        let body =
            r#"[{"name":"prod","kind":"ssh","sshHostId":8,"remoteSocket":"/var/run/docker.sock"}]"#;
        let plan = plan_endpoints(body, &host_list(), &[]).unwrap();
        assert_eq!(plan.create[0].ssh_host_id, Some(8));
    }

    #[test]
    fn a_missing_host_is_skipped_and_a_duplicate_socket_is_not_created_again() {
        let socket = if cfg!(windows) {
            r"\\.\pipe\docker_engine"
        } else {
            "/var/run/docker.sock"
        };
        let body = serde_json::json!([
            {"name":"gone","kind":"ssh","sshHostId":99},
            {"name":"again","kind":"local","socketPath":socket}
        ]);
        let existing = vec![endpoint(1, EndpointKind::Local, Some(socket), None)];
        let plan = plan_endpoints(&body.to_string(), &host_list(), &existing).unwrap();
        assert_eq!(plan.unmatched, 1);
        assert_eq!(plan.skipped, 1);
        assert!(plan.create.is_empty());
    }
}
