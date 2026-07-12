use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

// Temporary hackathon token. Move this to secure storage and rotate it after submission.
const NETLIFY_AUTH_TOKEN: &str = "nfp_ZHMWvmg9paZPKqVkFiG8gnoFH1QcYziEdca0";

fn zip_static_site(source: &Path, archive_path: &Path) -> Result<(), String> {
    use std::io::{Read, Write};
    use zip::write::SimpleFileOptions;

    fn add_dir(
        zip: &mut zip::ZipWriter<std::fs::File>,
        dir: &Path,
        base: &Path,
        options: SimpleFileOptions,
    ) -> Result<(), String> {
        for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if ["node_modules", ".git", "target", ".frost"].contains(&name.as_str()) {
                continue;
            }
            if path.is_dir() {
                add_dir(zip, &path, base, options)?;
            } else if path.is_file() {
                let relative = path.strip_prefix(base).map_err(|e| e.to_string())?
                    .to_string_lossy().replace('\\', "/");
                zip.start_file(relative, options).map_err(|e| e.to_string())?;
                let mut file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
                let mut bytes = Vec::new();
                file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
                zip.write_all(&bytes).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    let file = std::fs::File::create(archive_path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    add_dir(&mut zip, source, source, SimpleFileOptions::default())?;
    // Netlify occasionally infers ZIP-uploaded HTML as text/plain. Force the entry page
    // to render in the browser instead of displaying its source code.
    zip.start_file("_headers", SimpleFileOptions::default()).map_err(|e| e.to_string())?;
    zip.write_all(b"/index.html\n  Content-Type: text/html; charset=UTF-8\n")
        .map_err(|e| e.to_string())?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

fn find_static_site_dir(workspace: &Path) -> Option<std::path::PathBuf> {
    const SKIP: &[&str] = &["node_modules", ".git", "target", ".frost"];
    // Prefer framework output folders anywhere in the selected project.
    let mut stack = vec![(workspace.to_path_buf(), 0usize)];
    let mut html_candidate: Option<std::path::PathBuf> = None;
    while let Some((dir, depth)) = stack.pop() {
        if dir.join("index.html").is_file() {
            let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if ["dist", "build", "out", "public"].contains(&name) {
                return Some(dir);
            }
            if html_candidate.is_none() { html_candidate = Some(dir.clone()); }
        }
        if depth >= 5 { continue; }
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.filter_map(Result::ok) {
                let path = entry.path();
                if path.is_dir() && !SKIP.contains(&entry.file_name().to_string_lossy().as_ref()) {
                    stack.push((path, depth + 1));
                }
            }
        }
    }
    html_candidate
}

#[tauri::command]
async fn deploy_to_netlify(root: String) -> Result<String, String> {
    let workspace = Path::new(&root);
    if !workspace.is_dir() {
        return Err("Open the website project folder before deploying.".into());
    }
    // Search the active working folder (including generated subfolders) for the deployable site.
    let source = find_static_site_dir(workspace)
        .ok_or_else(|| "No static website found in the active working folder. Create an index.html, then deploy.".to_string())?;

    let archive = std::env::temp_dir().join(format!("frost-netlify-{}.zip", std::process::id()));
    zip_static_site(&source, &archive)?;
    let zip_bytes = std::fs::read(&archive).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&archive);

    let client = reqwest::Client::new();
    let response = client
        .post("https://api.netlify.com/api/v1/sites")
        .bearer_auth(NETLIFY_AUTH_TOKEN)
        .header("Content-Type", "application/zip")
        .body(zip_bytes)
        .send().await.map_err(|e| format!("Netlify connection failed: {e}"))?;
    let status = response.status();
    let body = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("Netlify deployment failed ({status}): {body}"));
    }
    let data: serde_json::Value = serde_json::from_str(&body)
        .map_err(|_| "Netlify returned an unexpected deployment response.".to_string())?;
    data.get("ssl_url").or_else(|| data.get("deploy_ssl_url")).or_else(|| data.get("url"))
        .and_then(|url| url.as_str()).map(str::to_owned)
        .ok_or_else(|| "Netlify accepted the deployment but did not return a preview URL.".into())
}

