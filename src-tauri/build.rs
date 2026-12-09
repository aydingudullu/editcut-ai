const COMMANDS: &[&str] = &[
    "check_ollama_connection",
    "get_ollama_health_status",
    "save_project_json",
    "load_project_json",
    "get_system_info",
    "run_ffmpeg_export",
];

fn main() {
    // Declaring the app's commands generates `allow-<command>` permissions, so
    // capabilities/default.json can grant them to the window. That is required
    // because in release builds the window loads the local Express sidecar
    // (http://127.0.0.1:<port>), which Tauri treats as a remote origin.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
