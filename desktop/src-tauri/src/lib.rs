use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
#[cfg(desktop)]
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
#[cfg(desktop)]
use tauri::Wry;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};

mod bookmarks;
#[cfg(target_os = "macos")]
mod pdf_mac;
#[cfg(windows)]
mod pdf_win;

// The Mac App Store build must never carry the self-updater: build it with --no-default-features --features app-store.
#[cfg(all(feature = "app-store", feature = "updater"))]
compile_error!("the app-store build is made without the updater: use --no-default-features --features app-store");

/// True in the Mac App Store build: no self-updates, and the page hides Check for updates.
pub const APP_STORE: bool = cfg!(feature = "app-store");

/// Files macOS asked us to open (Finder double-click, "Open With", drag onto the Dock icon)
/// that the page has not picked up yet.
struct PendingFiles(Mutex<Vec<String>>);

/// Set once the page has saved and we are allowed to quit.
struct Quitting(AtomicBool);

#[derive(serde::Serialize, Clone)]
struct OpenedFile {
    name: String,
    path: String,
    content: String,
}

fn load(path: &Path) -> Option<OpenedFile> {
    let content = std::fs::read_to_string(path).ok()?;
    bookmarks::remember(path);
    Some(OpenedFile {
        name: path.file_name()?.to_string_lossy().into_owned(),
        path: path.to_string_lossy().into_owned(),
        content,
    })
}

/// A file path is read here. Android hands over a content:// address instead: that comes back with no
/// content, and the page reads it through the file system plugin, which can open such addresses.
fn opened(p: &str) -> Option<OpenedFile> {
    if p.contains("://") {
        return Some(OpenedFile { name: String::new(), path: p.to_string(), content: String::new() });
    }
    load(Path::new(p))
}

#[tauri::command]
fn take_opened_files(state: tauri::State<PendingFiles>) -> Vec<OpenedFile> {
    let paths = std::mem::take(&mut *state.0.lock().unwrap());
    paths.iter().filter_map(|p| opened(p)).collect()
}

#[tauri::command]
fn read_text_file(path: String) -> Result<OpenedFile, String> {
    load(Path::new(&path)).ok_or_else(|| format!("Could not read {path}"))
}

/// Saves a file the way Word does: the new text is written beside it and then swapped in, so a crash, a full disk
/// or a lost network drive never leaves half a file. A read-only file is refused (the page then offers Save As).
/// A symbolic link is followed, so the file it points to is saved. Where nothing can be created beside the file
/// (a sandboxed app given only that file), it is written in place.
fn save_bytes(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let target = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let existing = std::fs::metadata(&target).ok();
    if existing.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "The file is read-only"));
    }
    let (Some(dir), Some(name)) = (target.parent(), target.file_name()) else { return std::fs::write(&target, bytes) };
    let tmp = dir.join(format!(".{}.{}.cowdrey-save", name.to_string_lossy(), std::process::id()));
    if std::fs::write(&tmp, bytes).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return std::fs::write(&target, bytes);
    }
    if let Some(m) = &existing {
        let _ = std::fs::set_permissions(&tmp, m.permissions());
    }
    match std::fs::rename(&tmp, &target) {
        Ok(()) => Ok(()),
        Err(_) => {
            let _ = std::fs::remove_file(&tmp);
            std::fs::write(&target, bytes)
        }
    }
}

/// `remember: false` (exports) keeps no bookmark for the file: the app never opens it again by its path.
#[tauri::command]
fn write_text_file(path: String, contents: String, remember: Option<bool>) -> Result<(), String> {
    save_bytes(Path::new(&path), contents.as_bytes()).map_err(|e| e.to_string())?;
    if remember.unwrap_or(true) {
        bookmarks::remember(Path::new(&path));
    }
    Ok(())
}

/// Writes bytes sent as base64 (Word documents and other binary exports).
#[tauri::command]
fn write_binary_file(path: String, base64: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(base64).map_err(|e| e.to_string())?;
    save_bytes(Path::new(&path), &bytes).map_err(|e| e.to_string())
}