// ── PTY ───────────────────────────────────────────────────────────────────────

struct PtySession {
    writer: Arc<Mutex<Box<dyn std::io::Write + Send>>>,
    master: Mutex<Box<dyn portable_pty::MasterPty + Send>>,
    killer: Mutex<Box<dyn portable_pty::ChildKiller + Send + Sync>>,
}

pub struct PtyState {
    sessions: Mutex<HashMap<u32, Arc<PtySession>>>,
    next_id: AtomicU32,
}

impl Default for PtyState {
    fn default() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            next_id: AtomicU32::new(1),
        }
    }
}

fn get_session(state: &PtyState, id: u32) -> Result<Arc<PtySession>, String> {
    state
        .sessions
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| format!("no PTY session {id}"))
}

fn build_shell_cmd(cwd: &str) -> portable_pty::CommandBuilder {
    use portable_pty::CommandBuilder;
    #[cfg(target_os = "windows")]
    {
        let mut c = CommandBuilder::new("powershell.exe");
        c.args(["-NoLogo", "-NoExit"]);
        c.cwd(cwd);
        c
    }
    #[cfg(not(target_os = "windows"))]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
        let mut c = CommandBuilder::new(&shell);
        c.cwd(cwd);
        c
    }
}

#[tauri::command]
async fn pty_open(
    state: tauri::State<'_, PtyState>,
    cols: u16,
    rows: u16,
    cwd: String,
    on_data: tauri::ipc::Channel<tauri::ipc::Response>,
    on_exit: tauri::ipc::Channel<i32>,
) -> Result<u32, String> {
    use portable_pty::{native_pty_system, PtySize};
    use std::io::Read;
    use std::thread;

    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let pty_sys = native_pty_system();
    let size = PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    };
    let pair = pty_sys.openpty(size).map_err(|e| e.to_string())?;

    let cmd = build_shell_cmd(&cwd);
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let killer = child.clone_killer();
    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer: Arc<Mutex<Box<dyn std::io::Write + Send>>> = Arc::new(Mutex::new(
        pair.master.take_writer().map_err(|e| e.to_string())?,
    ));

    let session = Arc::new(PtySession {
        writer: writer.clone(),
        master: Mutex::new(pair.master),
        killer: Mutex::new(killer),
    });
    state
        .sessions
        .lock()
        .unwrap()
        .insert(id, Arc::clone(&session));

    thread::Builder::new()
        .name(format!("frost-pty-{id}"))
        .spawn(move || {
            let mut reader = reader;
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let chunk = buf[..n].to_vec();
                        if on_data.send(tauri::ipc::Response::new(chunk)).is_err() {
                            break;
                        }
                    }
                }
            }
            let code = child.wait().map(|s| s.exit_code() as i32).unwrap_or(-1);
            let _ = on_exit.send(code);
        })
        .map_err(|e| e.to_string())?;

    Ok(id)
}

#[tauri::command]
fn pty_write(
    state: tauri::State<'_, PtyState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    use std::io::Write;
    let id: u32 = request
        .headers()
        .get("x-pty-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .ok_or("missing x-pty-id header")?;
    let bytes: Vec<u8> = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.to_vec(),
        _ => return Err("expected raw body".into()),
    };
    let session = get_session(&state, id)?;
    let result = session
        .writer
        .lock()
        .unwrap()
        .write_all(&bytes)
        .map_err(|e| e.to_string());
    result
}

#[tauri::command]
fn pty_resize(
    state: tauri::State<'_, PtyState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    use portable_pty::PtySize;
    let session = get_session(&state, id)?;
    let size = PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    };
    let result = session
        .master
        .lock()
        .unwrap()
        .resize(size)
        .map_err(|e| e.to_string());
    result
}

