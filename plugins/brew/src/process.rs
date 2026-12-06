use std::path::{Path, PathBuf};
use std::process::Command;

use super::error::BrewError;
use super::model::{choose_brew, host_cpu, valid_prompt};

pub struct Finished {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

pub struct RunOptions {
    pub auto_update: bool,
    pub askpass: Option<PathBuf>,
}

pub fn locate_brew() -> Option<PathBuf> {
    choose_brew(host_cpu(), executable).map(PathBuf::from)
}

pub fn executable(path: &str) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return meta.permissions().mode() & 0o111 != 0;
    }
    #[cfg(not(unix))]
    {
        true
    }
}

pub fn run(brew: &Path, args: &[String], options: &RunOptions) -> Result<Finished, BrewError> {
    let mut command = Command::new(brew);
    command.args(args);
    command.stdin(std::process::Stdio::null());
    command.stdout(std::process::Stdio::piped());
    command.stderr(std::process::Stdio::piped());
    command.env("HOMEBREW_NO_ANALYTICS", "1");
    command.env("HOMEBREW_NO_ENV_HINTS", "1");
    command.env("HOMEBREW_NO_EMOJI", "1");
    command.env("HOMEBREW_COLOR", "0");
    if !options.auto_update {
        command.env("HOMEBREW_NO_AUTO_UPDATE", "1");
    }
    if let Some(bin) = brew.parent() {
        let mut path = bin.as_os_str().to_os_string();
        path.push(":");
        if let Some(current) = std::env::var_os("PATH") {
            path.push(current);
        }
        command.env("PATH", path);
    }
    if let Some(askpass) = &options.askpass {
        command.env("SUDO_ASKPASS", askpass);
    }
    let output = command.output().map_err(|error| {
        BrewError::failed(one_line(&error.to_string()))
    })?;
    Ok(Finished {
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

pub fn write_askpass(dir: &Path, prompt: &str) -> Result<PathBuf, BrewError> {
    if !valid_prompt(prompt) {
        return Err(BrewError::new("invalid_input"));
    }
    std::fs::create_dir_all(dir).map_err(|_| BrewError::new("storage"))?;
    let path = dir.join("askpass.sh");
    let escaped = prompt
        .trim()
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    let script = format!(
        r#"#!/bin/sh
/usr/bin/osascript <<'APPLESCRIPT'
try
  set dialogResult to display dialog "{escaped}" default answer "" with hidden answer with title "Pixo"
  return text returned of dialogResult
on error number -128
  error number -128
end try
APPLESCRIPT
"#
    );
    std::fs::write(&path, script).map_err(|_| BrewError::new("storage"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| BrewError::new("storage"))?;
    }
    Ok(path)
}

pub fn failure(finished: &Finished, askpass: bool) -> BrewError {
    let text = format!("{}\n{}", finished.stderr, finished.stdout);
    let code = failure_code(&text, askpass);
    if code == "brew_failed" {
        BrewError::failed(one_line(&text))
    } else {
        BrewError::new(code)
    }
}

pub fn failure_code(text: &str, askpass: bool) -> &'static str {
    let lower = text.to_ascii_lowercase();
    if lower.contains("user canceled")
        || lower.contains("user cancelled")
        || lower.contains("error number -128")
    {
        return "sudo_cancelled";
    }
    if askpass
        && (lower.contains("no password was provided")
            || lower.contains("a password is required"))
    {
        return "sudo_cancelled";
    }
    if lower.contains("sudo:")
        || lower.contains("need sudo")
        || lower.contains("terminal is required")
        || lower.contains("incorrect password")
    {
        return "sudo_required";
    }
    "brew_failed"
}

pub fn one_line(text: &str) -> String {
    let plain = strip_ansi(text);
    for line in plain.lines().rev() {
        let line = line.trim();
        if line.is_empty() || line.to_ascii_lowercase().contains("password") {
            continue;
        }
        return line.chars().take(160).collect();
    }
    String::new()
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_codes_prefer_cancel_over_sudo() {
        assert_eq!(failure_code("User canceled.", true), "sudo_cancelled");
        assert_eq!(
            failure_code("sudo: a password is required", true),
            "sudo_cancelled"
        );
        assert_eq!(
            failure_code("sudo: a terminal is required", false),
            "sudo_required"
        );
        assert_eq!(failure_code("Error: wget failed", false), "brew_failed");
    }

    #[test]
    fn one_line_drops_ansi_and_password_lines() {
        assert_eq!(
            one_line("\u{1b}[31mError:\u{1b}[0m first\npassword: secret\nlast line"),
            "last line"
        );
    }
}
