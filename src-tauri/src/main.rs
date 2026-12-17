#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod blueprints;

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![blueprints::blueprint_page])
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("failed to start Talos Foundry");
}
