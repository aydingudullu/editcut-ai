#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

#[derive(Serialize, Deserialize)]
struct SystemInfo {
    os: String,
    arch: String,
    projects_dir: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OllamaHealthStatus {
    port11434_open: bool,
    ollama_running: bool,
    origins_wildcard_active: bool,
    cors_header: Option<String>,
    env_ollama_origins: Option<String>,
    http_status: Option<u16>,
    installed_models_count: usize,
    latency_ms: u64,
    checked_endpoint: String,
    source: String,
    status: String,
    message: String,
}

impl Default for OllamaHealthStatus {
    fn default() -> Self {
        Self {
            port11434_open: false,
            ollama_running: false,
            origins_wildcard_active: false,
            cors_header: None,
            env_ollama_origins: std::env::var("OLLAMA_ORIGINS").ok(),
            http_status: None,
            installed_models_count: 0,
            latency_ms: 0,
            checked_endpoint: "http://127.0.0.1:11434".to_string(),
            source: "tauri".to_string(),
            status: "offline".to_string(),
            message: "Ollama 11434 portu henüz doğrulanmadı.".to_string(),
        }
    }
}

struct OllamaMonitorState {
    latest: Mutex<OllamaHealthStatus>,
    endpoint: Mutex<String>,
}

impl Default for OllamaMonitorState {
    fn default() -> Self {
        Self {
            latest: Mutex::new(OllamaHealthStatus::default()),
            endpoint: Mutex::new("http://127.0.0.1:11434".to_string()),
        }
    }
}

struct RawHttpResponse {
    status_code: u16,
    allow_origin: Option<String>,
    body: String,
}

fn parse_local_ollama_target(raw_url: Option<&str>) -> (String, u16, String) {
    let default_host = "127.0.0.1".to_string();
    let default_port = 11434u16;
    let default_ep = "http://127.0.0.1:11434".to_string();

    let Some(raw) = raw_url.map(str::trim).filter(|s| !s.is_empty()) else {
        return (default_host, default_port, default_ep);
    };

    let stripped = raw
        .strip_prefix("http://")
        .or_else(|| raw.strip_prefix("https://"))
        .unwrap_or(raw);
    let authority = stripped.split('/').next().unwrap_or("");
    if authority.is_empty() {
        return (default_host, default_port, default_ep);
    }

    let (host_part, port_val) = if let Some(rest) = authority.strip_prefix('[') {
        if let Some((ipv6, after)) = rest.split_once(']') {
            let port = after
                .strip_prefix(':')
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(default_port);
            (ipv6.to_string(), port)
        } else {
            (default_host.clone(), default_port)
        }
    } else if let Some((h, p)) = authority.rsplit_once(':') {
        let port = p.parse::<u16>().unwrap_or(default_port);
        (h.to_string(), port)
    } else {
        (authority.to_string(), default_port)
    };

    let lower = host_part.to_lowercase();
    let is_loopback = lower == "127.0.0.1"
        || lower == "localhost"
        || lower == "::1"
        || lower == "0.0.0.0";
    if !is_loopback {
        // Security boundary: background TCP probe only targets local loopback Ollama daemon
        return (default_host, default_port, default_ep);
    }

    let normalized_host = if lower == "0.0.0.0" {
        "127.0.0.1".to_string()
    } else {
        lower
    };
    let endpoint = format!("http://{}:{}", normalized_host, port_val);
    (normalized_host, port_val, endpoint)
}

fn resolve_candidate_addrs(host: &str, port: u16) -> Vec<SocketAddr> {
    if host == "localhost" || host == "127.0.0.1" {
        return vec![
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
            SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), port),
        ];
    }
    if host == "::1" {
        return vec![
            SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), port),
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        ];
    }
    format!("{}:{}", host, port)
        .to_socket_addrs()
        .map(|iter| iter.collect())
        .unwrap_or_else(|_| vec![SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)])
}

