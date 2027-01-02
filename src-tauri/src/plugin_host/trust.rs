use super::*;
use ring::signature::{ED25519, UnparsedPublicKey};
use std::collections::HashMap;

pub(super) fn official(id: &str) -> bool {
    matches!(
        id,
        "api" | "brew" | "devtools" | "docker" | "notes" | "ports" | "sdk" | "ssh"
    )
}

fn key() -> Option<&'static str> {
    option_env!("PIXO_PLUGIN_PUBLIC_KEY").filter(|s| !s.is_empty())
}

fn decode<const N: usize>(text: &str) -> Result<[u8; N], String> {
    if text.len() != N * 2 || !text.is_ascii() {
        return Err("signature".into());
    }
    let mut bytes = [0; N];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[i * 2..i * 2 + 2], 16).map_err(|_| "signature")?;
    }
    Ok(bytes)
}

fn verify(
    public: &str,
    signature: &str,
    id: &str,
    version: &str,
    target: &str,
    digest: &str,
) -> Result<(), String> {
    let message = serde_json::to_vec(&["pixo/plugin/v1", id, version, target, digest])
        .map_err(|_| "signature")?;
    UnparsedPublicKey::new(&ED25519, decode::<32>(public)?)
        .verify(&message, &decode::<64>(signature)?)
        .map_err(|_| "signature".into())
}

pub(super) fn check(
    id: &str,
    version: &str,
    digest: &str,
    signature: Option<&str>,
    installed: bool,
) -> Result<bool, String> {
    let target = target_key(std::env::consts::OS, std::env::consts::ARCH).ok_or("incompatible")?;
    match (key(), signature) {
        (Some(public), Some(sig)) => {
            verify(public, sig, id, version, target, digest)?;
            Ok(true)
        }
        // Pre-signing installations remain usable. A pinned build never accepts
        // an unsigned download, and external IDs always require a signature.
        (_, None) if official(id) && (installed || key().is_none()) => Ok(false),
        _ => Err("signature".into()),
    }
}

pub(super) fn approve(entry: &CatalogEntry, approval: &Approval) -> Result<(), String> {
    if entry.version != approval.version
        || entry.sha256 != approval.sha256
        || entry.permissions != approval.permissions
        || entry.process != approval.process
        || entry.verified != approval.verified
    {
        return Err("approval_changed".into());
    }
    check(
        &entry.id,
        &entry.version,
        &entry.sha256,
        entry.signature.as_deref(),
        false,
    )?;
    Ok(())
}

fn regular(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path).map_err(|_| "integrity")?;
    if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
        return Err("integrity".into());
    }
    fs::read(path).map_err(|_| "integrity".into())
}

fn hashes(bytes: &[u8]) -> Result<HashMap<PathBuf, String>, String> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes));
    let mut remaining = MAX_BYTES as u64;
    let mut map = HashMap::new();
    for (index, entry) in archive.entries().map_err(|_| "integrity")?.enumerate() {
        let mut entry = entry.map_err(|_| "integrity")?;
        let path = entry.path().map_err(|_| "integrity")?.into_owned();
        if index >= 256 || !safe_relative(&path) {
            return Err("integrity".into());
        }
        let kind = entry.header().entry_type();
        if kind.is_dir() {
            continue;
        }
        if !matches!(kind, tar::EntryType::Regular | tar::EntryType::Continuous) {
            return Err("integrity".into());
        }
        remaining = remaining.checked_sub(entry.size()).ok_or("integrity")?;
        let mut digest = Sha256::new();
        io::copy(&mut entry, &mut digest).map_err(|_| "integrity")?;
        let name = path
            .components()
            .filter(|c| !matches!(c, Component::CurDir))
            .collect::<PathBuf>();
        if map
            .insert(name, format!("{:x}", digest.finalize()))
            .is_some()
        {
            return Err("integrity".into());
        }
    }
    Ok(map)
}

fn checked_file(
    dir: &Path,
    files: &HashMap<PathBuf, String>,
    name: &str,
) -> Result<Vec<u8>, String> {
    let bytes = regular(&dir.join(name))?;
    if files.get(Path::new(name)) != Some(&hex_sha256(&bytes)) {
        return Err("integrity".into());
    }
    Ok(bytes)
}

