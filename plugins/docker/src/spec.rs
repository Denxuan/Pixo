use std::collections::HashMap;

use bollard::models::{
    ContainerConfig, ContainerInspectResponse, ContainerState, DeviceRequest, HostConfig,
    MountPoint, MountPointTypeEnum, PortBinding,
};

use super::error::DockerError;
use super::model::{
    ContainerForm, ContainerRunRequest, EnvInput, MountInput, format_cpu,
};

pub fn form_of(inspect: &ContainerInspectResponse) -> Result<ContainerForm, DockerError> {
    let config = inspect.config.as_ref();
    let host = inspect.host_config.as_ref();
    let name = inspect
        .name
        .as_deref()
        .unwrap_or("")
        .trim()
        .trim_start_matches('/')
        .to_string();
    let image = config
        .and_then(|item| item.image.clone())
        .filter(|value| !value.trim().is_empty())
        .or_else(|| inspect.image.clone())
        .unwrap_or_default();
    if name.is_empty() || image.trim().is_empty() {
        return Err(DockerError::new("not_found"));
    }
    let host = host.cloned().unwrap_or_default();
    Ok(ContainerForm {
        id: inspect.id.clone().unwrap_or_default(),
        name,
        image,
        running: config_running(inspect.state.as_ref()),
        restart: restart_name(&host),
        network: network_name(&host),
        ports: published_ports(&host),
        mounts: form_mounts(inspect.mounts.as_deref().unwrap_or(&[])),
        env: form_env(config),
        command: join_command(config.and_then(|item| item.cmd.as_deref()).unwrap_or(&[])),
        workdir: config
            .and_then(|item| item.working_dir.clone())
            .filter(|value| value.starts_with('/') || windows_path(value))
            .unwrap_or_default(),
        memory_mb: memory_mb(host.memory.unwrap_or(0)),
        cpu: format_cpu(host.nano_cpus.unwrap_or(0)),
        privileged: host.privileged.unwrap_or(false),
        gpu: uses_gpu(host.device_requests.as_deref().unwrap_or(&[])),
    })
}

pub fn run_request(form: &ContainerForm, image: &str) -> ContainerRunRequest {
    ContainerRunRequest {
        image: image.to_string(),
        name: form.name.clone(),
        restart: form.restart.clone(),
        network: form.network.clone(),
        ports: form.ports.join(" "),
        mounts: form.mounts.clone(),
        env: form.env.clone(),
        command: form.command.clone(),
        workdir: form.workdir.clone(),
        memory_mb: form.memory_mb,
        cpu: form.cpu.clone(),
        privileged: form.privileged,
        gpu: form.gpu,
    }
}

pub fn park_name(id: &str) -> String {
    let hex: String = id.chars().filter(|ch| ch.is_ascii_hexdigit()).take(12).collect();
    if hex.len() >= 4 {
        format!("pixo{hex}")
    } else {
        "pixopark".to_string()
    }
}

pub fn preserved(config: &ContainerConfig) -> Preserved {
    Preserved {
        labels: config.labels.clone().filter(|items| !items.is_empty()),
        entrypoint: config.entrypoint.clone().filter(|items| !items.is_empty()),
        user: blank(config.user.as_deref()),
        hostname: blank(config.hostname.as_deref()),
        tty: config.tty.filter(|value| *value),
        open_stdin: config.open_stdin.filter(|value| *value),
    }
}

#[derive(Debug, Clone, Default)]
pub struct Preserved {
    pub labels: Option<HashMap<String, String>>,
    pub entrypoint: Option<Vec<String>>,
    pub user: Option<String>,
    pub hostname: Option<String>,
    pub tty: Option<bool>,
    pub open_stdin: Option<bool>,
}

fn config_running(state: Option<&ContainerState>) -> bool {
    let Some(state) = state else {
        return false;
    };
    let status = state
        .status
        .map(|item| item.to_string())
        .unwrap_or_default();
    status == "running" || status == "restarting" || status == "paused"
}