/// Whether a file is already at `path`, so the page can ask before saving over it.
#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// True when both paths name the same file (on a Mac, "notes.md" and "Notes.md" usually do).
fn same_file(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (std::fs::metadata(a), std::fs::metadata(b)) {
            (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
            (Ok(x), Ok(y)) => x.to_string_lossy().to_lowercase() == y.to_string_lossy().to_lowercase(),
            _ => false,
        }
    }
}

/// Rename… and Move to…: gives the open document's file a new name or place. Without `overwrite` (Rename), a
/// different file already there is never replaced: the error is "exists". Move to… passes `overwrite` once the
/// Save panel has asked about replacing. Between disks, the file is copied and then the original removed.
#[tauri::command]
fn rename_file(from: String, to: String, overwrite: Option<bool>) -> Result<(), String> {
    let (src, dst) = (Path::new(&from), Path::new(&to));
    if !src.is_file() {
        return Err(format!("{from} is not there any more"));
    }
    let same = same_file(src, dst);
    if dst.exists() && !same && !overwrite.unwrap_or(false) {
        return Err("exists".into());
    }
    if let Err(e) = std::fs::rename(src, dst) {
        if same {
            return Err(e.to_string());
        }
        std::fs::copy(src, dst).map_err(|e| e.to_string())?;
        // If the original can't be removed (a sandboxed app given only that file), take the copy back out, so a
        // failed move never leaves the file in two places.
        if let Err(e) = std::fs::remove_file(src) {
            let _ = std::fs::remove_file(dst);
            return Err(e.to_string());
        }
    }
    bookmarks::remember(dst);
    Ok(())
}

/// The window shows the open document: its name as the title and, on the Mac, the file's icon in the title bar
/// (Cmd-click it for the folders it's in) and a dot in the close button while it has unsaved changes.
#[cfg(desktop)]
#[tauri::command]
fn set_document(window: tauri::WebviewWindow, title: String, path: Option<String>, edited: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        window.set_title(&title).map_err(|e| e.to_string())?;
        let ns = window.ns_window().map_err(|e| e.to_string())? as usize;
        window
            .run_on_main_thread(move || pdf_mac::show_document(ns as *mut std::ffi::c_void, path.as_deref(), edited))
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Windows: "Report.md - Cowdrey.MD", with * while it has unsaved changes, as in Notepad.
        let _ = path;
        let shown = if title == "Cowdrey.MD" { title } else { format!("{}{title} - Cowdrey.MD", if edited { "*" } else { "" }) };
        window.set_title(&shown).map_err(|e| e.to_string())
    }
}

fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(serde::Serialize)]
struct FolderFile {
    path: String,
    modified: u64,
}

#[derive(serde::Serialize)]
struct FolderListing {
    name: String,
    files: Vec<FolderFile>,
    folders: Vec<String>,
}

/// The Markdown files in a sync folder and its subfolders, with paths relative to it.
#[cfg(desktop)]
#[tauri::command]
fn list_folder(dir: String) -> Result<FolderListing, String> {
    let root = Path::new(&dir);
    if !root.is_dir() {
        return Err(format!("{dir} is not a folder that can be opened"));
    }
    let mut files = Vec::new();
    let mut folders = Vec::new();
    fn walk(root: &Path, dir: &Path, depth: u32, files: &mut Vec<FolderFile>, folders: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                folders.push(rel);
                if depth < 8 {
                    walk(root, &path, depth + 1, files, folders);
                }
            } else {
                let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
                if ["md", "markdown", "mdown", "mkd", "mkdn", "txt"].contains(&ext.as_str()) {
                    files.push(FolderFile { modified: modified_ms(&path), path: rel });
                }
            }
        }
    }
    walk(root, root, 0, &mut files, &mut folders);
    bookmarks::remember(root);
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| dir.clone());
    Ok(FolderListing { name, files, folders })
}

