use crate::protocol::exact_fields;
use serde_json::Value;
use std::collections::BTreeSet;

pub const POSTGRES_RESOURCE_POLICY: &str = include_str!("../assets/postgresql-policy.json");
const MAX_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const INVALID: &str = "Invalid database resources";

pub struct ResourcePlan {
    pub platform: String,
    pub target: String,
    pub version: String,
    pub source_url: String,
    pub source_sha256: String,
    pub paths: BTreeSet<String>,
    pub directories: BTreeSet<String>,
}

pub struct ResourceFile {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, &'static str> {
    value[key].as_str().ok_or(INVALID)
}

pub(crate) fn sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn portable_path(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 240
        && value.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._+-".contains(&byte))
        })
}

fn strings(value: &Value) -> Result<Vec<&str>, &'static str> {
    let values = value.as_array().ok_or(INVALID)?;
    if values.is_empty() || values.len() > 4096 {
        return Err(INVALID);
    }
    values
        .iter()
        .map(|value| value.as_str().ok_or(INVALID))
        .collect()
}

/// The build-owned policy pins origins and the complete packaged asset inventory.
pub fn resource_plan(policy: &str, target: &str) -> Result<ResourcePlan, &'static str> {
    if policy.len() > MAX_MANIFEST_BYTES {
        return Err(INVALID);
    }
    let value: Value = serde_json::from_str(policy).map_err(|_| INVALID)?;
    if !exact_fields(
        &value,
        &[
            "format",
            "postgresVersion",
            "archives",
            "platforms",
            "sharedFiles",
        ],
    ) || value["format"].as_u64() != Some(1)
    {
        return Err(INVALID);
    }
    let version = text(&value, "postgresVersion")?;
    let minor = version.strip_prefix("17.").ok_or(INVALID)?;
    if minor.parse::<u16>().map_err(|_| INVALID)?.to_string() != minor {
        return Err(INVALID);
    }
    if !exact_fields(&value["archives"], &["source", "windows"])
        || !exact_fields(&value["platforms"], &["macos", "linux", "windows"])
    {
        return Err(INVALID);
    }
    let platform = match target {
        "aarch64-apple-darwin" | "x86_64-apple-darwin" => "macos",
        "aarch64-unknown-linux-gnu" | "x86_64-unknown-linux-gnu" => "linux",
        "x86_64-pc-windows-msvc" => "windows",
        _ => return Err(INVALID),
    };
    let config = &value["platforms"][platform];
    if !exact_fields(
        config,
        &[
            "targets",
            "archive",
            "shareDirectory",
            "nativeFiles",
            "notices",
        ],
    ) || !strings(&config["targets"])?.contains(&target)
    {
        return Err(INVALID);
    }
    let archive_name = if platform == "windows" {
        "windows"
    } else {
        "source"
    };
    let share = if platform == "windows" {
        "share"
    } else {
        "share/postgresql"
    };
    if config["archive"] != archive_name || config["shareDirectory"] != share {
        return Err(INVALID);
    }
    let archive = &value["archives"][archive_name];
    if !exact_fields(archive, &["url", "sha256"]) {
        return Err(INVALID);
    }
    let url = text(archive, "url")?;
    let digest = text(archive, "sha256")?;
    if !sha256(digest) {
        return Err(INVALID);
    }
    if platform == "windows" {
        let prefix = format!("https://get.enterprisedb.com/postgresql/postgresql-{version}-");
        let build = url
            .strip_prefix(&prefix)
            .and_then(|value| value.strip_suffix("-windows-x64-binaries.zip"))
            .ok_or(INVALID)?;
        let number = build.parse::<u16>().map_err(|_| INVALID)?;
        if number == 0 || number.to_string() != build {
            return Err(INVALID);
        }
    } else if url
        != format!("https://ftp.postgresql.org/pub/source/v{version}/postgresql-{version}.tar.bz2")
    {
        return Err(INVALID);
    }
    let mut paths = BTreeSet::new();
    let mut folded = BTreeSet::new();
    for path in strings(&config["nativeFiles"])? {
        if !path.starts_with("bin/") && !path.starts_with("lib/") {
            return Err(INVALID);
        }
        add_path(&mut paths, &mut folded, path.to_owned())?;
    }
    for path in strings(&config["notices"])? {
        if path.contains('/') {
            return Err(INVALID);
        }
        add_path(&mut paths, &mut folded, path.to_owned())?;
    }
    for path in strings(&value["sharedFiles"])? {
        add_path(&mut paths, &mut folded, format!("{share}/{path}"))?;
    }
    let mut directories = BTreeSet::from([String::new()]);
    for name in &paths {
        let mut path = name.as_str();
        while let Some((parent, _)) = path.rsplit_once('/') {
            if paths.contains(parent) {
                return Err(INVALID);
            }
            directories.insert(parent.to_owned());
            path = parent;
        }
    }
    Ok(ResourcePlan {
        platform: platform.to_owned(),
        target: target.to_owned(),
        version: version.to_owned(),
        source_url: url.to_owned(),
        source_sha256: digest.to_owned(),
        paths,
        directories,
    })
}

