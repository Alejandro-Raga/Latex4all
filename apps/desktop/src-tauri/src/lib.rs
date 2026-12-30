#![recursion_limit = "512"]

#[cfg(desktop)]
mod agents;
#[cfg(desktop)]
mod anthropic_proxy;
mod bug_report;
#[cfg(desktop)]
mod claude;
#[cfg(desktop)]
mod claude_process;
mod collab;
mod dictionary;
mod grammar;
mod history;
mod language_packs;
#[cfg(desktop)]
mod languagetool;
#[cfg(desktop)]
mod latex;
mod p2p;
mod projects;
#[cfg(desktop)]
mod skills;
#[cfg(desktop)]
mod skills_manager;
#[cfg(desktop)]
mod slash_commands;
mod spellcheck;
mod sync_commands;
#[cfg(desktop)]
mod synctex;
#[cfg(desktop)]
mod updater;
#[cfg(desktop)]
mod uv;
mod vault_webdav;
mod wordnet;
mod zotero;
mod zotero_db;

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};
#[cfg(desktop)]
use tauri::{WebviewUrl, WebviewWindowBuilder};

/// Set once the window has saved everything (or had its time): quitting
/// then goes ahead instead of waiting again.
static QUIT_READY: AtomicBool = AtomicBool::new(false);

/// Called by the window once it has saved everything, on its way out.
#[tauri::command]
fn finish_quit(app: tauri::AppHandle) {
    QUIT_READY.store(true, Ordering::SeqCst);
    app.exit(0);
}
use tauri_plugin_fs::FsExt;

/// Entry point for the `--tectonic-compile` subprocess mode.
/// Runs tectonic compilation in an isolated process so that C-level global state
/// (font cache, etc.) is cleaned up on exit, preventing assertion failures on retry.
#[cfg(desktop)]
pub fn tectonic_compile_subprocess(work_dir: &Path, main_file: &str) -> Result<(), String> {
    latex::compile_with_tectonic(work_dir, main_file)
}

// --- External editor detection & opening ---

#[derive(serde::Serialize, Clone)]
struct EditorInfo {
    id: String,
    name: String,
}

struct EditorDef {
    id: &'static str,
    name: &'static str,
    cli: &'static str,
}

const KNOWN_EDITORS: &[EditorDef] = &[
    EditorDef {
        id: "cursor",
        name: "Cursor",
        cli: "cursor",
    },
    EditorDef {
        id: "vscode",
        name: "VS Code",
        cli: "code",
    },
    EditorDef {
        id: "zed",
        name: "Zed",
        cli: "zed",
    },
    EditorDef {
        id: "sublime",
        name: "Sublime Text",
        cli: "subl",
    },
];

#[cfg(target_os = "macos")]
const MACOS_APP_PATHS: &[(&str, &str)] = &[
    ("cursor", "/Applications/Cursor.app"),
    ("vscode", "/Applications/Visual Studio Code.app"),
    ("zed", "/Applications/Zed.app"),
    ("sublime", "/Applications/Sublime Text.app"),
];

#[tauri::command]
fn detect_editors() -> Vec<EditorInfo> {
    KNOWN_EDITORS
        .iter()
        .filter(|e| is_editor_installed(e))
        .map(|e| EditorInfo {
            id: e.id.to_string(),
            name: e.name.to_string(),
        })
        .collect()
}

fn is_editor_installed(editor: &EditorDef) -> bool {
    #[cfg(target_os = "macos")]
    {
        if let Some((_, app_path)) = MACOS_APP_PATHS.iter().find(|(id, _)| *id == editor.id) {
            return Path::new(app_path).exists();
        }
    }
    // Fallback / Windows / Linux: check if CLI is on PATH
    which::which(editor.cli).is_ok()
}