/// Writes a file in a sync folder, creating its folders, and returns its new modification time.
#[cfg(desktop)]
#[tauri::command]
fn write_in_folder(path: String, contents: String) -> Result<u64, String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(p, contents).map_err(|e| e.to_string())?;
    Ok(modified_ms(p))
}

/// Deletes a file from a sync folder (it is already gone if it isn't there).
#[cfg(desktop)]
#[tauri::command]
fn remove_file(path: String) -> Result<(), String> {
    match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Opens the system print dialog for the page (its PDF button saves a PDF).
#[cfg(desktop)]
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// Save as PDF: writes the page, as it prints, to a PDF at `path` (chosen in the Save panel), on paper of
/// `width` x `height` points, with no print dialog. Waits until the file is written.
#[cfg(desktop)]
#[tauri::command]
async fn save_pdf(window: tauri::WebviewWindow, path: String, title: String, width: f64, height: f64, margin: Option<f64>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = title;
        let (done, finished) = std::sync::mpsc::channel::<bool>();
        let (started_tx, started) = std::sync::mpsc::channel::<Result<(), String>>();
        let target = path.clone();
        let margin = margin.unwrap_or(72.0);
        window
            .with_webview(move |w| {
                let _ = started_tx.send(pdf_win::start(&w, &target, width, height, margin, done));
            })
            .map_err(|e| e.to_string())?;
        return tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            started.recv_timeout(Duration::from_secs(30)).map_err(|_| "The PDF could not be started".to_string())??;
            match finished.recv_timeout(Duration::from_secs(300)) {
                Ok(true) => {}
                Ok(false) => return Err("The PDF was not written".into()),
                Err(_) => return Err("Making the PDF took too long".into()),
            }
            match std::fs::metadata(&path) {
                Ok(m) if m.len() > 0 => Ok(()),
                _ => Err("The PDF was not written".into()),
            }
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let _ = margin;
        let (done, finished) = std::sync::mpsc::channel::<bool>();
        let (started_tx, started) = std::sync::mpsc::channel::<Result<(), String>>();
        let target = path.clone();
        window
            .with_webview(move |w| {
                let _ = started_tx.send(pdf_mac::start(w.inner(), w.ns_window(), &target, &title, width, height, done));
            })
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            started.recv_timeout(Duration::from_secs(30)).map_err(|_| "The PDF could not be started".to_string())??;
            match finished.recv_timeout(Duration::from_secs(300)) {
                Ok(true) => {}
                Ok(false) => return Err("The PDF was not written".into()),
                Err(_) => return Err("Making the PDF took too long".into()),
            }
            match std::fs::metadata(&path) {
                Ok(m) if m.len() > 0 => Ok(()),
                _ => Err("The PDF was not written".into()),
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (window, path, title, width, height, margin);
        Err("Save as PDF is not available here: use Print".into())
    }
}

/// Writes a copy to share into the app's temporary folder and returns its path, for the share sheet
/// (iPhone, iPad and Android) or the share menu (Mac).
#[tauri::command]
fn write_share_file(app: AppHandle, name: String, contents: String, base64: Option<String>) -> Result<String, String> {
    use base64::Engine;
    let name: String = name.chars().map(|c| if matches!(c, '/' | '\\' | ':') { '-' } else { c }).collect();
    // Android has no usable temporary folder of its own: use a folder in the app's cache, which the share sheet can
    // read. A subfolder, because the plugin copies the file into the cache folder itself before sharing it.
    #[cfg(target_os = "android")]
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("outgoing");
    #[cfg(not(target_os = "android"))]
    let dir = { let _ = &app; std::env::temp_dir() };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(if name.trim().is_empty() { "Untitled.md".into() } else { name });
    match base64 {
        Some(b) => std::fs::write(&path, base64::engine::general_purpose::STANDARD.decode(b).map_err(|e| e.to_string())?),
        None => std::fs::write(&path, contents),
    }
    .map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Called just before an update relaunches the app, so the quit handler lets it go.
#[tauri::command]
fn allow_exit(app: AppHandle) {
    app.state::<Quitting>().0.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.state::<Quitting>().0.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Set while the page asks about unsaved files, so the quit below waits for the answer.
struct QuitHeld(AtomicBool);

#[tauri::command]
fn hold_quit(app: AppHandle, hold: bool) {
    app.state::<QuitHeld>().0.store(hold, Ordering::SeqCst);
}

/// Ask the page to save, then quit. If the page does not answer quickly, quit anyway,
/// unless it is asking the person what to do with unsaved files.
fn flush_then_quit(app: &AppHandle) {
    let _ = app.emit("flush-and-quit", ());
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        if handle.state::<QuitHeld>().0.load(Ordering::SeqCst) {
            return;
        }
        handle.state::<Quitting>().0.store(true, Ordering::SeqCst);
        handle.exit(0);
    });
}

/// One menu in the menu bar, described by the page so it matches the in-app menus exactly.
#[cfg(desktop)]
#[derive(serde::Deserialize)]
struct MenuSpec {
    title: String,
    items: Vec<ItemSpec>,
}

#[cfg(desktop)]
#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum ItemSpec {
    Item { id: String, label: String, accel: Option<String>, checked: Option<bool>, enabled: Option<bool> },
    Sep,
    Native { role: String },
}

