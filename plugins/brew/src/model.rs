#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cpu {
    Arm,
    Intel,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Formula,
    Cask,
}

impl Kind {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "formula" => Some(Self::Formula),
            "cask" => Some(Self::Cask),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Formula => "formula",
            Self::Cask => "cask",
        }
    }

    pub fn flag(self) -> &'static str {
        match self {
            Self::Formula => "--formula",
            Self::Cask => "--cask",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Installed {
    pub kind: Kind,
    pub name: String,
    pub display_name: String,
    pub installed_version: String,
    pub pinned: bool,
    pub app_name: Option<String>,
    pub dependencies: Vec<String>,
    pub requested: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outdated {
    pub kind: Kind,
    pub name: String,
    pub installed_version: String,
    pub current_version: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Package {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    pub display_name: String,
    pub installed_version: String,
    pub current_version: Option<String>,
    pub pinned: bool,
    pub updatable: bool,
    pub self_updating: bool,
    pub app_name: Option<String>,
    pub dependencies: Vec<String>,
    pub requested: bool,
}

pub fn host_cpu() -> Cpu {
    if cfg!(target_arch = "aarch64") {
        Cpu::Arm
    } else {
        Cpu::Intel
    }
}

pub fn choose_brew(cpu: Cpu, exists: impl Fn(&str) -> bool) -> Option<String> {
    let candidates = match cpu {
        Cpu::Arm => ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"],
        Cpu::Intel => ["/usr/local/bin/brew", "/opt/homebrew/bin/brew"],
    };
    candidates
        .into_iter()
        .find(|path| exists(path))
        .map(str::to_string)
}

pub fn valid_token(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty()
        && !value.starts_with('-')
        && !value.contains("..")
        && value.chars().count() <= 200
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '@' | '+' | '.' | '_' | '/' | '-'))
}

pub fn valid_prompt(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty()
        && value.chars().count() <= 180
        && !value.contains("APPLESCRIPT")
        && value
            .chars()
            .all(|ch| ch != '\n' && ch != '\r' && ch != '\u{1b}')
}

pub fn classify(installed: &[Installed], outdated: &[Outdated], greedy: &[Outdated]) -> Vec<Package> {
    let mut packages: Vec<Package> = installed
        .iter()
        .map(|item| Package {
            id: format!("{}:{}", item.kind.as_str(), item.name),
            kind: item.kind,
            name: item.name.clone(),
            display_name: item.display_name.clone(),
            installed_version: item.installed_version.clone(),
            current_version: None,
            pinned: item.pinned,
            updatable: false,
            self_updating: false,
            app_name: item.app_name.clone(),
            dependencies: item.dependencies.clone(),
            requested: item.requested,
        })
        .collect();

    for change in outdated {
        if let Some(package) = find_mut(&mut packages, change.kind, &change.name) {
            if package.pinned {
                continue;
            }
            package.updatable = true;
            package.current_version = Some(change.current_version.clone());
            if package.installed_version.is_empty() {
                package.installed_version = change.installed_version.clone();
            }
        }
    }

    for change in greedy {
        if outdated
            .iter()
            .any(|item| item.kind == change.kind && item.name == change.name)
        {
            continue;
        }
        if let Some(package) = find_mut(&mut packages, change.kind, &change.name) {
            if package.pinned || package.updatable {
                continue;
            }
            package.self_updating = true;
        }
    }

    packages.sort_by(|left, right| {
        left.display_name
            .to_ascii_lowercase()
            .cmp(&right.display_name.to_ascii_lowercase())
            .then(left.name.cmp(&right.name))
    });
    packages
}

fn find_mut<'a>(packages: &'a mut [Package], kind: Kind, name: &str) -> Option<&'a mut Package> {
    packages
        .iter_mut()
        .find(|package| package.kind == kind && package.name == name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apple_silicon_prefers_the_opt_prefix() {
        assert_eq!(
            choose_brew(Cpu::Arm, |path| path == "/opt/homebrew/bin/brew"),
            Some("/opt/homebrew/bin/brew".to_string())
        );
        assert_eq!(
            choose_brew(Cpu::Intel, |path| {
                path == "/usr/local/bin/brew" || path == "/opt/homebrew/bin/brew"
            }),
            Some("/usr/local/bin/brew".to_string())
        );
        assert_eq!(
            choose_brew(Cpu::Arm, |path| path == "/usr/local/bin/brew"),
            Some("/usr/local/bin/brew".to_string())
        );
        assert_eq!(choose_brew(Cpu::Intel, |_| false), None);
    }

    #[test]
    fn tokens_reject_flags_and_traversal() {
        assert!(valid_token("wget"));
        assert!(valid_token("python@3.14"));
        assert!(valid_token("homebrew/cask/firefox"));
        assert!(!valid_token(""));
        assert!(!valid_token("-f"));
        assert!(!valid_token("../wget"));
        assert!(!valid_token("wget;rm"));
        assert!(valid_prompt("Pixo needs your password."));
        assert!(!valid_prompt(""));
        assert!(!valid_prompt("line\nbreak"));
    }

    #[test]
    fn groups_separate_updates_from_self_updating_and_pinned() {
        let installed = vec![
            sample(Kind::Formula, "wget", "1.0", false, None),
            sample(Kind::Formula, "git", "2.0", true, None),
            sample(Kind::Cask, "firefox", "100", false, Some("Firefox".into())),
            sample(Kind::Cask, "google-chrome", "120", false, Some("Google Chrome".into())),
        ];
        let outdated = vec![
            change(Kind::Formula, "wget", "1.0", "1.1"),
            change(Kind::Formula, "git", "2.0", "2.1"),
        ];
        let greedy = vec![
            change(Kind::Formula, "wget", "1.0", "1.1"),
            change(Kind::Formula, "git", "2.0", "2.1"),
            change(Kind::Cask, "google-chrome", "120", "121"),
        ];
        let packages = classify(&installed, &outdated, &greedy);
        let wget = find(&packages, "wget");
        assert!(wget.updatable);
        assert_eq!(wget.current_version.as_deref(), Some("1.1"));
        assert!(!wget.self_updating);
        let git = find(&packages, "git");
        assert!(git.pinned);
        assert!(!git.updatable);
        assert!(git.current_version.is_none());
        let firefox = find(&packages, "firefox");
        assert!(!firefox.updatable);
        assert!(!firefox.self_updating);
        assert_eq!(firefox.app_name.as_deref(), Some("Firefox"));
        let chrome = find(&packages, "google-chrome");
        assert!(chrome.self_updating);
        assert!(!chrome.updatable);
        assert!(chrome.current_version.is_none());
    }

    fn sample(
        kind: Kind,
        name: &str,
        version: &str,
        pinned: bool,
        app_name: Option<String>,
    ) -> Installed {
        Installed {
            kind,
            name: name.into(),
            display_name: name.into(),
            installed_version: version.into(),
            pinned,
            app_name,
            dependencies: Vec::new(),
            requested: true,
        }
    }

    fn change(kind: Kind, name: &str, installed: &str, current: &str) -> Outdated {
        Outdated {
            kind,
            name: name.into(),
            installed_version: installed.into(),
            current_version: current.into(),
        }
    }

    fn find<'a>(packages: &'a [Package], name: &str) -> &'a Package {
        packages
            .iter()
            .find(|package| package.name == name)
            .unwrap()
    }
}