fn add_path(
    paths: &mut BTreeSet<String>,
    folded: &mut BTreeSet<String>,
    path: String,
) -> Result<(), &'static str> {
    if !portable_path(&path)
        || path.eq_ignore_ascii_case("manifest.json")
        || !folded.insert(path.to_ascii_lowercase())
    {
        return Err(INVALID);
    }
    paths.insert(path);
    Ok(())
}

/// A manifest is accepted only for the selected target and complete reviewed inventory.
pub fn resource_manifest(
    payload: &str,
    plan: &ResourcePlan,
) -> Result<Vec<ResourceFile>, &'static str> {
    if payload.len() > MAX_MANIFEST_BYTES {
        return Err(INVALID);
    }
    let value: Value = serde_json::from_str(payload).map_err(|_| INVALID)?;
    if !exact_fields(
        &value,
        &[
            "format",
            "postgresVersion",
            "target",
            "sourceSha256",
            "files",
        ],
    ) || value["format"].as_u64() != Some(1)
        || value["postgresVersion"] != plan.version
        || value["target"] != plan.target
        || value["sourceSha256"] != plan.source_sha256
    {
        return Err(INVALID);
    }
    let entries = value["files"].as_array().ok_or(INVALID)?;
    if entries.len() != plan.paths.len() {
        return Err(INVALID);
    }
    let mut files = Vec::with_capacity(entries.len());
    let mut total = 0_u64;
    for (entry, expected) in entries.iter().zip(&plan.paths) {
        if !exact_fields(entry, &["path", "bytes", "sha256"]) || entry["path"] != *expected {
            return Err(INVALID);
        }
        let size = entry["bytes"].as_u64().ok_or(INVALID)?;
        let digest = text(entry, "sha256")?;
        if size > MAX_FILE_BYTES || !sha256(digest) {
            return Err(INVALID);
        }
        total = resource_total(total, size)?;
        files.push(ResourceFile {
            path: expected.to_owned(),
            bytes: size,
            sha256: digest.to_owned(),
        });
    }
    Ok(files)
}

fn resource_total(current: u64, additional: u64) -> Result<u64, &'static str> {
    current
        .checked_add(additional)
        .filter(|total| *total <= MAX_TOTAL_BYTES)
        .ok_or(INVALID)
}

pub fn verify_resource_file(
    expected: &ResourceFile,
    bytes: u64,
    sha256: &str,
    regular: bool,
    linked: bool,
) -> Result<(), &'static str> {
    if !regular || linked || expected.bytes != bytes || expected.sha256 != sha256 {
        return Err(INVALID);
    }
    Ok(())
}

/// Bundled Unix assets must be owner-readable, never writable by other users,
/// and executable by the owner when they are directories or runtime programs.
pub fn resource_permissions(
    mode: u32,
    directory: bool,
    executable: bool,
) -> Result<(), &'static str> {
    if mode & 0o7022 != 0 || mode & 0o400 == 0 || ((directory || executable) && mode & 0o100 == 0) {
        return Err(INVALID);
    }
    Ok(())
}

#[cfg(test)]
#[path = "resources.tests.rs"]
mod tests;