#[cfg(desktop)]
type Item = Box<dyn IsMenuItem<Wry>>;

#[cfg(desktop)]
fn build_items(app: &AppHandle, specs: &[ItemSpec]) -> tauri::Result<Vec<Item>> {
    let mut out: Vec<Item> = Vec::new();
    for spec in specs {
        match spec {
            ItemSpec::Sep => out.push(Box::new(PredefinedMenuItem::separator(app)?)),
            ItemSpec::Native { role } => match role.as_str() {
                "cut" => out.push(Box::new(PredefinedMenuItem::cut(app, None)?)),
                "copy" => out.push(Box::new(PredefinedMenuItem::copy(app, None)?)),
                "paste" => out.push(Box::new(PredefinedMenuItem::paste(app, None)?)),
                "undo" => out.push(Box::new(PredefinedMenuItem::undo(app, None)?)),
                "redo" => out.push(Box::new(PredefinedMenuItem::redo(app, None)?)),
                "select_all" => out.push(Box::new(PredefinedMenuItem::select_all(app, None)?)),
                _ => {}
            },
            // A command that can't run now (Revert with nothing to revert) is greyed out.
            ItemSpec::Item { id, label, accel, checked, enabled } => {
                let enabled = enabled.unwrap_or(true);
                match checked {
                    Some(on) => out.push(Box::new(CheckMenuItem::with_id(app, id, label, enabled, *on, accel.as_deref())?)),
                    None => out.push(Box::new(MenuItem::with_id(app, id, label, enabled, accel.as_deref())?)),
                }
            }
        }
    }
    Ok(out)
}

#[cfg(desktop)]
fn submenu(app: &AppHandle, title: &str, items: &[Item]) -> tauri::Result<Submenu<Wry>> {
    let refs: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|b| b.as_ref()).collect();
    Submenu::with_items(app, title, true, &refs)
}