fn raw_http_probe(
    addrs: &[SocketAddr],
    host_header: &str,
    method: &str,
    path: &str,
    extra_headers: &[(&str, &str)],
) -> Result<RawHttpResponse, String> {
    let mut connected_stream: Option<TcpStream> = None;
    let mut last_err = String::from("Connection refused");

    for addr in addrs {
        match TcpStream::connect_timeout(addr, Duration::from_millis(1100)) {
            Ok(stream) => {
                connected_stream = Some(stream);
                break;
            }
            Err(err) => {
                last_err = err.to_string();
            }
        }
    }

    let mut stream = connected_stream.ok_or(last_err)?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(1200)));

    let mut req = format!(
        "{} {} HTTP/1.1\r\nHost: {}\r\nUser-Agent: ClipCutAI-Tauri-Probe/1.0\r\nAccept: application/json\r\n",
        method, path, host_header
    );
    for (k, v) in extra_headers {
        req.push_str(&format!("{}: {}\r\n", k, v));
    }
    req.push_str("Connection: close\r\n\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Write failed: {}", e))?;
    let _ = stream.flush();

    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let max_bytes: usize = 256 * 1024;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                let take = n.min(max_bytes.saturating_sub(buf.len()));
                if take > 0 {
                    buf.extend_from_slice(&chunk[..take]);
                }
                if buf.len() >= max_bytes {
                    break;
                }
            }
            Err(err)
                if err.kind() == std::io::ErrorKind::WouldBlock
                    || err.kind() == std::io::ErrorKind::TimedOut =>
            {
                break;
            }
            Err(_) => break,
        }
    }

    if buf.is_empty() {
        return Err("Empty HTTP response from Ollama".to_string());
    }

    let raw_text = String::from_utf8_lossy(&buf);
    let (header_block, body_block) = raw_text
        .split_once("\r\n\r\n")
        .or_else(|| raw_text.split_once("\n\n"))
        .unwrap_or((raw_text.as_ref(), ""));

    let mut lines = header_block.lines();
    let status_line = lines.next().unwrap_or("");
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);

    let mut allow_origin: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("access-control-allow-origin") {
                allow_origin = Some(v.trim().to_string());
            }
        }
    }

    Ok(RawHttpResponse {
        status_code,
        allow_origin,
        body: body_block.to_string(),
    })
}

fn count_models_from_tags_body(body: &str) -> usize {
    let trimmed = body.trim();
    let json_slice = match (trimmed.find('{'), trimmed.rfind('}')) {
        (Some(start), Some(end)) if end > start => &trimmed[start..=end],
        _ => return 0,
    };
    serde_json::from_str::<serde_json::Value>(json_slice)
        .ok()
        .and_then(|v| v.get("models").and_then(|m| m.as_array()).map(|a| a.len()))
        .unwrap_or(0)
}

