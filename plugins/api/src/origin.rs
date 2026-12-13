use url::Url;

pub fn keeps_credentials(from: &Url, to: &Url) -> bool {
    if !same_host(from, to) {
        return false;
    }
    let from_scheme = from.scheme();
    let to_scheme = to.scheme();
    let from_port = from.port_or_known_default().unwrap_or(0);
    let to_port = to.port_or_known_default().unwrap_or(0);
    if from_scheme == to_scheme {
        return from_port == to_port;
    }
    from_scheme == "http"
        && to_scheme == "https"
        && (from_port == to_port || (from_port == 80 && to_port == 443))
}

fn same_host(from: &Url, to: &Url) -> bool {
    match (from.host_str(), to.host_str()) {
        (Some(left), Some(right)) => left.eq_ignore_ascii_case(right),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn strips_credentials_when_the_host_or_port_changes() {
        assert!(!keeps_credentials(&url("https://a.example/x"), &url("https://b.example/x")));
        assert!(!keeps_credentials(&url("https://a.example/x"), &url("https://a.example:8443/x")));
        assert!(!keeps_credentials(&url("https://a.example/x"), &url("http://a.example/x")));
    }

    #[test]
    fn keeps_credentials_on_https_upgrade_and_same_origin() {
        assert!(keeps_credentials(&url("http://a.example/x"), &url("https://a.example/y")));
        assert!(keeps_credentials(&url("http://a.example:80/x"), &url("https://a.example:443/y")));
        assert!(keeps_credentials(&url("https://a.example/x"), &url("https://a.example/y")));
        assert!(keeps_credentials(&url("http://a.example:8080/x"), &url("https://a.example:8080/y")));
    }
}
