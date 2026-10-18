fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["data_execute", "hosted_data_execute"]),
    ))
    .expect("Desktop permissions could not be built");
}