/// Shows a file or folder in the system's file manager: a file selected in
/// its folder, a folder opened.
#[tauri::command]
fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("{} isn't there any more.", path));
    }
    let is_dir = target.is_dir();
    #[cfg(target_os = "macos")]
    let result = {
        let mut cmd = std::process::Command::new("open");
        if !is_dir {
            cmd.arg("-R");
        }
        cmd.arg(target).spawn()
    };
    #[cfg(target_os = "windows")]
    let result = {
        let mut cmd = std::process::Command::new("explorer");
        if is_dir {
            cmd.arg(path.replace('/', "\\"));
        } else {
            // One argument, as Explorer wants it: /select,"C:\path".
            use std::os::windows::process::CommandExt;
            cmd.raw_arg(format!("/select,\"{}\"", path.replace('/', "\\")));
        }
        cmd.spawn()
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = {
        // The file selected, where the file manager speaks FileManager1;
        // else its folder opened.
        let uri = format!("file://{}", path);
        let shown = !is_dir
            && std::process::Command::new("dbus-send")
                .args([
                    "--session",
                    "--dest=org.freedesktop.FileManager1",
                    "--type=method_call",
                    "/org/freedesktop/FileManager1",
                    "org.freedesktop.FileManager1.ShowItems",
                    &format!("array:string:{}", uri),
                    "string:",
                ])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        if shown {
            Ok(())
        } else {
            let folder = if is_dir {
                target
            } else {
                target.parent().unwrap_or(target)
            };
            std::process::Command::new("xdg-open")
                .arg(folder)
                .spawn()
                .map(|_| ())
        }
    };
    result
        .map(|_| ())
        .map_err(|e| format!("Couldn't open the file manager: {}", e))
}

/// Opens a PDF in the system's PDF viewer. PDFs only: this is for a
/// project's compiled document, and must not run anything.
#[tauri::command]
fn open_pdf_externally(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    let is_pdf = target
        .extension()
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !is_pdf || !target.is_file() {
        return Err("There's no PDF there.".into());
    }
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(target).spawn();
    #[cfg(target_os = "windows")]
    let result = {
        // `start` is a cmd builtin; the empty "" is its window title.
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", "start", ""])
            .arg(target)
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .spawn()
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(target).spawn();
    result
        .map(|_| ())
        .map_err(|e| format!("Couldn't open the PDF: {}", e))
}

#[tauri::command]
fn open_in_editor(
    editor_id: String,
    project_path: String,
    file_path: Option<String>,
    line: Option<u32>,
) -> Result<(), String> {
    let editor = KNOWN_EDITORS
        .iter()
        .find(|e| e.id == editor_id)
        .ok_or_else(|| format!("Unknown editor: {}", editor_id))?;

    // On macOS, GUI apps don't inherit the shell's PATH, so CLI tools like
    // "code", "cursor", etc. won't be found. Use the login shell to resolve them.
    let cli_path = resolve_editor_cli(editor.cli)?;

    let mut cmd = std::process::Command::new(&cli_path);

    // Open the project folder
    cmd.arg(&project_path);

    // If a specific file is given, open it (with optional line number via -g)
    if let Some(ref fp) = file_path {
        let full_path = Path::new(&project_path).join(fp);
        if let Some(ln) = line {
            cmd.arg("-g");
            cmd.arg(format!("{}:{}", full_path.display(), ln));
        } else {
            cmd.arg(full_path);
        }
    }

    cmd.spawn()
        .map_err(|e| format!("Failed to open {}: {}", editor.name, e))?;
    Ok(())
}

/// Resolve an editor CLI command to its full path.
/// On macOS, GUI apps lack the user's shell PATH, so we ask the login shell.
fn resolve_editor_cli(cli: &str) -> Result<String, String> {
    // First try the inherited PATH (works when launched from terminal)
    if let Ok(path) = which::which(cli) {
        return Ok(path.to_string_lossy().into_owned());
    }

    // On macOS, ask the login shell for the full PATH
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("/bin/zsh")
            .args(["-l", "-c", &format!("which {}", cli)])
            .output()
            .map_err(|e| format!("Failed to resolve {}: {}", cli, e))?;
        if output.status.success() {
            let resolved = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !resolved.is_empty() && Path::new(&resolved).exists() {
                return Ok(resolved);
            }
        }
    }

    // Fallback: return bare name and hope for the best
    Ok(cli.to_string())
}

/// The Dock's icon while the app runs: a picture of one's own, or none for
/// the bundle's. The bundle's is layered (icons/Icon.icon), so macOS draws it
/// dark, tinted or clear with the system; a picture set here is drawn as it
/// is, which is why the default color leaves the bundle's in place.
#[cfg(target_os = "macos")]
fn set_macos_app_icon(png: Option<&[u8]>) {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    let Some(png) = png else {
        unsafe { app.setApplicationIconImage(None) };
        return;
    };
    unsafe {
        let data = NSData::with_bytes(png);
        if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
            app.setApplicationIconImage(Some(&image));
        }
    }
}

