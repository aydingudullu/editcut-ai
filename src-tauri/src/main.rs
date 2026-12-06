#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

#[derive(Serialize, Deserialize)]
struct SystemInfo {
    os: String,
    arch: String,
    projects_dir: String,
}

fn projects_root() -> Result<PathBuf, String> {
    let base = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join(".editroom-harfiyen").join("projects");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
fn save_project_json(id: String, json: String) -> Result<String, String> {
    let safe_id: String = id
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    if safe_id.is_empty() {
        return Err("Invalid project id".to_string());
    }
    let path = projects_root()?.join(format!("{}.editroom.json", safe_id));
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn load_project_json(id: String) -> Result<String, String> {
    let safe_id: String = id
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let path = projects_root()?.join(format!("{}.editroom.json", safe_id));
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_system_info() -> Result<SystemInfo, String> {
    let dir = projects_root()?;
    Ok(SystemInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        projects_dir: dir.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn run_ffmpeg_export(args: Vec<String>) -> Result<String, String> {
    let output = Command::new("ffmpeg")
        .args(&args)
        .output()
        .map_err(|e| format!("FFmpeg execution failed: {}", e))?;

    if output.status.success() {
        Ok("Export completed successfully".to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            save_project_json,
            load_project_json,
            get_system_info,
            run_ffmpeg_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running Editroom PC Tauri application");
}
