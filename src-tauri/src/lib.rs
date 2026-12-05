use std::path::PathBuf;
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

fn start_engine(app: &tauri::AppHandle) -> Option<Child> {
    let script = resolve_engine_script(app)?;
    let working_dir = script.parent()?.parent()?;

    let mut cmd = Command::new("python");
    cmd.arg(&script)
        .env("PORT", "8765")
        .current_dir(working_dir);

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn().ok()
}

fn stop_engine(state: &EngineProcess) {
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut child) = guard.take() {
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
            if let Some(child) = start_engine(handle) {
                let state = app.state::<EngineProcess>();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(child);
                }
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