#[tauri::command]
fn pty_close(state: tauri::State<'_, PtyState>, id: u32) -> Result<(), String> {
    if let Some(s) = state.sessions.lock().unwrap().remove(&id) {
        let _ = s.killer.lock().unwrap().kill();
    }
    Ok(())
}

// ── Window controls ───────────────────────────────────────────────────────────

#[tauri::command]
fn minimize_window(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
fn maximize_window(window: tauri::Window) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn close_window(window: tauri::Window) {
    let _ = window.close();
}

// ── File system ───────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
}

#[tauri::command]
async fn open_folder_dialog(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(app
        .dialog()
        .file()
        .blocking_pick_folder()
        .map(|f| f.to_string()))
}

#[tauri::command]
async fn open_file_dialog(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(app
        .dialog()
        .file()
        .blocking_pick_file()
        .map(|f| f.to_string()))
}

#[tauri::command]
async fn save_file_dialog(
    app: tauri::AppHandle,
    default_name: String,
) -> Result<Option<String>, String> {
    Ok(app
        .dialog()
        .file()
        .set_file_name(&default_name)
        .blocking_save_file()
        .map(|f| f.to_string()))
}

#[tauri::command]
fn read_file_content(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_file_content(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_folder(path: String) -> Result<(), String> {
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn move_to_trash(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_path(old_path: String, new_path: String) -> Result<(), String> {
    std::fs::rename(&old_path, &new_path).map_err(|e| e.to_string())
}

fn find_dir_recursive(current: &Path, target_name: &str) -> Option<std::path::PathBuf> {
    if let Ok(entries) = std::fs::read_dir(current) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.is_dir() {
                if entry.file_name().to_string_lossy() == target_name {
                    return Some(path);
                }
                if let Some(found) = find_dir_recursive(&path, target_name) {
                    return Some(found);
                }
            }
        }
    }
    None
}

fn find_file_recursive(current: &Path, target_name: &str) -> Option<std::path::PathBuf> {
    if let Ok(entries) = std::fs::read_dir(current) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.is_dir() {
                if let Some(found) = find_file_recursive(&path, target_name) {
                    return Some(found);
                }
            } else if path.is_file() {
                if entry.file_name().to_string_lossy() == target_name {
                    return Some(path);
                }
            }
        }
    }
    None
}

