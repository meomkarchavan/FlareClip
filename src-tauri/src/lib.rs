use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{Manager, RunEvent};

struct EngineProcess(Mutex<Option<Child>>);

fn resolve_engine_script(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let bundled = resource_dir.join("engine").join("server.py");
        if bundled.exists() {
            return Some(bundled);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let local = cwd.join("engine").join("server.py");
        if local.exists() {
            return Some(local);
        }
        if let Some(parent) = cwd.parent() {
            let parent_local = parent.join("engine").join("server.py");
            if parent_local.exists() {
                return Some(parent_local);
            }
        }
    }

    None
}

fn resolve_python(working_dir: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    let candidates = [
        Some(working_dir.join("engine").join(".venv").join("Scripts").join("python.exe")),
        working_dir
            .parent()
            .map(|p| p.join("engine").join(".venv").join("Scripts").join("python.exe")),
    ];
    #[cfg(not(target_os = "windows"))]
    let candidates = [
        Some(working_dir.join("engine").join(".venv").join("bin").join("python")),
        working_dir
            .parent()
            .map(|p| p.join("engine").join(".venv").join("bin").join("python")),
    ];

    for candidate in candidates.into_iter().flatten() {
        if candidate.exists() {
            return candidate;
        }
    }
    PathBuf::from("python")
}

/// Locate a bundled sidecar in dev (`src-tauri/binaries/*-<triple>.exe`) or in a
/// packaged app (next to the executable / in the resource dir).
fn find_sidecar(app: &tauri::AppHandle, name: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();

    if let Ok(resource_dir) = app.path().resource_dir() {
        dirs.push(resource_dir.clone());
        dirs.push(resource_dir.join("binaries"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            dirs.push(parent.to_path_buf());
            dirs.push(parent.join("binaries"));
            if let Some(grandparent) = parent.parent() {
                dirs.push(grandparent.to_path_buf());
                dirs.push(grandparent.join("binaries"));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for dir in [Some(cwd.clone()), cwd.parent().map(Path::to_path_buf)] {
            if let Some(dir) = dir {
                dirs.push(dir.join("binaries"));
                dirs.push(dir.join("src-tauri").join("binaries"));
            }
        }
    }

    let plain = format!("{name}.exe");
    let prefixed = format!("{name}-");
    for dir in dirs {
        let direct = dir.join(plain.as_str());
        if direct.exists() {
            return Some(direct);
        }
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let file_name = entry.file_name().to_string_lossy().to_string();
                if file_name.starts_with(prefixed.as_str()) && file_name.ends_with(".exe") {
                    return Some(entry.path());
                }
            }
        }
    }
    None
}

/// Minimal HTTP probe against the engine's `/health` so a dev restart (or a
/// second app instance) never spawns a duplicate server on port 8765.
fn engine_already_running() -> bool {
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;

    let addr: SocketAddr = ([127, 0, 0, 1], 8765).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(700)));
    if stream
        .write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut buf = [0u8; 512];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let response = String::from_utf8_lossy(&buf[..n]);
            response.starts_with("HTTP/1.")
                && (response.contains(" 200") || response.contains("\"ok\":true"))
        }
        _ => false,
    }
}

fn start_engine(app: &tauri::AppHandle) -> Option<Child> {
    let script = resolve_engine_script(app)?;
    let working_dir = script.parent()?.parent()?;

    // Launch as a module so `engine` is importable: running `python engine/server.py`
    // puts `engine/` on sys.path instead of the project root and fails with
    // `ModuleNotFoundError: No module named 'engine'`.
    let python = resolve_python(working_dir);
    let mut cmd = Command::new(&python);
    cmd.arg("-m")
        .arg("engine.server")
        .env("PORT", "8765")
        .env("PYTHONUNBUFFERED", "1")
        .current_dir(working_dir);

    if let Some(ffmpeg) = find_sidecar(app, "ffmpeg") {
        cmd.env("FLARECLIP_FFMPEG_BIN", &ffmpeg);
        eprintln!("[flareclip] ffmpeg sidecar={}", ffmpeg.display());
    }
    if let Some(ytdlp) = find_sidecar(app, "yt-dlp") {
        cmd.env("FLARECLIP_YTDLP_BIN", &ytdlp);
        eprintln!("[flareclip] yt-dlp sidecar={}", ytdlp.display());
    }
    if let Some(ffprobe) = find_sidecar(app, "ffprobe") {
        cmd.env("FLARECLIP_FFPROBE_BIN", &ffprobe);
        eprintln!("[flareclip] ffprobe sidecar={}", ffprobe.display());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.spawn() {
        Ok(child) => {
            eprintln!(
                "[flareclip] engine started pid={} python={}",
                child.id(),
                python.display()
            );
            Some(child)
        }
        Err(err) => {
            eprintln!(
                "[flareclip] engine spawn failed (python={}): {err}",
                python.display()
            );
            None
        }
    }
}

fn stop_engine(state: &EngineProcess) {
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut child) = guard.take() {
            eprintln!("[flareclip] stopping engine pid={}", child.id());
            // On Windows a venv `python.exe` is a launcher that spawns the real
            // interpreter as a child; killing only the launcher would orphan the
            // server and leave port 8765 bound, so kill the whole tree.
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;
                let _ = Command::new("taskkill")
                    .args(["/PID", &child.id().to_string(), "/T", "/F"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(EngineProcess(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle();
            if engine_already_running() {
                eprintln!("[flareclip] reusing engine already listening on 127.0.0.1:8765");
                return Ok(());
            }
            if let Some(child) = start_engine(handle) {
                let state = app.state::<EngineProcess>();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(child);
                };
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building FlareClip Tauri application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            let state = app_handle.state::<EngineProcess>();
            stop_engine(&state);
        }
    });
}
