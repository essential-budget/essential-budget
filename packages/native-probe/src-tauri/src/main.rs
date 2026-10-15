#[cfg(feature = "native-test")]
mod probe;

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(feature = "native-test")]
    let builder = builder
        .plugin(tauri_plugin_wdio_webdriver::init())
        .setup(probe::setup)
        .invoke_handler(tauri::generate_handler![
            probe::write_probe,
            probe::read_probe,
            probe::pick_probe,
            probe::quit_probe
        ]);
    let app = builder
        .build(tauri::generate_context!())
        .expect("native probe build failed");
    app.run(|_app, _event| {
        #[cfg(feature = "native-test")]
        match _event {
            tauri::RunEvent::ExitRequested { .. } => eprintln!("Native exit event requested"),
            tauri::RunEvent::Exit => {
                eprintln!("Native exit event received");
                probe::shutdown(_app);
            }
            _ => {}
        }
    });
}
