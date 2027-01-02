use std::collections::BTreeMap;

use super::error::ApiError;
use super::model::valid_var_name;

#[derive(Clone, Debug)]
pub struct Binding {
    pub value: String,
    pub secret: bool,
}

// Resolve only a complete reference. Literal credentials may contain braces.
pub fn auth_value(value: String, vars: &BTreeMap<String, Binding>) -> Result<String, ApiError> {
    let name = value.strip_prefix("{{").and_then(|rest| rest.strip_suffix("}}"));
    if name.is_some_and(valid_var_name) {
        apply(&value, vars, false)
    } else {
        Ok(value)
    }
}

pub fn apply(input: &str, vars: &BTreeMap<String, Binding>, redact: bool) -> Result<String, ApiError> {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::new();
    let mut index = 0;
    while index < chars.len() {
        if chars[index] == '{' && chars.get(index + 1) == Some(&'{') {
            if let Some(end) = chars[index + 2..].iter().position(|ch| *ch == '}').map(|pos| index + 2 + pos) {
                if chars.get(end + 1) == Some(&'}') {
                    let name: String = chars[index + 2..end].iter().collect();
                    if valid_var_name(&name) {
                        let Some(binding) = vars.get(&name) else {
                            return Err(ApiError::with("unresolved_variable", serde_json::json!({ "name": name })));
                        };
                        if binding.secret && binding.value.is_empty() {
                            return Err(ApiError::with("secret_missing", serde_json::json!({ "name": name })));
                        }
                        if binding.secret && redact {
                            out.push_str("•••");
                        } else {
                            out.push_str(&binding.value);
                        }
                        index = end + 2;
                        continue;
                    }
                }
            }
        }
        out.push(chars[index]);
        index += 1;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars() -> BTreeMap<String, Binding> {
        let mut map = BTreeMap::new();
        map.insert(
            "baseUrl".to_string(),
            Binding {
                value: "https://example.com".to_string(),
                secret: false,
            },
        );
        map.insert(
            "token".to_string(),
            Binding {
                value: "secret-token".to_string(),
                secret: true,
            },
        );
        map
    }

    #[test]
    fn environment_value_replaces_the_name() {
        let text = apply("{{baseUrl}}/users", &vars(), false).unwrap();
        assert_eq!(text, "https://example.com/users");
    }

    #[test]
    fn secrets_redact_and_plain_values_stay() {
        let text = apply("Bearer {{token}} {{baseUrl}}", &vars(), true).unwrap();
        assert_eq!(text, "Bearer ••• https://example.com");
        let live = apply("Bearer {{token}}", &vars(), false).unwrap();
        assert_eq!(live, "Bearer secret-token");
    }

    #[test]
    fn unknown_name_fails() {
        let error = apply("{{missing}}", &vars(), false).unwrap_err();
        assert_eq!(error.code, "unresolved_variable");
        assert_eq!(error.params["name"], "missing");
    }

    #[test]
    fn empty_secret_fails() {
        let mut map = vars();
        map.insert(
            "token".to_string(),
            Binding {
                value: String::new(),
                secret: true,
            },
        );
        let error = apply("{{token}}", &map, false).unwrap_err();
        assert_eq!(error.code, "secret_missing");
    }

    #[test]
    fn unmatched_braces_stay_literal() {
        let text = apply("keep {{ not a var }} and {baseUrl}", &vars(), false).unwrap();
        assert_eq!(text, "keep {{ not a var }} and {baseUrl}");
    }
}