/// The app icon's colors (Settings → Appearance → App icon), as pictures:
/// the macOS grid for the Dock, edge to edge for windows elsewhere
/// (scripts/app-icons.ts draws them).
#[cfg(desktop)]
fn app_icon_png(color: &str, mac: bool) -> Option<&'static [u8]> {
    macro_rules! icon {
        ($c:literal) => {
            if mac {
                include_bytes!(concat!("../icons/app/", $c, ".png")).as_slice()
            } else {
                include_bytes!(concat!("../icons/app/", $c, "-full.png")).as_slice()
            }
        };
    }
    Some(match color {
        "burgundy" => icon!("burgundy"),
        "oxford" => icon!("oxford"),
        "green" => icon!("green"),
        "orange" => icon!("orange"),
        "ivory" => icon!("ivory"),
        _ => return None,
    })
}

/// Shows the app icon in a color of one's own while the app runs. The
/// default, burgundy, is the bundle's icon: on macOS it stays the bundle's,
/// so it follows the Dark, Tinted and Clear icon styles.
#[cfg(desktop)]
#[tauri::command]
fn set_app_icon(app: tauri::AppHandle, color: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let png = app_icon_png(&color, true).ok_or("unknown icon color")?;
        // A build run from source has no bundle icon: it always shows one.
        let picture = (color != "burgundy" || cfg!(debug_assertions)).then_some(png);
        app.run_on_main_thread(move || set_macos_app_icon(picture))
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let png = app_icon_png(&color, false).ok_or("unknown icon color")?;
        let image = tauri::image::Image::from_bytes(png).map_err(|e| e.to_string())?;
        for window in app.webview_windows().values() {
            let _ = window.set_icon(image.clone());
        }
    }
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn create_new_window(app: tauri::AppHandle) -> Result<(), String> {
    let label = format!(
        "window-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis()
    );

    #[allow(unused_mut)]
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .title("Latex4All")
        .inner_size(1400.0, 900.0)
        .min_inner_size(800.0, 600.0)
        .zoom_hotkeys_enabled(true)
        .visible(false);

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .traffic_light_position(tauri::LogicalPosition::new(13.0, 11.0));
    }

    builder
        .build()
        .map_err(|e| format!("Failed to create window: {}", e))?;

    Ok(())
}

#[cfg(target_os = "windows")]
fn apply_windows_titlebar_theme(window: &tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    use std::ffi::c_void;

    #[link(name = "dwmapi")]
    extern "system" {
        #[link_name = "DwmSetWindowAttribute"]
        fn dwm_set_window_attribute(
            hwnd: isize,
            dwattribute: u32,
            pvattribute: *const c_void,
            cbattribute: u32,
        ) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        #[link_name = "SetWindowPos"]
        fn set_window_pos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> i32;
    }

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    let hwnd = window
        .hwnd()
        .map_err(|e| format!("Failed to resolve native window handle: {}", e))?;
    let hwnd = hwnd.0 as isize;
    let dark_value: i32 = if dark { 1 } else { 0 };
    let attr_size = std::mem::size_of_val(&dark_value) as u32;

    let mut result = unsafe {
        dwm_set_window_attribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_value as *const _ as *const _,
            attr_size,
        )
    };
    if result < 0 {
        // Older Windows 10 builds used attribute 19 before Microsoft documented 20.
        result = unsafe {
            dwm_set_window_attribute(hwnd, 19, &dark_value as *const _ as *const _, attr_size)
        };
    }

    // Windows 11 honors explicit caption/text colors more reliably than the
    // immersive flag alone, especially after runtime theme switches.
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_TEXT_COLOR: u32 = 36;
    let caption_color: u32 = if dark { 0x0010_1010 } else { 0x00F9_F9F9 };
    let text_color: u32 = if dark { 0x00FF_FFFF } else { 0x0000_0000 };
    unsafe {
        let _ = dwm_set_window_attribute(
            hwnd,
            DWMWA_CAPTION_COLOR,
            &caption_color as *const _ as *const _,
            std::mem::size_of_val(&caption_color) as u32,
        );
        let _ = dwm_set_window_attribute(
            hwnd,
            DWMWA_TEXT_COLOR,
            &text_color as *const _ as *const _,
            std::mem::size_of_val(&text_color) as u32,
        );
        let _ = set_window_pos(
            hwnd,
            0,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }

    if result < 0 {
        return Err(format!(
            "Failed to update Windows title bar theme: HRESULT 0x{:08X}",
            result as u32
        ));
    }

    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn open_devtools(window: tauri::WebviewWindow) {
    window.open_devtools();
}

#[cfg(desktop)]
#[tauri::command]
fn set_native_window_theme(window: tauri::WebviewWindow, theme: String) -> Result<(), String> {
    let theme = theme.trim().to_ascii_lowercase();
    let dark = theme == "dark";
    let tauri_theme = if dark {
        tauri::Theme::Dark
    } else {
        tauri::Theme::Light
    };

    window
        .set_theme(Some(tauri_theme))
        .map_err(|e| format!("Failed to set window theme: {}", e))?;

    #[cfg(target_os = "windows")]
    apply_windows_titlebar_theme(&window, dark)?;

    Ok(())
}

/// Moves a project folder somewhere else, to another drive if need be.
#[tauri::command]
async fn move_project(old_path: String, new_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        projects::move_project_folder(Path::new(&old_path), Path::new(&new_path))
    })
    .await
    .map_err(|e| format!("Move task panicked: {}", e))?
}