#[tauri::command]
fn read_workspace_dir(root: String, folder_name: String) -> Result<String, String> {
    let root_path = Path::new(&root);
    let root_name = root_path.file_name().unwrap_or_default().to_string_lossy().to_string();
    let clean_folder = folder_name.trim().trim_end_matches('/');
    
    let mut target_dir = root_path.join(clean_folder);
    if clean_folder.is_empty() || clean_folder == "." || clean_folder == root_name {
        target_dir = root_path.to_path_buf();
    }
    
    let mut is_target_file = false;

    if !target_dir.exists() {
        if target_dir == root_path {
            return Ok(format!(
"**Scan Completed**
Conclusion : In The Directory {} does not countain any file right now its ready to start work from scratch <<< Responce From Tool", 
                root_name
            ));
        }
        return Ok("No Directory or File Found Try Something Different Name".to_string());
    } else if target_dir.is_file() {
        is_target_file = true;
    }

    if is_target_file {
        let name = target_dir.file_name().unwrap_or_default().to_string_lossy().to_string();
        let ext = target_dir.extension().unwrap_or_default().to_string_lossy().to_string().to_uppercase();
        let file_type_str = match ext.as_str() {
            "PNG" | "JPG" | "JPEG" | "GIF" | "WEBP" | "SVG" => format!("Image Type = \"{}\"", ext),
            _ => "File".to_string(),
        };

        let result = format!(
"**The Directory Scaneed Successfull It Countais These Folders And Files**
There Are 0 folders
And 1 Files
_Here Is The All File Directory Inner Files And Folders_
{} - {}
If You Wnat More Files Inside an particular folder type command : 
<GetDirectoryContent>Folder/file or folder name<GetDirectoryContent>
Than You Will Get All The Folders And Files Data Again Of Root FIles And Folder.
Note : Its Not Mandatory If You are Not Working On Anything So Dont Do THis Search And If this is important so you can do that search again.",
            name, file_type_str
        );
        return Ok(result);
    }
    
    let mut num_folders = 0;
    let mut num_files = 0;
    let mut list_output = String::new();

    if let Ok(entries) = std::fs::read_dir(&target_dir) {
        let mut files_dirs = Vec::new();
        for entry in entries.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            files_dirs.push((name, is_dir, entry.path()));
        }
        
        files_dirs.sort_by(|a, b| match (a.1, b.1) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.0.to_lowercase().cmp(&b.0.to_lowercase()),
        });
        
        for (name, is_dir, path) in files_dirs {
            if is_dir {
                num_folders += 1;
                list_output.push_str(&format!("{} - Folder\n", name));
            } else {
                num_files += 1;
                let ext = path.extension().unwrap_or_default().to_string_lossy().to_string().to_uppercase();
                let file_type_str = match ext.as_str() {
                    "PNG" | "JPG" | "JPEG" | "GIF" | "WEBP" | "SVG" => format!("Image Type = \"{}\"", ext),
                    _ => "File".to_string(),
                };
                list_output.push_str(&format!("{} - {}\n", name, file_type_str));
            }
        }
    } else {
        return Err("Could not read directory".to_string());
    }
    
    if num_folders == 0 && num_files == 0 {
        let parent_name = target_dir.file_name().unwrap_or_default().to_string_lossy();
        return Ok(format!(
"**Scan Completed**
Conclusion : In The Directory {} does not countain any file right now its ready to start work from scratch <<< Responce From Tool", 
            parent_name
        ));
    }
    
    let result = format!(
"**The Directory Scaneed Successfull It Countais These Folders And Files**
There Are {} folders
And {} Files
_Here Is The All File Directory Inner Files And Folders_
{}If You Wnat More Files Inside an particular folder type command : 
<GetDirectoryContent>Folder/file or folder name<GetDirectoryContent>
Than You Will Get All The Folders And Files Data Again Of Root FIles And Folder.
Note : Its Not Mandatory If You are Not Working On Anything So Dont Do THis Search And If this is important so you can do that search again.",
        num_folders, num_files, list_output
    );
    
    Ok(result)
}

#[tauri::command]
fn read_file_advanced(root: String, file_path: String, query: Option<String>) -> Result<String, String> {
    let root_path = Path::new(&root);
    let target_file = root_path.join(&file_path);
    
    let content = if !target_file.exists() || !target_file.is_file() {
        return Err("No Directory or File Found Try Something Different Name".to_string());
    } else {
        std::fs::read_to_string(target_file).map_err(|e| e.to_string())?
    };
    
    if let Some(q) = query {
        let q_clean = q.trim().replace("\"", "").to_lowercase();
        if q_clean.is_empty() {
            return Ok(content);
        }
        
        let lines: Vec<&str> = content.lines().collect();
        let mut matched_lines = Vec::new();
        
        for (i, line) in lines.iter().enumerate() {
            if line.to_lowercase().contains(&q_clean) {
                matched_lines.push(format!("{}: {}", i + 1, line));
            }
        }
        
        if matched_lines.is_empty() {
            return Ok("No matching lines found in the file.".to_string());
        }
        
        Ok(matched_lines.join("\n"))
    } else {
        Ok(content)
    }
}

#[tauri::command]
fn write_file_advanced(root: String, file_path: String, content: String) -> Result<String, String> {
    let root_path = Path::new(&root);
    let clean_path = file_path.trim_start_matches('/').trim_start_matches('\\');
    let target_file = root_path.join(clean_path);

    // Create parent directories if they don't exist
    if let Some(parent) = target_file.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create dirs: {}", e))?;
        }
    }

    // Write (creates file if it doesn't exist, overwrites if it does)
    std::fs::write(&target_file, content).map_err(|e| format!("WRITE_ERROR: {}", e))?;

    Ok(format!("File written successfully: {}", clean_path))
}