pub fn should_resume(state: Option<&ContainerState>) -> bool {
    let Some(state) = state else {
        return false;
    };
    let status = state
        .status
        .map(|item| item.to_string())
        .unwrap_or_default();
    status == "running" || status == "restarting"
}

fn restart_name(host: &HostConfig) -> String {
    let name = host
        .restart_policy
        .as_ref()
        .and_then(|policy| policy.name)
        .map(|name| name.to_string())
        .unwrap_or_default();
    if matches!(name.as_str(), "" | "no") {
        "no".to_string()
    } else {
        name
    }
}

fn network_name(host: &HostConfig) -> String {
    match host.network_mode.as_deref().unwrap_or("").trim() {
        "" | "default" => "bridge".to_string(),
        other => other.to_string(),
    }
}

fn published_ports(host: &HostConfig) -> Vec<String> {
    let Some(bindings) = host.port_bindings.as_ref() else {
        return Vec::new();
    };
    let mut ports = Vec::new();
    for (key, values) in bindings {
        let Some((container, protocol)) = key.split_once('/') else {
            continue;
        };
        let Ok(container) = container.parse::<u16>() else {
            continue;
        };
        if container == 0 {
            continue;
        }
        let udp = protocol.eq_ignore_ascii_case("udp");
        let Some(values) = values else {
            continue;
        };
        for binding in values {
            let Some(label) = port_label(binding, container, udp) else {
                continue;
            };
            ports.push(label);
        }
    }
    ports.sort();
    ports.dedup();
    ports
}

fn port_label(binding: &PortBinding, container: u16, udp: bool) -> Option<String> {
    let host = binding.host_port.as_deref().unwrap_or("").trim();
    let host: u16 = host.parse().ok()?;
    if host == 0 {
        return None;
    }
    let suffix = if udp { "/udp" } else { "" };
    Some(format!("{host}:{container}{suffix}"))
}

fn form_mounts(mounts: &[MountPoint]) -> Vec<MountInput> {
    let mut rows = Vec::new();
    for mount in mounts {
        let target = mount.destination.clone().unwrap_or_default();
        if target.is_empty() {
            continue;
        }
        let (kind, source) = match mount.typ {
            Some(MountPointTypeEnum::BIND) => ("bind", mount.source.clone().unwrap_or_default()),
            Some(MountPointTypeEnum::VOLUME) => ("volume", mount.name.clone().unwrap_or_default()),
            _ => continue,
        };
        if source.is_empty() {
            continue;
        }
        rows.push(MountInput {
            kind: kind.to_string(),
            source,
            target,
            read_only: !mount.rw.unwrap_or(true),
        });
    }
    rows
}

fn form_env(config: Option<&ContainerConfig>) -> Vec<EnvInput> {
    let Some(config) = config else {
        return Vec::new();
    };
    let mut rows = Vec::new();
    for item in config.env.as_deref().unwrap_or(&[]) {
        let Some((key, value)) = item.split_once('=') else {
            continue;
        };
        if !super::model::env_key_ok(key) || value.len() > 4096 || value.chars().any(char::is_control) {
            continue;
        }
        rows.push(EnvInput {
            key: key.to_string(),
            value: value.to_string(),
        });
    }
    rows
}