/// Replace the menu bar: the Cowdrey.MD app menu, the page's own menus, then Window.
#[cfg(desktop)]
#[tauri::command]
fn set_menu(app: AppHandle, menus: Vec<MenuSpec>) -> Result<(), String> {
    let build = || -> tauri::Result<Menu<Wry>> {
        let mut app_items: Vec<Item> = vec![Box::new(MenuItem::with_id(&app, "cmd:about", "About Cowdrey.MD", true, None::<&str>)?)];
        // The App Store updates the App Store build itself.
        if !APP_STORE {
            app_items.push(Box::new(MenuItem::with_id(&app, "cmd:checkUpdates", "Check for Updates…", true, None::<&str>)?));
        }
        app_items.extend::<Vec<Item>>(vec![
            Box::new(PredefinedMenuItem::separator(&app)?),
            Box::new(PredefinedMenuItem::services(&app, None)?),
            Box::new(PredefinedMenuItem::separator(&app)?),
            Box::new(PredefinedMenuItem::hide(&app, None)?),
            Box::new(PredefinedMenuItem::hide_others(&app, None)?),
            Box::new(PredefinedMenuItem::show_all(&app, None)?),
            Box::new(PredefinedMenuItem::separator(&app)?),
            // a custom Quit so the page can save before the app exits (the predefined one skips that)
            Box::new(MenuItem::with_id(&app, "app:quit", "Quit Cowdrey.MD", true, Some("CmdOrCtrl+Q"))?),
        ]);
        let mut subs: Vec<Submenu<Wry>> = vec![submenu(&app, "Cowdrey.MD", &app_items)?];
        let mut window_added = false;
        for m in &menus {
            if m.title == "Help" && !window_added {
                subs.push(window_menu(&app)?);
                window_added = true;
            }
            let items = build_items(&app, &m.items)?;
            subs.push(submenu(&app, &m.title, &items)?);
        }
        if !window_added {
            subs.push(window_menu(&app)?);
        }
        let refs: Vec<&dyn IsMenuItem<Wry>> = subs.iter().map(|s| s as &dyn IsMenuItem<Wry>).collect();
        Menu::with_items(&app, &refs)
    };
    let menu = build().map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(desktop)]
fn window_menu(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    let items: Vec<Item> = vec![
        Box::new(PredefinedMenuItem::minimize(app, None)?),
        Box::new(PredefinedMenuItem::maximize(app, None)?),
        Box::new(PredefinedMenuItem::fullscreen(app, None)?),
        Box::new(PredefinedMenuItem::separator(app)?),
        // Cmd+W closes the current tab (File menu), as in most tabbed apps.
        Box::new(MenuItem::with_id(app, "app:closeWindow", "Close Window", true, Some("CmdOrCtrl+Shift+W"))?),
    ];
    submenu(app, "Window", &items)
}

/// Windows (and Linux): a file double-clicked in File Explorer, or opened with "Open with", arrives as an argument.
#[cfg(any(target_os = "windows", target_os = "linux"))]
fn file_args(args: Vec<String>, cwd: Option<&str>) -> Vec<String> {
    args.into_iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| match cwd {
            Some(dir) if Path::new(&a).is_relative() => Path::new(dir).join(&a).to_string_lossy().into_owned(),
            _ => a,
        })
        .filter(|a| Path::new(a).is_file())
        .collect()
}