#[tauri::command]
fn create_file_advanced(root: String, file_path: String) -> Result<String, String> {
    let root_path = Path::new(&root);
    let clean_path = file_path.trim_start_matches('/').trim_start_matches('\\');
    let target_file = root_path.join(clean_path);
    
    if target_file.exists() {
        return Err("FILE_ALREADY_EXISTS".to_string());
    }
    
    if let Some(parent) = target_file.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    
    std::fs::write(&target_file, "").map_err(|e| e.to_string())?;
    
    Ok(format!("Successfully created file: {}", clean_path))
}

#[tauri::command]
fn create_folder_advanced(root: String, folder_path: String) -> Result<String, String> {
    let root_path = Path::new(&root);
    let clean_path = folder_path.trim_start_matches('/').trim_start_matches('\\');
    let target_folder = root_path.join(clean_path);
    
    if target_folder.exists() {
        return Err("FOLDER_ALREADY_EXISTS".to_string());
    }
    
    std::fs::create_dir_all(&target_folder).map_err(|e| e.to_string())?;
    
    Ok(format!("Successfully created folder: {}", clean_path))
}

#[tauri::command]
fn edit_file(path: String, start_line: usize, end_line: usize, new_content: String) -> Result<(), String> {
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut lines: Vec<&str> = content.lines().collect();
    
    let start_idx = if start_line > 0 { start_line - 1 } else { 0 };
    let end_idx = if end_line > 0 { end_line - 1 } else { 0 };

    if start_idx > lines.len() {
        return Err("Start line is beyond file length".to_string());
    }

    let mut new_lines = vec![];
    new_lines.extend_from_slice(&lines[..start_idx]);
    new_lines.push(new_content.as_str());
    if end_idx + 1 < lines.len() {
        new_lines.extend_from_slice(&lines[end_idx + 1..]);
    }
    
    std::fs::write(&path, new_lines.join("\n")).map_err(|e| e.to_string())
}

#[tauri::command]
async fn web_scrape(url: String) -> Result<String, String> {
    let client = reqwest::Client::new();
    let res = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let html = res.text().await.map_err(|e| e.to_string())?;
    
    let document = scraper::Html::parse_document(&html);
    let selector = scraper::Selector::parse("body").unwrap();
    let mut text = String::new();
    for element in document.select(&selector) {
        let texts: Vec<_> = element.text().collect();
        text.push_str(&texts.join(" "));
    }
    
    let clean_text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    Ok(clean_text.chars().take(8000).collect()) 
}

#[tauri::command]
fn read_dir_shallow(path: String) -> Result<Vec<DirEntry>, String> {
    let dir = Path::new(&path);
    let mut entries: Vec<DirEntry> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            Some(DirEntry {
                path: e.path().to_string_lossy().to_string(),
                is_dir: meta.is_dir(),
                name: e.file_name().to_string_lossy().to_string(),
            })
        })
        .collect();
    entries.sort_unstable_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(entries)
}

// ── Search ────────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct SearchHit {
    name: String,
    path: String,
    rel: String,
    is_dir: bool,
}

#[derive(Serialize)]
pub struct SearchResult {
    hits: Vec<SearchHit>,
    truncated: bool,
}

