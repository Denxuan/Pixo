pub fn parse_release(version: &str) -> Option<[u64; 3]> {
    let mut numbers = [0; 3];
    let mut parts = version.split('.');
    for number in &mut numbers {
        let text = parts.next()?;
        if text.len() > 1 && text.starts_with('0') {
            return None;
        }
        *number = text.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some(numbers)
}

pub fn is_newer(current: &str, latest: &str) -> bool {
    match (parse_release(current), parse_release(latest)) {
        (Some(current), Some(latest)) => latest > current,
        (None, Some(_)) => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::{is_newer, parse_release};

    #[test]
    fn release_versions_compare_as_three_numbers() {
        assert_eq!(parse_release("1.2.0"), Some([1, 2, 0]));
        assert_eq!(parse_release("1.2"), None);
        assert_eq!(parse_release("01.0.1"), None);
        assert!(is_newer("1.0.0", "1.0.1"));
        assert!(is_newer("1.0.9", "1.0.10"));
        assert!(!is_newer("1.2.0", "1.2.0"));
        assert!(!is_newer("1.2.0", "1.1.9"));
        assert!(is_newer("beta", "1.0.0"));
        assert!(!is_newer("1.0.0", "1.0"));
        assert!(!is_newer("1.0.0", "01.0.1"));
    }
}
