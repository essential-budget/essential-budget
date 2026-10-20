//! Build-time resource inspection; no feature-facing filesystem command is exposed.
use essential_budget_native::{resource_plan, POSTGRES_RESOURCE_POLICY};
use serde_json::json;
use std::io::Write;
use std::path::Path;

fn run() -> Result<serde_json::Value, &'static str> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    #[cfg(feature = "local-baseline")]
    if args.as_slice() == ["local-baseline"] {
        return Ok(json!({"sql": essential_budget_desktop::LOCAL_BASELINE_SQL}));
    }
    #[cfg(feature = "bundled-database")]
    if args.len() == 2 && args[0] == "verify-packaged" {
        let checked = essential_budget_desktop::verify_packaged_database(Path::new(&args[1]))?;
        return Ok(json!({"verified":true,"files":checked.files,"bytes":checked.bytes}));
    }
    let target = args.get(1).ok_or("Resource target required")?;
    let plan = resource_plan(POSTGRES_RESOURCE_POLICY, target)?;
    match args.first().map(String::as_str) {
        Some("plan") if args.len() == 2 => Ok(json!({
            "platform": plan.platform, "target": plan.target, "postgresVersion": plan.version,
            "sourceUrl": plan.source_url, "sourceSha256": plan.source_sha256, "files": plan.paths,
        })),
        Some("verify") if args.len() == 4 => {
            let verified = essential_budget_desktop::database_resources::verify_bundle(
                Path::new(&args[2]),
                &plan,
                &args[3],
            )?;
            Ok(json!({"verified": true, "files": verified.files, "bytes": verified.bytes}))
        }
        _ => Err("Invalid resource operation"),
    }
}

fn main() {
    match run() {
        Ok(result) => {
            if std::io::stdout()
                .write_all(result.to_string().as_bytes())
                .is_err()
            {
                std::process::exit(1);
            }
        }
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(1);
        }
    }
}