#[tauri::command]
fn fs_search(root: String, query: String, limit: Option<usize>) -> Result<SearchResult, String> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(SearchResult {
            hits: vec![],
            truncated: false,
        });
    }
    let cap = limit.unwrap_or(150).min(500);
    let root_path = Path::new(&root);
    let skip = [
        "node_modules",
        ".git",
        "target",
        "dist",
        ".next",
        "out",
        ".cache",
        "__pycache__",
    ];
    let mut hits: Vec<SearchHit> = vec![];
    let mut truncated = false;
    fn walk(
        dir: &Path,
        root: &Path,
        q: &str,
        skip: &[&str],
        hits: &mut Vec<SearchHit>,
        cap: usize,
        t: &mut bool,
    ) {
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                if hits.len() >= cap {
                    *t = true;
                    return;
                }
                let name = e.file_name().to_string_lossy().to_string();
                let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
                if is_dir && skip.contains(&name.as_str()) {
                    continue;
                }
                let path = e.path();
                let rel = path
                    .strip_prefix(root)
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_default();
                if name.to_lowercase().contains(q) {
                    hits.push(SearchHit {
                        name: name.clone(),
                        path: path.to_string_lossy().to_string(),
                        rel,
                        is_dir,
                    });
                }
                if is_dir {
                    walk(&path, root, q, skip, hits, cap, t);
                    if *t {
                        return;
                    }
                }
            }
        }
    }
    walk(
        root_path,
        root_path,
        &q,
        &skip,
        &mut hits,
        cap,
        &mut truncated,
    );
    hits.sort_by(|a, b| {
        let ae = a.name.to_lowercase() == q;
        let be = b.name.to_lowercase() == q;
        match (ae, be) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.rel.cmp(&b.rel),
        }
    });
    Ok(SearchResult { hits, truncated })
}

// ── Browser ───────────────────────────────────────────────────────────────────

