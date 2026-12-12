use std::path::Path;
use std::process::{Command, Stdio};

use super::error::SshError;

pub fn generate(path: &Path) -> Result<(), SshError> {
    if !path.is_absolute() || path.parent().is_none_or(|parent| !parent.is_dir()) {
        return Err(SshError::new("invalid_input"));
    }
    let public = public_path(path);
    if path.symlink_metadata().is_ok() || public.symlink_metadata().is_ok() {
        return Err(SshError::new("already_exists"));
    }
    let status = Command::new("ssh-keygen")
        .arg("-t")
        .arg("ed25519")
        .arg("-f")
        .arg(path)
        .arg("-N")
        .arg("")
        .arg("-C")
        .arg("pixo")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    match status {
        Err(_) => Err(SshError::new("keygen_unavailable")),
        Ok(status) if status.success() && path.is_file() => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
                if public.is_file() {
                    let _ = std::fs::set_permissions(&public, std::fs::Permissions::from_mode(0o644));
                }
            }
            Ok(())
        }
        Ok(_) => {
            let _ = std::fs::remove_file(path);
            let _ = std::fs::remove_file(public);
            Err(SshError::new("keygen_failed"))
        }
    }
}

fn public_path(path: &Path) -> std::path::PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".pub");
    std::path::PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    use super::generate;

    #[test]
    fn refuses_to_replace_an_existing_key() {
        let path = std::env::temp_dir().join(format!("pixo-key-{}", std::process::id()));
        std::fs::write(&path, "x").unwrap();
        assert_eq!(generate(&path).unwrap_err().code, "already_exists");
        let _ = std::fs::remove_file(path);
    }
}
