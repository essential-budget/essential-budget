#[cfg(feature = "bundled-database")]
#[path = "src/database_resources.rs"]
mod database_resources;

fn main() {
    #[cfg(feature = "local-baseline")]
    {
        // Reuse the checked migration owner rather than maintaining native SQL
        // generation. The default standalone native build does not require Bun.
        for input in [
            "../../../scripts/build-local-baseline.ts",
            "../../../scripts/database-inputs.ts",
            "../../../scripts/policy/migrations.ts",
            "../../../supabase/migrations.json",
            "../../../supabase/migrations",
            "../../../package.json",
            "../../../bun.lock",
        ] {
            println!("cargo:rerun-if-changed={input}");
        }
        println!("cargo:rerun-if-env-changed=PATH");
        let generated = std::process::Command::new("bun")
            .args(["run", "--silent", "scripts/build-local-baseline.ts"])
            .current_dir("../../..")
            .output()
            .expect("Local baseline build requires the pinned Bun installation");
        assert!(
            generated.status.success(),
            "Checked local baseline generation failed"
        );
        let output = std::path::PathBuf::from(
            std::env::var_os("OUT_DIR").expect("Local baseline output directory is required"),
        );
        std::fs::write(output.join("local-baseline.sql"), generated.stdout)
            .expect("Local baseline build output could not be written");
    }
    println!("cargo:rerun-if-env-changed=EB_DATABASE_MANIFEST_SHA256");
    #[cfg(feature = "bundled-database")]
    {
        println!("cargo:rerun-if-changed=resources/postgres");
        let target = std::env::var("TARGET").expect("Database target is required");
        let digest = std::env::var("EB_DATABASE_MANIFEST_SHA256")
            .expect("Prepared database manifest digest is required");
        let plan = essential_budget_native::resource_plan(
            essential_budget_native::POSTGRES_RESOURCE_POLICY,
            &target,
        )
        .expect("Database target policy is invalid");
        let checked = database_resources::verify_bundle(
            std::path::Path::new("resources/postgres"),
            &plan,
            &digest,
        )
        .expect("Prepared database resources are invalid");
        assert!(checked.files > 0 && checked.bytes > 0);
        println!("cargo:rustc-env=EB_DATABASE_TARGET={target}");
        println!("cargo:rustc-env=EB_DATABASE_MANIFEST_SHA256={digest}");
    }
    #[cfg(feature = "desktop-shell")]
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "data_execute",
            "hosted_data_execute",
            "local_startup_progress",
        ]),
    ))
    .expect("Desktop permissions could not be built");
}