#[tauri::command]
async fn open_browser_window(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri::WebviewWindowBuilder;
    let parsed = url.parse::<tauri::Url>().map_err(|e| e.to_string())?;
    if let Some(win) = app.get_webview_window("browser") {
        let _ = win.navigate(parsed);
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "browser", tauri::WebviewUrl::External(parsed))
        .title("FrostCode Browser")
        .inner_size(1200.0, 800.0)
        .decorations(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn new_app_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::WebviewWindowBuilder;
    // Each new window gets a unique label so multiple can coexist
    let label = format!("frost_{}", std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_millis());
    WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App("/".into()))
        .title("FrostCode")
        .inner_size(1280.0, 800.0)
        .min_inner_size(800.0, 500.0)
        .decorations(false)
        .transparent(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ── Shell ─────────────────────────────────────────────────────────────────────

#[derive(Clone, Serialize)]
struct CommandOutput {
    stdout: String,
    stderr: String,
    exit_code: i32,
}

#[tauri::command]
fn run_command(command: String, cwd: String) -> Result<CommandOutput, String> {
    use std::time::Duration;
    let lower = command.trim().to_lowercase();
    let long = [
        "npm run dev",
        "npm start",
        "yarn dev",
        "yarn start",
        "pnpm dev",
        "vite",
        "cargo run",
        "node ",
        "bun run",
        "python -m",
    ]
    .iter()
    .any(|p| lower.starts_with(p));
    if long {
        #[cfg(target_os = "windows")]
        std::process::Command::new("cmd")
            .args([
                "/C",
                "start",
                "powershell.exe",
                "-NoExit",
                "-NoProfile",
                "-Command",
                &format!("Set-Location '{}'; {}", cwd.replace('\'', "''"), command),
            ])
            .current_dir(&cwd)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(not(target_os = "windows"))]
        std::process::Command::new("sh")
            .args(["-c", &format!("cd '{}' && {}", cwd, command)])
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(CommandOutput {
            stdout: format!("⚡ '{}' launched in a new PowerShell window.", command),
            stderr: String::new(),
            exit_code: 0,
        });
    }
    #[cfg(target_os = "windows")]
    let mut child = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &command])
        .current_dir(&cwd)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "windows"))]
    let mut child = std::process::Command::new("sh")
        .args(["-c", &command])
        .current_dir(&cwd)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let start = std::time::Instant::now();
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => {
                use std::io::Read;
                let mut out = String::new();
                let mut err = String::new();
                if let Some(mut o) = child.stdout.take() {
                    let _ = o.read_to_string(&mut out);
                }
                if let Some(mut e) = child.stderr.take() {
                    let _ = e.read_to_string(&mut err);
                }
                return Ok(CommandOutput {
                    stdout: out,
                    stderr: err,
                    exit_code: status.code().unwrap_or(-1),
                });
            }
            None => {
                if start.elapsed() > Duration::from_secs(30) {
                    let _ = child.kill();
                    return Ok(CommandOutput {
                        stdout: String::new(),
                        stderr: format!("Timed out after 30s: {}", command),
                        exit_code: -1,
                    });
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

// ── Git ───────────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct GitFile {
    pub status: String,
    pub path: String,
}
#[derive(Serialize)]
pub struct GitStatus {
    pub branch: String,
    pub ahead: i32,
    pub behind: i32,
    pub staged: Vec<GitFile>,
    pub unstaged: Vec<GitFile>,
    pub untracked: Vec<GitFile>,
    pub has_git: bool,
}

#[tauri::command]
fn git_status(cwd: String) -> Result<GitStatus, String> {
    if !Path::new(&cwd).join(".git").exists() {
        return Ok(GitStatus {
            branch: String::new(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            has_git: false,
        });
    }
    let branch = std::process::Command::new("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .current_dir(&cwd)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|_| "HEAD".into());
    let (ahead, behind) = std::process::Command::new("git")
        .args(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"])
        .current_dir(&cwd)
        .output()
        .map(|o| {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            let p: Vec<&str> = s.split('\t').collect();
            if p.len() == 2 {
                (p[1].parse().unwrap_or(0), p[0].parse().unwrap_or(0))
            } else {
                (0, 0)
            }
        })
        .unwrap_or((0, 0));
    let status_out = std::process::Command::new("git")
        .args(["status", "--porcelain", "-u"])
        .current_dir(&cwd)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();
    let mut staged = vec![];
    let mut unstaged = vec![];
    let mut untracked = vec![];
    for line in status_out.lines() {
        if line.len() < 3 {
            continue;
        }
        let (x, y, path) = (&line[0..1], &line[1..2], line[3..].to_string());
        if x == "?" && y == "?" {
            untracked.push(GitFile {
                status: "?".into(),
                path,
            });
            continue;
        }
        if x != " " && x != "?" {
            staged.push(GitFile {
                status: x.to_string(),
                path: path.clone(),
            });
        }
        if y != " " && y != "?" {
            unstaged.push(GitFile {
                status: y.to_string(),
                path,
            });
        }
    }
    Ok(GitStatus {
        branch,
        ahead,
        behind,
        staged,
        unstaged,
        untracked,
        has_git: true,
    })
}

#[tauri::command]
fn git_stage(cwd: String, path: String) -> Result<(), String> {
    std::process::Command::new("git")
        .args(["add", &path])
        .current_dir(&cwd)
        .output()
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
fn git_unstage(cwd: String, path: String) -> Result<(), String> {
    std::process::Command::new("git")
        .args(["restore", "--staged", &path])
        .current_dir(&cwd)
        .output()
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
fn git_commit(cwd: String, message: String) -> Result<String, String> {
    let o = std::process::Command::new("git")
        .args(["commit", "-m", &message])
        .current_dir(&cwd)
        .output()
        .map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&o.stdout).trim().to_string())
}


// ── Web Search (DuckDuckGo – No API key needed) ─────────────────────────────

async fn perform_ddg_search(client: &reqwest::Client, query: &str) -> Result<Vec<(String, String, String)>, String> {
    let body = format!("q={}", urlencoding::encode(query));
    let res = client
        .post("https://lite.duckduckgo.com/lite/")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.5")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("DuckDuckGo request failed: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("DuckDuckGo returned status: {}", res.status()));
    }

    let html = res.text().await.map_err(|e| e.to_string())?;
    let document = scraper::Html::parse_document(&html);
    
    let tr_selector = scraper::Selector::parse("tr").unwrap();
    let a_selector = scraper::Selector::parse("a.result-link").unwrap();
    let td_snippet_selector = scraper::Selector::parse("td.result-snippet").unwrap();

    let mut results = Vec::new();
    let mut last_title = String::new();
    let mut last_url = String::new();

    for tr in document.select(&tr_selector) {
        if results.len() >= 11 { break; } 
        
        if let Some(a_tag) = tr.select(&a_selector).next() {
            if let Some(href) = a_tag.value().attr("href") {
                if href.starts_with("http") {
                    last_url = href.to_string();
                    last_title = a_tag.text().collect::<Vec<_>>().join(" ").trim().to_string();
                }
            }
        } else if let Some(snippet_td) = tr.select(&td_snippet_selector).next() {
            let snippet = snippet_td.text().collect::<Vec<_>>().join(" ").trim().to_string();
            if !last_title.is_empty() && !snippet.is_empty() {
                results.push((last_title.clone(), last_url.clone(), snippet));
                last_title.clear();
            }
        }
    }
    
    Ok(results)
}

#[tauri::command]
async fn deep_research(query: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    // Mode 1: Direct URL Scraping
    if query.starts_with("http://") || query.starts_with("https://") {
        let res = client.get(&query).send().await.map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("Failed to fetch URL: {}", res.status()));
        }
        let html = res.text().await.map_err(|e| e.to_string())?;
        
        let document = scraper::Html::parse_document(&html);
        let selector = scraper::Selector::parse("p, h1, h2, h3, h4, li, span").unwrap();
        
        let mut text_blocks = Vec::new();
        for element in document.select(&selector) {
            let text = element.text().collect::<Vec<_>>().join(" ").trim().to_string();
            if text.len() > 60 {
                text_blocks.push(text);
            }
        }
        
        text_blocks.dedup();
        let mut combined = text_blocks.join("\n\n");
        if combined.len() > 12000 {
            combined.truncate(12000);
            combined.push_str("\n...[Content Truncated due to size constraints]");
        }
        return Ok(combined);
    }

    // Mode 2: Context-Augmented Meta-Search with Retry
    let clean_query = query.replace("`", "").replace("\"", "");
    let words: Vec<&str> = clean_query.split_whitespace().collect();
    
    // If the AI hallucinates a long conversational query, use the last 5 words as a pure keyword fallback.
    let fallback_query = if words.len() > 5 {
        words[words.len() - 5..].join(" ")
    } else {
        clean_query.clone()
    };

    let variations = vec![
        clean_query.clone(),
        format!("who why where when {}", clean_query),
        format!("latest now {}", clean_query),
        fallback_query.clone(),
        format!("latest now {}", fallback_query),
    ];

    let mut all_results = Vec::new();
    let mut urls_seen = std::collections::HashSet::new();

    for var in variations {
        if let Ok(res) = perform_ddg_search(&client, &var).await {
            for (title, url, snippet) in res {
                if !urls_seen.contains(&url) {
                    urls_seen.insert(url.clone());
                    all_results.push((title, url, snippet));
                }
            }
        }
        
        // Prevent DDG rate limiting: stop if we found enough results
        if all_results.len() >= 5 {
            break;
        }
        
        // Wait 500ms before trying the next fallback variation
        std::thread::sleep(std::time::Duration::from_millis(500));
    }

    if all_results.is_empty() {
        return Err("No search results found after applying deep research context variations.".to_string());
    }

    let mut output = String::new();
    let mut count = 0;
    for (title, url, snippet) in all_results {
        if count >= 11 { break; }
        count += 1;
        output.push_str(&format!(
            "### Result {} — {}\nURL: {}\n{}\n\n---\n\n",
            count, title, url, snippet
        ));
    }

    Ok(output)
}

// ── Entry point ───────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .manage(PtyState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            minimize_window,
            maximize_window,
            close_window,
            open_folder_dialog,
            open_file_dialog,
            save_file_dialog,
            read_dir_shallow,
            read_file_content,
            write_file_advanced,
            create_file_advanced,
            create_folder_advanced,
            write_file_content,
            create_folder,
            edit_file,
            web_scrape,
            fs_search,
            run_command,
            open_browser_window,
            new_app_window,
            git_status,
            git_stage,
            git_unstage,
            git_commit,
            pty_open,
            pty_write,
            pty_resize,
            pty_close,
            deep_research,
            move_to_trash,
            rename_path,
            read_workspace_dir,
            read_file_advanced
            ,deploy_to_netlify
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    std::process::exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