/// Copies a project folder to a new one, as a project of its own.
#[tauri::command]
async fn duplicate_project(src_path: String, dst_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        projects::duplicate_project_folder(Path::new(&src_path), Path::new(&dst_path))
    })
    .await
    .map_err(|e| format!("Copy task panicked: {}", e))?
}

/// Moves a file or folder to the Trash, so it can be got back: what a sync
/// removes (deleted on another computer), and what's deleted in the app.
/// Never the disk's root or the home folder.
#[tauri::command]
async fn trash_file(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let p = Path::new(&path);
        if !p.is_absolute() || !p.exists() {
            return Err("That file no longer exists.".to_string());
        }
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(std::path::PathBuf::from);
        if p.parent().is_none() || home.as_deref() == Some(p) {
            return Err("That folder can't be deleted from here.".to_string());
        }
        projects::to_trash(p)
    })
    .await
    .map_err(|e| format!("Delete task panicked: {}", e))?
}

/// Moves a project folder to the Trash.
#[tauri::command]
async fn trash_project(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || projects::trash_project_folder(Path::new(&path)))
        .await
        .map_err(|e| format!("Delete task panicked: {}", e))?
}

#[tauri::command]
fn allow_project_directory(app: tauri::AppHandle, root_path: String) -> Result<(), String> {
    let fs_scope = app.fs_scope();
    fs_scope
        .allow_directory(&root_path, true)
        .map_err(|e| format!("Failed to allow project directory: {}", e))?;

    let asset_scope = app.state::<tauri::scope::Scopes>();
    asset_scope
        .allow_directory(&root_path, true)
        .map_err(|e| format!("Failed to allow project assets: {}", e))?;

    Ok(())
}

#[derive(serde::Serialize)]
struct ProjectCandidate {
    path: String,
    name: String,
    last_modified: u64,
    has_main_tex: bool,
}

fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| modified.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn has_tex_file(dir: &Path) -> bool {
    if dir.join("main.tex").is_file() || dir.join("document.tex").is_file() {
        return true;
    }

    std::fs::read_dir(dir)
        .ok()
        .into_iter()
        .flat_map(|entries| entries.flatten())
        .any(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return false;
            }
            matches!(
                path.extension()
                    .and_then(|ext| ext.to_str())
                    .map(|ext| ext.to_ascii_lowercase())
                    .as_deref(),
                Some("tex" | "ltx")
            )
        })
}

fn project_modified_ms(dir: &Path) -> u64 {
    let mut latest = modified_ms(dir);
    for relative in [
        "main.tex",
        "document.tex",
        ".latex4all/history.git/.git/refs/heads/master",
    ] {
        latest = latest.max(modified_ms(&dir.join(relative)));
    }
    // Its history, now kept with the app: its last snapshot.
    let history = history::history_path(&dir.to_string_lossy());
    for branch in ["master", "main"] {
        latest = latest.max(modified_ms(
            &history.join("refs").join("heads").join(branch),
        ));
    }
    #[cfg(desktop)]
    {
        let build = latex::persistent_build_dir(&dir.to_string_lossy());
        latest = latest.max(modified_ms(&build.join("main.pdf")));
    }

    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                latest = latest.max(modified_ms(&path));
            }
        }
    }

    latest
}

#[tauri::command]
fn list_default_projects() -> Result<Vec<ProjectCandidate>, String> {
    let Some(home) = dirs::home_dir() else {
        return Ok(Vec::new());
    };

    let base = home.join("Documents").join("Latex4All");
    if !base.is_dir() {
        return Ok(Vec::new());
    }

    let mut projects = Vec::new();
    let entries = std::fs::read_dir(&base)
        .map_err(|e| format!("Failed to read default project directory: {}", e))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || !has_tex_file(&path) {
            continue;
        }

        projects.push(ProjectCandidate {
            path: path.to_string_lossy().to_string(),
            name,
            last_modified: project_modified_ms(&path),
            has_main_tex: path.join("main.tex").is_file() || path.join("document.tex").is_file(),
        });
    }

    projects.sort_by(|a, b| b.last_modified.cmp(&a.last_modified));
    Ok(projects)
}