fn probe_ollama_endpoint(raw_base_url: Option<&str>) -> OllamaHealthStatus {
    let started = Instant::now();
    let (host, port, endpoint) = parse_local_ollama_target(raw_base_url);
    let host_header = format!("{}:{}", host, port);
    let addrs = resolve_candidate_addrs(&host, port);
    let env_origins = std::env::var("OLLAMA_ORIGINS").ok();

    // Probe 1: Verify Ollama daemon is listening on port 11434 and serving /api/tags
    let base_probe = match raw_http_probe(&addrs, &host_header, "GET", "/api/tags", &[]) {
        Ok(resp) => resp,
        Err(err) => {
            return OllamaHealthStatus {
                port11434_open: false,
                ollama_running: false,
                origins_wildcard_active: false,
                cors_header: None,
                env_ollama_origins: env_origins,
                http_status: None,
                installed_models_count: 0,
                latency_ms: started.elapsed().as_millis() as u64,
                checked_endpoint: endpoint,
                source: "tauri".to_string(),
                status: "offline".to_string(),
                message: format!("Port {} yanıt vermiyor ({})", port, err),
            };
        }
    };

    let ollama_running = base_probe.status_code == 200;
    let installed_models_count = if ollama_running {
        count_models_from_tags_body(&base_probe.body)
    } else {
        0
    };

    // Probe 2: Verify OLLAMA_ORIGINS="*" using a foreign Origin preflight + GET check
    let probe_origin = "https://probe.clipcut.local";
    let cors_headers_preflight = [
        ("Origin", probe_origin),
        ("Access-Control-Request-Method", "GET"),
    ];

    let cors_resp = raw_http_probe(
        &addrs,
        &host_header,
        "OPTIONS",
        "/api/tags",
        &cors_headers_preflight,
    )
    .ok()
    .filter(|r| r.status_code != 404 && r.status_code != 405 && r.allow_origin.is_some())
    .or_else(|| {
        raw_http_probe(
            &addrs,
            &host_header,
            "GET",
            "/api/tags",
            &[("Origin", probe_origin)],
        )
        .ok()
    });

    let (cors_header, origins_wildcard_active) = match cors_resp {
        Some(resp) => {
            let status_allowed = (200..300).contains(&resp.status_code);
            let header_val = resp.allow_origin.clone();
            let header_allows_wildcard = header_val
                .as_deref()
                .map(|v| {
                    let trimmed = v.trim();
                    trimmed == "*" || trimmed.eq_ignore_ascii_case(probe_origin)
                })
                .unwrap_or(false);
            (header_val, status_allowed && header_allows_wildcard)
        }
        None => (None, false),
    };

    let latency_ms = started.elapsed().as_millis() as u64;
    let (status, message) = if !ollama_running {
        (
            "offline".to_string(),
            format!(
                "Port {} açık ancak Ollama /api/tags HTTP {} döndürdü.",
                port, base_probe.status_code
            ),
        )
    } else if origins_wildcard_active {
        (
            "ready".to_string(),
            format!(
                "Ollama {} portunda aktif · OLLAMA_ORIGINS=\"*\" doğrulandı · {} model yüklü.",
                port, installed_models_count
            ),
        )
    } else {
        (
            "cors_missing".to_string(),
            format!(
                "Ollama {} portunda çalışıyor ancak OLLAMA_ORIGINS=\"*\" aktif değil (CORS engeli).",
                port
            ),
        )
    };

    OllamaHealthStatus {
        port11434_open: true,
        ollama_running,
        origins_wildcard_active,
        cors_header,
        env_ollama_origins: env_origins,
        http_status: Some(base_probe.status_code),
        installed_models_count,
        latency_ms,
        checked_endpoint: endpoint,
        source: "tauri".to_string(),
        status,
        message,
    }
}