fn join_command(args: &[String]) -> String {
    args.iter()
        .map(|arg| {
            if arg.is_empty() || arg.chars().any(char::is_whitespace) {
                if !arg.contains('"') {
                    format!("\"{arg}\"")
                } else if !arg.contains('\'') {
                    format!("'{arg}'")
                } else {
                    arg.clone()
                }
            } else {
                arg.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn uses_gpu(requests: &[DeviceRequest]) -> bool {
    requests.iter().any(|request| {
        request
            .driver
            .as_deref()
            .is_some_and(|driver| driver.eq_ignore_ascii_case("nvidia"))
            || request.capabilities.as_ref().is_some_and(|groups| {
                groups.iter().flatten().any(|item| item.eq_ignore_ascii_case("gpu"))
            })
    })
}

fn memory_mb(bytes: i64) -> u64 {
    if bytes <= 0 {
        return 0;
    }
    (bytes as u64).div_ceil(1024 * 1024).clamp(1, 1_048_576)
}

fn windows_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

fn blank(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use bollard::models::{
        ContainerConfig, ContainerInspectResponse, ContainerState, ContainerStateStatusEnum,
        DeviceRequest, HostConfig, MountPoint, MountPointTypeEnum, PortBinding, RestartPolicy,
        RestartPolicyNameEnum,
    };

    use super::{form_of, park_name, should_resume};

    #[test]
    fn inspect_becomes_the_edit_form() {
        let mut ports = HashMap::new();
        ports.insert(
            "80/tcp".to_string(),
            Some(vec![PortBinding {
                host_ip: Some("0.0.0.0".into()),
                host_port: Some("8080".into()),
            }]),
        );
        let form = form_of(&ContainerInspectResponse {
            id: Some("abcdef1234567890".into()),
            name: Some("/web".into()),
            state: Some(ContainerState {
                status: Some(ContainerStateStatusEnum::RUNNING),
                running: Some(true),
                ..ContainerState::default()
            }),
            config: Some(ContainerConfig {
                image: Some("nginx:1.27".into()),
                env: Some(vec!["SITE=pixo".into(), "PATH=/usr/bin".into()]),
                cmd: Some(vec!["nginx".into(), "-g".into(), "daemon off;".into()]),
                working_dir: Some("/usr/share/nginx/html".into()),
                ..ContainerConfig::default()
            }),
            host_config: Some(HostConfig {
                network_mode: Some("apps".into()),
                port_bindings: Some(ports),
                restart_policy: Some(RestartPolicy {
                    name: Some(RestartPolicyNameEnum::UNLESS_STOPPED),
                    maximum_retry_count: None,
                }),
                memory: Some(268_435_456),
                nano_cpus: Some(500_000_000),
                privileged: Some(true),
                device_requests: Some(vec![DeviceRequest {
                    capabilities: Some(vec![vec!["gpu".into()]]),
                    ..DeviceRequest::default()
                }]),
                ..HostConfig::default()
            }),
            mounts: Some(vec![
                MountPoint {
                    typ: Some(MountPointTypeEnum::BIND),
                    source: Some("/data/html".into()),
                    destination: Some("/usr/share/nginx/html".into()),
                    rw: Some(false),
                    ..MountPoint::default()
                },
                MountPoint {
                    typ: Some(MountPointTypeEnum::VOLUME),
                    name: Some("web-logs".into()),
                    destination: Some("/var/log/nginx".into()),
                    rw: Some(true),
                    ..MountPoint::default()
                },
            ]),
            ..ContainerInspectResponse::default()
        })
        .unwrap();
        assert_eq!(form.name, "web");
        assert_eq!(form.image, "nginx:1.27");
        assert!(form.running);
        assert_eq!(form.restart, "unless-stopped");
        assert_eq!(form.network, "apps");
        assert_eq!(form.ports, vec!["8080:80".to_string()]);
        assert_eq!(form.mounts[0].kind, "bind");
        assert!(form.mounts[0].read_only);
        assert_eq!(form.mounts[1].source, "web-logs");
        assert_eq!(form.env.len(), 2);
        assert_eq!(form.command, "nginx -g \"daemon off;\"");
        assert_eq!(form.memory_mb, 256);
        assert_eq!(form.cpu, "0.5");
        assert!(form.privileged && form.gpu);
        assert!(!should_resume(Some(&ContainerState {
            status: Some(ContainerStateStatusEnum::EXITED),
            ..ContainerState::default()
        })));
        assert!(should_resume(Some(&ContainerState {
            status: Some(ContainerStateStatusEnum::RUNNING),
            ..ContainerState::default()
        })));
        assert_eq!(park_name("abcdef1234567890"), "pixoabcdef123456");
    }
}