pub(super) fn installed(
    dir: &Path,
    record: &InstalledRecord,
) -> Result<(PackageManifest, String), String> {
    if !valid_id(&record.id) || !real_dir(dir) {
        return Err("integrity".into());
    }
    check(
        &record.id,
        &record.version,
        &record.sha256,
        record.signature.as_deref(),
        true,
    )?;
    let archive = regular(&dir.join("package.tar.gz"))?;
    if hex_sha256(&archive) != record.sha256 {
        return Err("integrity".into());
    }
    let files = hashes(&archive)?;
    let manifest = serde_json::from_slice(&checked_file(dir, &files, "plugin.json")?)
        .map_err(|_| "integrity")?;
    let mut package = read_package(&manifest, std::env::consts::OS)?;
    if package.name != record.id
        || package.version != record.version
        || !same_members(&package.permissions, &record.permissions)
        || !same_members(&package.process, &record.process)
    {
        return Err("integrity".into());
    }
    checked_file(dir, &files, &package.main)?;
    package.library_hash = files.get(Path::new(&package.main)).cloned();
    let ui =
        String::from_utf8(checked_file(dir, &files, &package.browser)?).map_err(|_| "integrity")?;
    Ok((package, ui))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::{
        rand::SystemRandom,
        signature::{Ed25519KeyPair, KeyPair},
    };
    #[test]
    fn node_release_signature_is_accepted_by_the_rust_verifier() {
        // Public test vector from plugin-signatures.mjs, private key discarded.
        verify("05c4541fca3eb4015d360421c10a19bd1b0249590051f3b3c759ea400f1d3028","0e32cf3f8bf116e7bb40b6f6d99b8fd73297e8e1b8137979392765f616c09a3c9990a001a736ffd15368b90b11753acd36555a5cc3624738eae2e3af15459304","demo","1.2.3","linux-amd64",&"f".repeat(64)).unwrap();
    }

    #[test]
    fn changed_permissions_or_download_require_fresh_approval() {
        let entry = CatalogEntry {
            id: "notes".into(),
            version: "1".into(),
            sha256: "a".repeat(64),
            permissions: vec!["path:appdata".into()],
            process: vec![],
            verified: false,
            isolated: false,
            name: String::new(),
            description: String::new(),
            order: 0,
            url: String::new(),
            icon: String::new(),
            category: String::new(),
            category_id: String::new(),
            signature: None,
        };
        let mut approval = Approval {
            version: entry.version.clone(),
            sha256: entry.sha256.clone(),
            permissions: vec![],
            process: vec![],
            verified: false,
        };
        assert_eq!(approve(&entry, &approval), Err("approval_changed".into()));
        approval.permissions.clone_from(&entry.permissions);
        approval.sha256 = "b".repeat(64);
        assert_eq!(approve(&entry, &approval), Err("approval_changed".into()));
        approval.sha256.clone_from(&entry.sha256);
        approval.process.push("example".into());
        assert_eq!(approve(&entry, &approval), Err("approval_changed".into()));
    }

    #[test]
    fn signatures_bind_platform_identity_version_and_archive() {
        let bytes = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(bytes.as_ref()).unwrap();
        let hex = |bytes: &[u8]| bytes.iter().map(|v| format!("{v:02x}")).collect::<String>();
        let public = hex(pair.public_key().as_ref());
        let sig = hex(pair
            .sign(br#"["pixo/plugin/v1","demo","1","target","hash"]"#)
            .as_ref());
        assert!(verify(&public, &sig, "demo", "1", "target", "hash").is_ok());
        for [id, version, target, hash] in [
            ["other", "1", "target", "hash"],
            ["demo", "2", "target", "hash"],
            ["demo", "1", "other", "hash"],
            ["demo", "1", "target", "bad"],
        ] {
            assert!(verify(&public, &sig, id, version, target, hash).is_err());
        }
        assert!(check("external", "1", "hash", None, true).is_err());
        assert_eq!(check("notes", "1", "hash", None, true), Ok(false));
    }
}