fn projects_root() -> Result<PathBuf, String> {
    let base = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join(".clipcut-ai").join("projects");
    // Projects saved before the rename live in ~/.editroom-harfiyen/projects. Move that folder
    // to the new place once; if the move fails, keep reading the old folder.
    let legacy = base.join(".editroom-harfiyen").join("projects");
    if !dir.exists() && legacy.is_dir() {
        let moved = dir
            .parent()
            .map(|p| fs::create_dir_all(p).is_ok() && fs::rename(&legacy, &dir).is_ok())
            .unwrap_or(false);
        if !moved {
            return Ok(legacy);
        }
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
fn check_ollama_connection(
    app: tauri::AppHandle,
    state: tauri::State<'_, OllamaMonitorState>,
    base_url: Option<String>,
) -> OllamaHealthStatus {
    if let Some(ref raw) = base_url {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            if let Ok(mut ep) = state.endpoint.lock() {
                *ep = trimmed.to_string();
            }
        }
    }

    let result = probe_ollama_endpoint(base_url.as_deref());
    if let Ok(mut latest) = state.latest.lock() {
        *latest = result.clone();
    }
    let _ = app.emit("ollama-health-update", &result);
    result
}

#[tauri::command]
fn get_ollama_health_status(state: tauri::State<'_, OllamaMonitorState>) -> OllamaHealthStatus {
    state
        .latest
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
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
    let path = projects_root()?.join(format!("{}.clipcut.json", safe_id));
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn load_project_json(id: String) -> Result<String, String> {
    let safe_id: String = id
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let root = projects_root()?;
    let path = root.join(format!("{}.clipcut.json", safe_id));
    if path.exists() {
        return fs::read_to_string(&path).map_err(|e| e.to_string());
    }
    let legacy = root.join(format!("{}.editroom.json", safe_id));
    fs::read_to_string(&legacy).map_err(|e| e.to_string())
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

/// Handle to the Express sidecar so it can be stopped when the app exits.
#[derive(Default)]
struct ApiServer(Mutex<Option<std::process::Child>>);

/// Starts the bundled Express server (`sidecar/server.mjs`) with the bundled
/// Node runtime on a free localhost port and returns its base URL.
#[cfg(not(debug_assertions))]
fn start_api_server(app: &tauri::App) -> Result<String, Box<dyn std::error::Error>> {
    use std::net::TcpListener;
    use std::process::Stdio;

    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();

    // Tauri copies externalBin binaries next to the app executable, without
    // the target-triple suffix. It is not called plain `node` because the
    // Linux packages install it into /usr/bin.
    let exe_dir = std::env::current_exe()?
        .parent()
        .ok_or("executable has no parent directory")?
        .to_path_buf();
    let node = exe_dir.join(if cfg!(windows) { "clipcut-node.exe" } else { "clipcut-node" });
    let script = app.path().resource_dir()?.join("sidecar").join("server.mjs");

    // API keys come from a .env file in the app's config directory
    // (loaded by dotenv from the working directory) or from the environment.
    let work_dir = app.path().app_config_dir()?;
    fs::create_dir_all(&work_dir)?;

    let mut cmd = std::process::Command::new(&node);
    cmd.arg(&script)
        .current_dir(&work_dir)
        .env("PORT", port.to_string())
        .env("HOST", "127.0.0.1")
        .env("NODE_ENV", "production")
        // The server exits when this pipe closes, so it never outlives the
        // app, even if the app is killed or crashes.
        .env("EXIT_ON_STDIN_CLOSE", "1")
        .stdin(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start {}: {}", node.display(), e))?;

    // Wait until the server accepts connections.
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
            break;
        }
        if let Some(status) = child.try_wait()? {
            return Err(format!("API server exited early ({})", status).into());
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            return Err("API server did not start within 30 seconds".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }

    *app.state::<ApiServer>().0.lock().unwrap() = Some(child);
    Ok(format!("http://127.0.0.1:{}/", port))
}

fn main() {
    tauri::Builder::default()
        .manage(OllamaMonitorState::default())
        .manage(ApiServer::default())
        .setup(|app| {
            // The main window is created here (tauri.conf.json sets
            // "create": false). In development it loads devUrl, where
            // `npm run dev` already serves both the UI and /api. In release
            // builds it loads the Express sidecar, which serves the built UI
            // and /api from the same origin, so relative fetch('/api/...')
            // calls keep working.
            #[cfg_attr(debug_assertions, allow(unused_mut))]
            let mut window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("main window config missing")?;
            #[cfg(not(debug_assertions))]
            {
                let base = start_api_server(app)?;
                window_config.url = tauri::WebviewUrl::External(base.parse()?);
            }
            tauri::WebviewWindowBuilder::from_config(app.handle(), &window_config)?.build()?;

            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                let target_url = {
                    let state = handle.state::<OllamaMonitorState>();
                    state
                        .endpoint
                        .lock()
                        .map(|ep| ep.clone())
                        .unwrap_or_else(|_| "http://127.0.0.1:11434".to_string())
                };

                let status = probe_ollama_endpoint(Some(&target_url));
                {
                    let state = handle.state::<OllamaMonitorState>();
                    if let Ok(mut latest) = state.latest.lock() {
                        *latest = status.clone();
                    };
                }
                let _ = handle.emit("ollama-health-update", &status);
                std::thread::sleep(Duration::from_secs(5));
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_ollama_connection,
            get_ollama_health_status,
            save_project_json,
            load_project_json,
            get_system_info
        ])
        .build(tauri::generate_context!())
        .expect("error while building ClipCut AI Tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(mut child) = app.state::<ApiServer>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        });
}