// --- Debug logging from JS (survives white-screen crashes) ---

#[tauri::command]
fn js_log(msg: String) {
    eprintln!("[js] {}", msg);
    // The iPad keeps no console: the lines go to a file in the app's data
    // (Latex4All/logs/app.log, cut back past 1 MB) to be read from a Mac.
    #[cfg(mobile)]
    {
        use std::io::Write;
        if let Some(dir) = dirs::data_local_dir().map(|d| d.join("Latex4All").join("logs")) {
            let _ = std::fs::create_dir_all(&dir);
            let path = dir.join("app.log");
            if std::fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false) {
                let _ = std::fs::rename(&path, dir.join("app.old.log"));
            }
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                let now = chrono::Local::now().format("%H:%M:%S%.3f");
                let _ = writeln!(f, "{now} {msg}");
            }
        }
    }
}

// --- Debug window ---

#[cfg(desktop)]
#[tauri::command]
fn open_debug_window(app: tauri::AppHandle) -> Result<(), String> {
    // If a debug window already exists, just focus it
    if let Some(win) = app.get_webview_window("debug") {
        win.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }

    let url = WebviewUrl::App("index.html?debug=1".into());
    WebviewWindowBuilder::new(&app, "debug", url)
        .title("Latex4All — Debug")
        .inner_size(560.0, 700.0)
        .min_inner_size(400.0, 400.0)
        .zoom_hotkeys_enabled(true)
        .visible(true)
        .build()
        .map_err(|e| format!("Failed to create debug window: {}", e))?;

    Ok(())
}

// --- System info for debug panel & bug reports ---

#[derive(serde::Serialize)]
struct SystemInfo {
    os: String,
    os_version: String,
    arch: String,
    app_version: String,
}

#[tauri::command]
fn get_system_info(app: tauri::AppHandle) -> SystemInfo {
    // Get OS version from uname on unix, or fallback to "unknown"
    let os_version = {
        #[cfg(unix)]
        {
            std::process::Command::new("uname")
                .arg("-r")
                .output()
                .ok()
                .and_then(|o| String::from_utf8(o.stdout).ok())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| "unknown".to_string())
        }
        #[cfg(not(unix))]
        {
            "unknown".to_string()
        }
    };

    SystemInfo {
        os: std::env::consts::OS.to_string(),
        os_version,
        arch: std::env::consts::ARCH.to_string(),
        app_version: app.package_info().version.to_string(),
    }
}

// --- Clipboard file paths (for Cmd+V paste in file tree) ---