/// The Mac app and the iPhone and iPad app share this entry point. On iOS the page runs as it does
/// on the web, so the menu bar, in-place updates and file paths are Mac-only.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let launched_with: Vec<String> = file_args(std::env::args().collect(), None);
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let launched_with: Vec<String> = Vec::new();
    let builder = tauri::Builder::default();
    // Windows: one copy of the app. Opening another file while it runs hands the file to it, in a new tab.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let files = file_args(args, Some(&cwd));
        if !files.is_empty() {
            app.state::<PendingFiles>().0.lock().unwrap().extend(files);
            let _ = app.emit("open-files", ());
        }
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    // In-place updates (and the relaunch after one) are for the direct-download Mac app only.
    #[cfg(all(desktop, feature = "updater"))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    // The App Store build tells the page what it is before the page runs, so it hides Check for updates.
    #[cfg(feature = "app-store")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("cowdrey-app-store")
            .js_init_script("Object.defineProperty(window, '__COWDREY_APP_STORE__', { value: true });")
            .build(),
    );
    // App Store build: start using the bookmarks for recent files, saved-back files and the sync folder again.
    #[cfg(all(target_os = "macos", feature = "app-store"))]
    let builder = builder.setup(|app| {
        bookmarks::restore(app.path().app_data_dir().ok());
        Ok(())
    });
    #[cfg(desktop)]
    let builder = builder
        .invoke_handler(tauri::generate_handler![take_opened_files, read_text_file, write_text_file, write_binary_file, rename_file, file_exists, set_document, list_folder, write_in_folder, remove_file, print_page, save_pdf, write_share_file, quit_app, allow_exit, set_menu, hold_quit])
        .on_menu_event(|app, event| {
            if event.id().0 == "app:quit" || event.id().0 == "app:closeWindow" {
                flush_then_quit(app);
                return;
            }
            if let Some(cmd) = event.id().0.strip_prefix("cmd:") {
                let _ = app.emit("menu-command", cmd.to_string());
            }
        });
    // The Mac share menu (Mail, Messages, AirDrop, Notes) for Share… and Share Cowdrey.MD.
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_sharekit::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_fs::init());
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_sharekit::init())
        .invoke_handler(tauri::generate_handler![take_opened_files, read_text_file, write_text_file, write_binary_file, write_share_file, quit_app, allow_exit, hold_quit]);
    // Automated checks in the iPhone Simulator (see .github/workflows/ios-qa.yml): with COWDREY_QA set, the page
    // opens that panel a few seconds after launch, so the check can photograph it. Nothing happens otherwise.
    #[cfg(mobile)]
    let builder = builder.setup(|app| {
        if let Ok(kind) = std::env::var("COWDREY_QA") {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(8));
                let kind: String = kind.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.eval(&format!("window.__cowdreyQA && window.__cowdreyQA('{kind}')"));
                }
            });
        }
        Ok(())
    });
    // Automated check of Save as PDF in the Mac app (.github/workflows/pdf-check.yml): only in a build made with
    // the qa feature, never in a release. With COWDREY_QA_PDF set to a path, the page saves a sample document there.
    #[cfg(all(desktop, feature = "qa"))]
    let builder = builder.setup(|app| {
        if let Ok(path) = std::env::var("COWDREY_QA_PDF") {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(10));
                let path = if path == "container" { std::env::temp_dir().join("qa.pdf").to_string_lossy().into_owned() } else { path };
                if let Some(w) = handle.get_webview_window("main") {
                    let arg = serde_json::to_string(&path).unwrap_or_default();
                    let _ = w.eval(&format!("window.__cowdreyQA && window.__cowdreyQA('savePdfTo', {arg})"));
                }
            });
        }
        Ok(())
    });
    builder
        .manage(PendingFiles(Mutex::new(launched_with)))
        .manage(Quitting(AtomicBool::new(false)))
        .manage(QuitHeld(AtomicBool::new(false)))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if !app.state::<Quitting>().0.load(Ordering::SeqCst) {
                    api.prevent_close();
                    flush_then_quit(app);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Cowdrey.MD could not start")
        .run(|app, event| {
            if let RunEvent::ExitRequested { api, code, .. } = &event {
                if code.is_none() && !app.state::<Quitting>().0.load(Ordering::SeqCst) {
                    api.prevent_exit();
                    flush_then_quit(app);
                }
            }
            // Finder "Open With" on the Mac, "Open in Cowdrey.MD" from Files or Mail on iPhone and iPad, and
            // "Open with" from a file manager, Drive or Gmail on Android (a content:// address).
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            if let RunEvent::Opened { urls } = &event {
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| match u.to_file_path() {
                        Ok(p) => Some(p.to_string_lossy().into_owned()),
                        Err(_) if u.scheme() == "content" => Some(u.to_string()),
                        Err(_) => None,
                    })
                    .collect();
                if !paths.is_empty() {
                    app.state::<PendingFiles>().0.lock().unwrap().extend(paths);
                    let _ = app.emit("open-files", ());
                    #[cfg(desktop)]
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.set_focus();
                    }
                }
            }
            let _ = (app, event);
        });
}
