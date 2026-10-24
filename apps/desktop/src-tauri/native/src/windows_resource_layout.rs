//! Fixed layout for separately verified Windows resource generations.
use crate::{
    resources::{sha256, ResourcePlan},
    windows_fallback::windows_fallback_installation,
    windows_resource_stage::canonical_stage_id,
};
use std::collections::BTreeSet;

const INVALID: &str = "Invalid Windows resource staging";

#[derive(Debug, PartialEq, Eq)]
pub struct WindowsResourceLayout {
    pub generation: String,
    pub staging: String,
    pub journal: String,
}

/// The installation comes from the held native fallback lease. The digest comes
/// from the package trust anchor; the stage identity comes from native entropy.
/// This layout grants no permission to delete, overwrite or migrate any contents.
pub fn windows_resource_layout(
    installation: &str,
    manifest_sha256: &str,
    stage_id: &str,
    plan: &ResourcePlan,
) -> Result<WindowsResourceLayout, &'static str> {
    if plan.platform != "windows" || plan.target != "x86_64-pc-windows-msvc" {
        return Err(INVALID);
    }
    let installation = installation.strip_prefix(r"\\?\").unwrap_or(installation);
    let (account, leaf) = installation.rsplit_once('\\').ok_or(INVALID)?;
    let (common, namespace) = account.rsplit_once('\\').ok_or(INVALID)?;
    let namespace = namespace.strip_prefix("eb-").ok_or(INVALID)?;
    if leaf != "database"
        || windows_fallback_installation(common, namespace).map_err(|_| INVALID)? != installation
        || !sha256(manifest_sha256)
    {
        return Err(INVALID);
    }
    canonical_stage_id(stage_id)?;
    let layout = WindowsResourceLayout {
        generation: format!("{account}\\pg-{manifest_sha256}"),
        staging: format!("{account}\\resource-stage-{stage_id}"),
        journal: format!("{account}\\resource-stage.json"),
    };
    // A 64-digit generation name is longer than the canonical UUID staging
    // name and fixed journal name. This bound therefore covers all three.
    paths_fit(&layout.generation, &plan.paths)?;
    Ok(layout)
}

fn paths_fit(root: &str, paths: &BTreeSet<String>) -> Result<(), &'static str> {
    // Inputs are ASCII and relative paths come from the validated build-owned
    // resource plan. Include the manifest; leave space below legacy MAX_PATH.
    if paths
        .iter()
        .map(String::as_str)
        .chain(["manifest.json"])
        .any(|path| root.len() + 1 + path.len() > 240)
    {
        return Err(INVALID);
    }
    Ok(())
}

#[cfg(test)]
#[path = "windows_resource_layout.tests.rs"]
mod tests;