#[tauri::command]
async fn read_clipboard_file_paths() -> Result<Vec<String>, String> {
    #[cfg(target_os = "macos")]
    {
        tokio::task::spawn_blocking(|| {
            let script = concat!(
                "set thePaths to \"\"\n",
                "try\n",
                "\tset theFiles to the clipboard as \u{00ab}class furl\u{00bb}\n",
                "\tset thePaths to POSIX path of theFiles\n",
                "on error\n",
                "\ttry\n",
                "\t\trepeat with f in (the clipboard as list)\n",
                "\t\t\ttry\n",
                "\t\t\t\tset thePaths to thePaths & POSIX path of (f as \u{00ab}class furl\u{00bb}) & linefeed\n",
                "\t\t\tend try\n",
                "\t\tend repeat\n",
                "\tend try\n",
                "end try\n",
                "return thePaths",
            );

            let output = std::process::Command::new("osascript")
                .arg("-e")
                .arg(script)
                .output()
                .map_err(|e| e.to_string())?;

            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if stdout.is_empty() {
                Ok(vec![])
            } else {
                Ok(stdout.lines().filter(|l| !l.is_empty()).map(|s| s.to_string()).collect())
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(vec![])
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Load .env file (walks up from cwd to find it)
    let _ = dotenvy::dotenv();
    // One TLS crypto provider for the whole app, before any connection is
    // made (iroh's HTTP client panics without one; already set is fine).
    let _ = rustls::crypto::ring::default_provider().install_default();

    #[allow(clippy::expect_used)]
    let builder = tauri::Builder::default();
    // The desktop's own parts: updates, LaTeX, Claude, LanguageTool. The
    // iPad build has none of them (it reads, plans and takes notes).
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(claude::ClaudeProcessState::default())
        .manage(latex::LatexCompilerState::default())
        .manage(languagetool::LanguageToolProcess::default());
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        // latex4all:// links, e.g. from a project note in Obsidian.
        .plugin(tauri_plugin_deep_link::init())
        .manage(zotero::ZoteroOAuthState::default())
        .manage(collab::CollabState::default())
        .setup(|_app| {
            // "This computer as a server": every shared project kept in sync,
            // and the app kept running in the menu bar or tray.
            p2p::serve_all();
            // The relay's address, in case it has moved.
            tauri::async_runtime::spawn(collab::follow_relay());
            #[cfg(desktop)]
            desktop_setup(_app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            finish_quit,
            #[cfg(desktop)]
            create_new_window,
            #[cfg(desktop)]
            set_native_window_theme,
            #[cfg(desktop)]
            set_app_icon,
            #[cfg(desktop)]
            open_devtools,
            allow_project_directory,
            move_project,
            projects::scan_project_folder,
            duplicate_project,
            trash_project,
            trash_file,
            list_default_projects,
            detect_editors,
            open_in_editor,
            #[cfg(desktop)]
            latex::project_build_dir,
            reveal_in_file_manager,
            open_pdf_externally,
            js_log,
            read_clipboard_file_paths,
            dictionary::lookup_dictionary_definition,
            dictionary::dictionary_status,
            dictionary::install_dictionary,
            spellcheck::check_spelling,
            spellcheck::get_spelling_suggestions,
            language_packs::list_language_packs,
            language_packs::install_language_pack,
            language_packs::remove_language_pack,
            grammar::check_grammar,
            grammar::check_grammar_server_available,
            #[cfg(desktop)]
            languagetool::language_tool_status,
            #[cfg(desktop)]
            languagetool::install_language_tool,
            #[cfg(desktop)]
            languagetool::start_language_tool,
            #[cfg(desktop)]
            languagetool::stop_language_tool,
            #[cfg(desktop)]
            updater::updater_check,
            #[cfg(desktop)]
            updater::updater_install,
            #[cfg(desktop)]
            updater::updater_releases,
            #[cfg(desktop)]
            latex::compile_latex,
            #[cfg(desktop)]
            latex::synctex_edit,
            #[cfg(desktop)]
            latex::synctex_view,
            #[cfg(desktop)]
            latex::detect_texlive,
            #[cfg(desktop)]
            skills_manager::skills_library,
            #[cfg(desktop)]
            skills_manager::skills_set,
            #[cfg(desktop)]
            skills_manager::skills_set_group,
            #[cfg(desktop)]
            agents::agent_status,
            #[cfg(desktop)]
            agents::codex_rate_limits,
            #[cfg(desktop)]
            claude::claude_usage,
            bug_report::send_bug_report,
            #[cfg(desktop)]
            claude::rename_claude_session,
            #[cfg(desktop)]
            agents::copilot_quota,
            #[cfg(desktop)]
            agents::copilot_run_usage,
            #[cfg(desktop)]
            agents::agent_models,
            #[cfg(desktop)]
            agents::agent_install,
            #[cfg(desktop)]
            agents::agent_login,
            #[cfg(desktop)]
            agents::agent_logout,
            #[cfg(desktop)]
            agents::execute_agent,
            #[cfg(desktop)]
            claude::check_claude_status,
            #[cfg(desktop)]
            claude::install_claude_cli,
            #[cfg(desktop)]
            claude::login_claude,
            #[cfg(desktop)]
            claude::submit_login_code,
            #[cfg(desktop)]
            claude::cancel_login_claude,
            #[cfg(desktop)]
            claude::save_anthropic_api_key,
            #[cfg(desktop)]
            claude::verify_openai_compatible_api_key,
            #[cfg(desktop)]
            claude::list_openai_compatible_models,
            #[cfg(desktop)]
            claude::list_openai_compatible_credential_models,
            #[cfg(desktop)]
            claude::clear_anthropic_api_key,
            #[cfg(desktop)]
            claude::list_openai_compatible_credentials,
            #[cfg(desktop)]
            claude::delete_openai_compatible_credential,
            #[cfg(desktop)]
            claude::set_active_openai_compatible_credential,
            #[cfg(desktop)]
            claude::execute_claude_code,
            #[cfg(desktop)]
            claude::continue_claude_code,
            #[cfg(desktop)]
            claude::resume_claude_code,
            #[cfg(desktop)]
            claude::cancel_claude_execution,
            #[cfg(desktop)]
            claude::interrupt_claude_execution,
            #[cfg(desktop)]
            claude::run_shell_command,
            #[cfg(desktop)]
            claude::migrate_project_sessions,
            #[cfg(desktop)]
            claude::get_claude_fast_mode,
            #[cfg(desktop)]
            claude::set_claude_fast_mode,
            #[cfg(desktop)]
            claude::list_claude_sessions,
            #[cfg(desktop)]
            claude::generate_claude_session_title,
            #[cfg(desktop)]
            claude::load_session_history,
            #[cfg(desktop)]
            claude::delete_claude_session,
            zotero::zotero_start_oauth,
            zotero::zotero_complete_oauth,
            zotero::zotero_cancel_oauth,
            zotero::zotero_download_attachment,
            zotero::fetch_pdf,
            zotero::zotero_local_request,
            zotero_db::zotero_db_read,
            vault_webdav::vault_webdav_connect,
            vault_webdav::vault_webdav_status,
            vault_webdav::vault_webdav_disconnect,
            vault_webdav::vault_webdav_request,
            collab::collab_create,
            collab::collab_parse_link,
            collab::collab_invite_code,
            collab::collab_resolve_code,
            collab::collab_read_link,
            collab::collab_write_link,
            collab::collab_remove_link,
            collab::collab_load_doc,
            collab::collab_saved_at,
            collab::collab_save_doc,
            collab::collab_connect,
            collab::collab_health,
            collab::collab_disconnect,
            collab::collab_publish,
            collab::collab_p2p_peers,
            sync_commands::sync_settings,
            sync_commands::set_sync_settings,
            sync_commands::sync_cloud_folders,
            collab::collab_awareness,
            collab::collab_send_chat,
            collab::collab_load_chat,
            collab::collab_compact,
            collab::collab_upload_blob,
            collab::collab_download_blob,
            collab::collab_create_folder,
            collab::collab_default_name,
            history::commands::history_init,
            history::commands::history_location,
            history::commands::history_relocate,
            history::commands::history_snapshot,
            history::commands::history_list,
            history::commands::history_diff,
            history::commands::history_file_at,
            history::commands::history_restore,
            history::commands::history_add_label,
            history::commands::history_remove_label,
            #[cfg(desktop)]
            slash_commands::slash_commands_list,
            #[cfg(desktop)]
            slash_commands::slash_command_get,
            #[cfg(desktop)]
            slash_commands::slash_command_save,
            #[cfg(desktop)]
            slash_commands::slash_command_delete,
            #[cfg(desktop)]
            skills::install_scientific_skills,
            #[cfg(desktop)]
            skills::install_scientific_skills_global,
            #[cfg(desktop)]
            skills::import_skill_from_folder,
            #[cfg(desktop)]
            skills::check_skills_installed,
            #[cfg(desktop)]
            skills::list_installed_skills,
            #[cfg(desktop)]
            skills::delete_installed_skill,
            #[cfg(desktop)]
            skills::uninstall_scientific_skills,
            #[cfg(desktop)]
            skills::get_skill_categories,
            #[cfg(desktop)]
            skills::get_skill_content,
            #[cfg(desktop)]
            uv::check_uv_status,
            #[cfg(desktop)]
            uv::install_uv,
            #[cfg(desktop)]
            uv::setup_project_venv,
            #[cfg(desktop)]
            uv::uv_add_packages,
            #[cfg(desktop)]
            uv::uv_run_command,
            get_system_info,
            #[cfg(desktop)]
            open_debug_window,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        match event {
            // A build run from source has no bundle icon: show the default
            // one in the Dock. Released builds keep the bundle's, which macOS
            // draws in the Dark, Tinted and Clear styles (a picture set here
            // would hide those). After startup, not in setup(): that crashed
            // on first launch from signed builds (App Translocation, #38).
            #[cfg(all(target_os = "macos", debug_assertions))]
            tauri::RunEvent::Ready => {
                set_macos_app_icon(app_icon_png("burgundy", true));
            }
            // Workaround: WKWebView sometimes fails to repaint after the app
            // returns from background, leaving a black screen.  We apply two
            // complementary fixes on focus-restore:
            //   1. Nudge the window size by 1 px and back (forces native
            //      compositing layer to re-composite).
            //   2. Trigger a DOM reflow via JS (forces WKWebView render tree
            //      rebuild without losing app state).
            // Either one alone may not cover all cases.
            // See https://github.com/tauri-apps/tauri/issues/5226
            //     https://github.com/tauri-apps/tauri/issues/14843
            tauri::RunEvent::WindowEvent {
                ref label,
                event: tauri::WindowEvent::Focused(true),
                ..
            } => {
                if let Some(window) = app_handle.get_webview_window(label) {
                    // macOS: nudge window size to fix black screen after wake/focus
                    // See https://github.com/tauri-apps/tauri/issues/5226
                    #[cfg(target_os = "macos")]
                    {
                        if let Ok(size) = window.inner_size() {
                            let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize {
                                width: size.width + 1,
                                height: size.height,
                            }));
                            let _ = window.set_size(tauri::Size::Physical(size));
                        }
                        let _ = window.eval(
                            "document.body.style.display='none';\
                             document.body.offsetHeight;\
                             document.body.style.display='';",
                        );
                    }
                    let _ = window.emit("window-focus-restored", ());
                }
            }
            // As a server, closing the last window hides it: the app keeps
            // syncing; the Dock icon or the tray brings it back.
            #[cfg(desktop)]
            tauri::RunEvent::WindowEvent {
                ref label,
                event: tauri::WindowEvent::CloseRequested { ref api, .. },
                ..
            } => {
                if p2p::keeps_running() {
                    let visible = app_handle
                        .webview_windows()
                        .values()
                        .filter(|w| w.is_visible().unwrap_or(false))
                        .count();
                    if visible <= 1 {
                        api.prevent_close();
                        if let Some(window) = app_handle.get_webview_window(label) {
                            let _ = window.hide();
                        }
                    }
                }
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } => {
                if !has_visible_windows {
                    show_windows(app_handle);
                }
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } => {
                // Kill Claude process associated with this window
                #[cfg(desktop)]
                {
                    let claude_state = app_handle.state::<claude::ClaudeProcessState>();
                    let label_clone = label.clone();
                    let state_clone = claude_state.inner().clone();
                    tauri::async_runtime::spawn(async move {
                        claude::kill_process_for_window(&state_clone, &label_clone).await;
                    });
                }
                #[cfg(mobile)]
                let _ = label;

                // Quit the app when the last window is closed
                if app_handle.webview_windows().is_empty() {
                    app_handle.exit(0);
                }
            }
            tauri::RunEvent::ExitRequested { api, .. } => {
                // Quitting (⌘Q): first the window saves what isn't saved yet
                // (edits within the last seconds, highlights, the place you
                // were), then calls finish_quit. Five seconds at most.
                if !QUIT_READY.load(Ordering::SeqCst) && !app_handle.webview_windows().is_empty() {
                    api.prevent_exit();
                    let _ = app_handle.emit("app-will-quit", ());
                    let handle = app_handle.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(5));
                        QUIT_READY.store(true, Ordering::SeqCst);
                        handle.exit(0);
                    });
                    return;
                }
                // Clean up LaTeX build temp directories
                #[cfg(desktop)]
                {
                    let latex_state = app_handle.state::<latex::LatexCompilerState>();
                    let state_clone = latex_state.inner().clone();
                    tauri::async_runtime::spawn(async move {
                        latex::cleanup_all_builds(&state_clone).await;
                    });

                    // Stop the grammar server, if this app is the one that started
                    // it — otherwise it would outlive the window that needs it.
                    let language_tool = app_handle.state::<languagetool::LanguageToolProcess>();
                    tauri::async_runtime::block_on(languagetool::shutdown(language_tool.inner()));
                }
            }
            _ => {}
        }
    });
}

#[cfg(desktop)]
/// Shows the app's windows again (after closing them as a server).
fn show_windows(app: &tauri::AppHandle) {
    for window in app.webview_windows().values() {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(desktop)]
/// The menu bar (or tray) icon while this computer is a sync server.
fn server_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;
    let open = MenuItem::with_id(app, "open", "Open Latex4All", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("sync-server")
        .tooltip("Latex4All: keeping shared projects in sync")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_windows(app),
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// The desktop's start: the tray when serving, old build folders cleared,
/// and the window shown even if the page never asks.
#[cfg(desktop)]
fn desktop_setup(app: &mut tauri::App) {
    if p2p::keeps_running() {
        if let Err(e) = server_tray(app.handle()) {
            eprintln!("[sync] tray: {e}");
        }
    }
    // Build folders no project needs any more (see cleanup_builds).
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(60));
        let removed = latex::cleanup_builds();
        if !removed.is_empty() {
            eprintln!("[latex] removed {} unused build folders", removed.len());
        }
    });
    // Safety net: force-show the main window after a timeout if the
    // frontend JS never calls `getCurrentWindow().show()`.
    // This prevents the window from staying permanently hidden when
    // WKWebView fails to execute JS (e.g. WebKit top-level-await bug
    // on macOS 12). See https://bugs.webkit.org/show_bug.cgi?id=242740
    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(8)).await;
        if let Some(window) = handle.get_webview_window("main") {
            if !window.is_visible().unwrap_or(true) {
                eprintln!("[safety] Main window still hidden after 8s, force-showing");
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });
}
