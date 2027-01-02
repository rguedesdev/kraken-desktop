use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{self, Cursor},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

#[derive(Default)]
struct IpfsChildren {
    groups: Option<Child>,
    reader: Option<Child>,
}

struct IpfsProcess(Mutex<IpfsChildren>);

const MIN_IPFS_STORAGE_GB: f64 = 10.0;
const MIN_COLLABORATOR_STORAGE_GB: f64 = 1.0;
const BYTES_PER_GB: f64 = 1_073_741_824.0;
static IPFS_DOWNLOAD_LOCK: Mutex<()> = Mutex::new(());

fn ipfs_command(path: impl AsRef<Path>) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new(path.as_ref());
        command.creation_flags(0x08000000);
        command
    }
    #[cfg(not(windows))]
    {
        Command::new(path.as_ref())
    }
}

fn default_collaborator_storage_gb() -> f64 {
    MIN_COLLABORATOR_STORAGE_GB
}
fn default_group_storage_enabled() -> bool {
    false
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoragePreferences {
    #[serde(alias = "maxStorageGb")]
    group_storage_gb: f64,
    #[serde(default = "default_group_storage_enabled")]
    group_storage_enabled: bool,
    #[serde(default, alias = "readerCollaborationEnabled")]
    collaborator_storage_enabled: bool,
    #[serde(default = "default_collaborator_storage_gb", alias = "readerStorageGb")]
    collaborator_storage_gb: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IpfsStorageStatus {
    enabled: bool,
    running: bool,
    configured_storage_gb: f64,
    effective_storage_max: Option<String>,
    used_bytes: Option<u64>,
    storage_error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoragePaths {
    group_repository: String,
    collaborator_repository: String,
}

fn reader_repo() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("kraken/ipfs/collaborator-repo")
}

fn migrate_legacy_reader_repo() -> Result<(), String> {
    let data_dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("takop/ipfs");
    let legacy = data_dir.join("reader-repo");
    let collaborator = reader_repo();
    migrate_repo_directory(&legacy, &collaborator, "collaborator-repo")
}

fn migrate_repo_directory(legacy: &Path, current: &Path, name: &str) -> Result<(), String> {
    if current.exists() || !legacy.exists() {
        return Ok(());
    }
    fs::rename(legacy, current)
        .map_err(|error| format!("Não foi possível mover os dados antigos para {name}: {error}"))
}

fn storage_preferences_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("kraken/ipfs/storage.json")
}

fn legacy_storage_preferences_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("takop/ipfs/storage.json")
}

fn storage_preferences() -> StoragePreferences {
    let path = storage_preferences_path();
    let defaults = || StoragePreferences {
        group_storage_gb: MIN_IPFS_STORAGE_GB,
        group_storage_enabled: false,
        collaborator_storage_enabled: false,
        collaborator_storage_gb: default_collaborator_storage_gb(),
    };
    let contents = fs::read_to_string(&path)
        .or_else(|_| fs::read_to_string(legacy_storage_preferences_path()));
    let Ok(contents) = contents else {
        return defaults();
    };
    let Ok(preferences) = serde_json::from_str::<StoragePreferences>(&contents) else {
        return defaults();
    };

    // Rewrite legacy keys and add the independent scan toggle without touching either IPFS repo.
    let canonical = serde_json::to_vec_pretty(&preferences);
    if let Ok(canonical) = canonical {
        if canonical != contents.as_bytes() {
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(path, canonical);
        }
    }
    preferences
}

fn collaborator_storage_gb() -> f64 {
    let value = storage_preferences().collaborator_storage_gb;
    if value.is_finite() && value >= MIN_COLLABORATOR_STORAGE_GB {
        value
    } else {
        default_collaborator_storage_gb()
    }
}

fn configured_storage_gb() -> f64 {
    Some(storage_preferences().group_storage_gb)
        .filter(|value| *value >= MIN_IPFS_STORAGE_GB)
        .unwrap_or(MIN_IPFS_STORAGE_GB)
}

fn group_storage_enabled() -> bool {
    storage_preferences().group_storage_enabled
}

fn group_ipfs_api_is_ready() -> bool {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .ok()
        .and_then(|client| client.post("http://127.0.0.1:5001/api/v0/id").send().ok())
        .is_some_and(|response| response.status().is_success())
}

fn group_ipfs_has_recursive_pins() -> Result<bool, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| format!("Falha ao consultar os pins IPFS: {error}"))?;
    let response = client
        .post("http://127.0.0.1:5001/api/v0/pin/ls")
        .query(&[("type", "recursive")])
        .send()
        .map_err(|error| format!("Falha ao consultar os pins IPFS: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "O IPFS não informou os pins ativos: {}",
            response.text().unwrap_or_default()
        ));
    }
    let body = response
        .json::<serde_json::Value>()
        .map_err(|error| format!("Resposta inválida ao consultar os pins IPFS: {error}"))?;
    Ok(body
        .get("Keys")
        .and_then(serde_json::Value::as_object)
        .is_some_and(|keys| !keys.is_empty()))
}

fn apply_storage_limit(bin: &PathBuf, repo: &PathBuf) -> Result<(), String> {
    let storage_max = format!("{}B", (configured_storage_gb() * BYTES_PER_GB) as u64);
    let output = Command::new(bin)
        .args(["config", "Datastore.StorageMax", &storage_max])
        .env("IPFS_PATH", repo)
        .output()
        .map_err(|error| format!("Não foi possível configurar o limite do IPFS: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "Não foi possível configurar o limite do IPFS: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    Ok(())
}

fn directory_size(root: &Path) -> Result<u64, String> {
    if !root.exists() {
        return Ok(0);
    }

    let mut total = 0_u64;
    let mut pending = vec![root.to_path_buf()];
    while let Some(directory) = pending.pop() {
        let entries = fs::read_dir(&directory)
            .map_err(|error| format!("Não foi possível ler {}: {error}", directory.display()))?;
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let file_type = entry.file_type().map_err(|error| error.to_string())?;
            if file_type.is_dir() {
                pending.push(entry.path());
            } else if file_type.is_file() {
                total = total
                    .saturating_add(entry.metadata().map_err(|error| error.to_string())?.len());
            }
        }
    }
    Ok(total)
}

fn repo_size_bytes(repo: &Path) -> Result<u64, String> {
    let api_size = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .ok()
        .and_then(|client| {
            client
                .post("http://127.0.0.1:5001/api/v0/repo/stat")
                .send()
                .ok()
        })
        .filter(|response| response.status().is_success())
        .and_then(|response| response.json::<serde_json::Value>().ok())
        .and_then(|value| value.get("RepoSize").and_then(serde_json::Value::as_u64));
    if let Some(size) = api_size {
        return Ok(size);
    }
    directory_size(repo)
}

fn repo_storage_max(repo: &Path, fallback_gb: f64) -> Option<String> {
    let configured = fs::read_to_string(repo.join("config"))
        .ok()
        .and_then(|contents| serde_json::from_str::<serde_json::Value>(&contents).ok())
        .and_then(|value| {
            value
                .get("Datastore")?
                .get("StorageMax")?
                .as_str()
                .map(str::to_owned)
        });
    configured.or_else(|| Some(format!("{fallback_gb}GB")))
}

fn missing_group_repo_message() -> String {
    "※ Os arquivos-base do armazenamento IPFS não foram encontrados. Feche o Kraken Desktop, abra o aplicativo novamente e faça login para reconstruí-los automaticamente.".into()
}

#[tauri::command]
async fn get_ipfs_storage_status() -> IpfsStorageStatus {
    if let Err(error) = migrate_legacy_group_repo() {
        eprintln!("⚠️ {error}");
    }
    let configured_storage_gb = configured_storage_gb();
    let repo = ipfs_repo();
    let repo_for_size = repo.clone();
    let usage = tauri::async_runtime::spawn_blocking(move || repo_size_bytes(&repo_for_size)).await;
    let running = tauri::async_runtime::spawn_blocking(group_ipfs_api_is_ready)
        .await
        .unwrap_or(false);
    let (used_bytes, storage_error) = if group_storage_enabled() && !repo.join("config").is_file() {
        (None, Some(missing_group_repo_message()))
    } else {
        match usage {
            Ok(Ok(size)) => (Some(size), None),
            Ok(Err(error)) => (None, Some(error)),
            Err(error) => (
                None,
                Some(format!("Falha ao medir o repositório IPFS: {error}")),
            ),
        }
    };
    IpfsStorageStatus {
        enabled: group_storage_enabled(),
        running,
        configured_storage_gb,
        effective_storage_max: repo_storage_max(&repo, configured_storage_gb),
        used_bytes,
        storage_error,
    }
}

#[tauri::command]
fn get_storage_paths() -> StoragePaths {
    StoragePaths {
        group_repository: ipfs_repo().to_string_lossy().into_owned(),
        collaborator_repository: reader_repo().to_string_lossy().into_owned(),
    }
}

fn set_group_storage_runtime(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let path = storage_preferences_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut preferences = storage_preferences();
    preferences.group_storage_enabled = enabled;
    let contents = serde_json::to_vec_pretty(&preferences).map_err(|error| error.to_string())?;
    fs::write(&path, contents).map_err(|error| error.to_string())?;

    let state = app.state::<IpfsProcess>();
    let mut processes = state.0.lock().map_err(|error| error.to_string())?;
    if enabled {
        if !group_ipfs_api_is_ready() {
            match start_ipfs_daemon() {
                Ok(Some(child)) => {
                    processes.groups = Some(child);
                }
                Ok(None) => {}
                Err(error) => {
                    // Do not leave the preference enabled when startup failed;
                    // otherwise the next screen can show "active" forever
                    // even though no usable node exists.
                    let mut rollback = storage_preferences();
                    rollback.group_storage_enabled = false;
                    if let Ok(contents) = serde_json::to_vec_pretty(&rollback) {
                        let _ = fs::write(&path, contents);
                    }
                    return Err(error);
                }
            }
        }
    } else if let Some(mut child) = processes.groups.take() {
        let _ = child.kill();
        let _ = child.wait();
    } else if group_ipfs_api_is_ready() {
        let _ = Command::new(ipfs_bin())
            .args(["shutdown"])
            .env("IPFS_PATH", ipfs_repo())
            .output();
    }
    Ok(enabled)
}

#[tauri::command]
async fn set_group_storage_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || set_group_storage_runtime(app, enabled))
        .await
        .map_err(|error| format!("Falha ao atualizar o armazenamento das scans: {error}"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReaderStorageStatus {
    enabled: bool,
    running: bool,
    configured_storage_gb: f64,
    used_bytes: u64,
}

#[tauri::command]
fn get_reader_storage_status() -> ReaderStorageStatus {
    if let Err(error) = migrate_legacy_reader_repo() {
        eprintln!("⚠️ {error}");
    }
    let repo = reader_repo();
    let used_bytes = directory_size(&repo.join("blocks")).unwrap_or(0);
    ReaderStorageStatus {
        enabled: storage_preferences().collaborator_storage_enabled,
        running: reader_ipfs_api_is_ready(),
        configured_storage_gb: collaborator_storage_gb(),
        used_bytes,
    }
}

#[tauri::command]
fn set_collaborator_storage_limit(storage_gb: f64) -> Result<f64, String> {
    if !storage_gb.is_finite() || storage_gb < MIN_COLLABORATOR_STORAGE_GB {
        return Err(format!("O espaço mínimo para colaboração como leitor é de {MIN_COLLABORATOR_STORAGE_GB:.1} GB."));
    }
    let path = storage_preferences_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut preferences = storage_preferences();
    preferences.collaborator_storage_gb = storage_gb;
    let contents = serde_json::to_vec_pretty(&preferences).map_err(|error| error.to_string())?;
    fs::write(path, contents).map_err(|error| error.to_string())?;
    Ok(storage_gb)
}

fn set_reader_collaboration_runtime(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let path = storage_preferences_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut preferences = storage_preferences();
    preferences.collaborator_storage_enabled = enabled;
    let contents = serde_json::to_vec_pretty(&preferences).map_err(|error| error.to_string())?;
    fs::write(path, contents).map_err(|error| error.to_string())?;

    let state = app.state::<IpfsProcess>();
    let mut processes = state.0.lock().map_err(|error| error.to_string())?;
    if enabled {
        if !reader_ipfs_api_is_ready() {
            if let Some(child) = start_reader_ipfs_daemon()? {
                processes.reader = Some(child);
            }
        }
    } else if let Some(mut child) = processes.reader.take() {
        let _ = child.kill();
        let _ = child.wait();
    } else if reader_ipfs_api_is_ready() {
        let _ = Command::new(ipfs_bin())
            .args(["shutdown"])
            .env("IPFS_PATH", reader_repo())
            .output();
    }
    Ok(enabled)
}

#[tauri::command]
async fn set_reader_collaboration_enabled(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || set_reader_collaboration_runtime(app, enabled))
        .await
        .map_err(|error| format!("Falha ao atualizar o nó colaborador: {error}"))?
}

#[tauri::command]
fn set_ipfs_storage_limit(storage_gb: f64) -> Result<f64, String> {
    if !storage_gb.is_finite() || storage_gb < MIN_IPFS_STORAGE_GB {
        return Err(format!(
            "O armazenamento mínimo para o nó é de {MIN_IPFS_STORAGE_GB} GB."
        ));
    }
    let path = storage_preferences_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut preferences = storage_preferences();
    preferences.group_storage_gb = storage_gb;
    let contents = serde_json::to_vec_pretty(&preferences).map_err(|error| error.to_string())?;
    fs::write(path, contents).map_err(|error| error.to_string())?;
    Ok(storage_gb)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadedImage {
    name: String,
    cid: String,
    telegram_url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GroupStorageItem {
    cid: String,
    telegram_url: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChapterUploadProgress {
    completed: usize,
    total: usize,
    file_name: String,
    stage: String,
    error: Option<String>,
}

fn emit_chapter_upload_progress(app: &tauri::AppHandle, progress: ChapterUploadProgress) {
    let _ = app.emit("chapter-upload-progress", progress);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChapterFolderInfo {
    path: String,
    folder_name: String,
    page_names: Vec<String>,
}

fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn telegram_upload_filename(name: &str, mime: &str) -> String {
    let extension = match mime {
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        _ => return name.to_string(),
    };
    let stem = Path::new(name)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    format!("{stem}.{extension}")
}

fn is_supported_image(path: &PathBuf) -> bool {
    path.is_file()
        && !path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .starts_with('.')
        && matches!(
            path.extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase()
                .as_str(),
            "png" | "jpg" | "jpeg" | "webp"
        )
}

fn natural_sort_key(path: &PathBuf) -> String {
    let name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let mut key = String::new();
    let mut digits = String::new();
    for character in name.chars().chain(std::iter::once('\0')) {
        if character.is_ascii_digit() {
            digits.push(character);
        } else {
            if !digits.is_empty() {
                key.push_str(&format!("#{:0>24}", digits));
                digits.clear();
            }
            if character != '\0' {
                key.push(character);
            }
        }
    }
    key
}

#[cfg(test)]
mod batch_folder_tests {
    use super::*;

    #[test]
    fn sorts_page_names_naturally() {
        let mut pages = vec![
            PathBuf::from("10.jpg"),
            PathBuf::from("2.jpg"),
            PathBuf::from("1.jpg"),
        ];
        pages.sort_by_key(natural_sort_key);
        assert_eq!(
            pages,
            vec![
                PathBuf::from("1.jpg"),
                PathBuf::from("2.jpg"),
                PathBuf::from("10.jpg")
            ]
        );
    }

    #[test]
    fn inspects_only_supported_images_inside_chapter_folders() {
        let root = std::env::temp_dir().join(format!("tako-batch-test-{}", std::process::id()));
        let chapter = root.join("Capitulo 2");
        fs::create_dir_all(&chapter).unwrap();
        fs::write(chapter.join("10.jpg"), b"page").unwrap();
        fs::write(chapter.join("2.png"), b"page").unwrap();
        fs::write(chapter.join("notes.txt"), b"ignore").unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();

        let result = inspect_manga_folder(root.to_string_lossy().to_string()).unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].folder_name, "Capitulo 2");
        assert_eq!(result[0].page_names, vec!["2.png", "10.jpg"]);

        fs::remove_dir_all(root).unwrap();
    }
}

#[tauri::command]
fn inspect_manga_folder(folder: String) -> Result<Vec<ChapterFolderInfo>, String> {
    let mut chapter_directories = fs::read_dir(&folder)
        .map_err(|error| format!("Não foi possível ler a pasta da obra: {error}"))?
        .filter_map(Result::ok)
        .filter(|entry| {
            entry.path().is_dir() && !entry.file_name().to_string_lossy().starts_with('.')
        })
        .collect::<Vec<_>>();
    chapter_directories.sort_by_key(|entry| natural_sort_key(&entry.path()));

    let mut chapters = Vec::new();
    for directory in chapter_directories {
        let path = directory.path();
        let mut pages = fs::read_dir(&path)
            .map_err(|error| format!("Não foi possível ler {}: {error}", path.display()))?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(is_supported_image)
            .collect::<Vec<_>>();
        pages.sort_by_key(natural_sort_key);
        if pages.is_empty() {
            continue;
        }
        chapters.push(ChapterFolderInfo {
            path: path.to_string_lossy().to_string(),
            folder_name: directory.file_name().to_string_lossy().to_string(),
            page_names: pages
                .iter()
                .map(|page| {
                    page.file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string()
                })
                .collect(),
        });
    }

    if chapters.is_empty() {
        return Err("Nenhuma subpasta com imagens PNG, JPG, JPEG ou WEBP foi encontrada.".into());
    }
    Ok(chapters)
}

// Versão do IPFS Kubo que desejamos utilizar
const IPFS_VERSION: &str = "v0.31.0";

/* =========================
   Caminhos Dinâmicos (Pasta de Dados do App)
========================= */
fn ipfs_bin_dir() -> PathBuf {
    dirs::data_local_dir().unwrap().join("kraken/ipfs/bin")
}

fn ipfs_bin() -> PathBuf {
    ipfs_bin_dir().join(if cfg!(target_os = "windows") {
        "ipfs.exe"
    } else {
        "ipfs"
    })
}

fn legacy_ipfs_bin_candidates() -> Vec<PathBuf> {
    let filename = if cfg!(target_os = "windows") {
        "ipfs.exe"
    } else {
        "ipfs"
    };
    let Some(data_dir) = dirs::data_local_dir() else {
        return Vec::new();
    };
    let mut candidates = vec![
        data_dir.join("takop/ipfs/bin").join(filename),
        data_dir.join("takop/ipfs").join(filename),
        data_dir.join("kraken/ipfs").join(filename),
    ];
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|directory| directory.join(filename)));
    }
    candidates
}

fn migrate_legacy_ipfs_bin() -> Result<(), String> {
    let current = ipfs_bin();
    if current.is_file() {
        return Ok(());
    }
    let Some(legacy) = legacy_ipfs_bin_candidates()
        .into_iter()
        .find(|path| path.is_file())
    else {
        println!(
            "ℹ️ Nenhum binário IPFS legado encontrado; caminho esperado: {:?}",
            current
        );
        return Ok(());
    };

    if let Some(parent) = current.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Não foi possível criar a pasta do IPFS: {error}"))?;
    }
    fs::copy(&legacy, &current).map_err(|error| {
        format!("Não foi possível reutilizar o binário IPFS existente: {error}")
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = fs::metadata(&current)
            .map_err(|error| format!("Não foi possível verificar o binário IPFS: {error}"))?
            .permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&current, permissions).map_err(|error| {
            format!("Não foi possível tornar o binário IPFS executável: {error}")
        })?;
    }

    println!("✅ Binário IPFS existente reutilizado de {:?}", legacy);
    Ok(())
}

fn ipfs_repo() -> PathBuf {
    dirs::data_local_dir()
        .unwrap()
        .join("kraken/ipfs/groups-repo")
}

fn migrate_legacy_group_repo() -> Result<(), String> {
    let data_dir = dirs::data_local_dir().unwrap().join("takop/ipfs");
    migrate_repo_directory(&data_dir.join("repo"), &ipfs_repo(), "groups-repo")
}

/* =========================
   DOWNLOAD E EXTRAÇÃO AUTOMÁTICA
========================= */
fn download_ipfs_if_needed() -> Result<(), String> {
    let _download_guard = IPFS_DOWNLOAD_LOCK
        .lock()
        .map_err(|error| error.to_string())?;
    migrate_legacy_ipfs_bin()?;
    let bin_path = ipfs_bin();
    if bin_path.exists() {
        return Ok(()); // Já baixado!
    }

    // Production installers include Kubo under the Tauri resources directory.
    // Copy it to the per-user data directory so the existing repository and
    // daemon code can keep using a writable, user-owned path.
    if let Some(bundled_path) = std::env::var_os("KRAKEN_IPFS_BUNDLED_BIN").map(PathBuf::from) {
        if bundled_path.is_file() {
            fs::create_dir_all(bin_path.parent().unwrap()).map_err(|e| e.to_string())?;
            fs::copy(&bundled_path, &bin_path)
                .map_err(|e| format!("Não foi possível copiar o binário IPFS empacotado: {e}"))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut permissions = fs::metadata(&bin_path)
                    .map_err(|e| e.to_string())?
                    .permissions();
                permissions.set_mode(0o755);
                fs::set_permissions(&bin_path, permissions).map_err(|e| e.to_string())?;
            }
            println!("✅ Binário IPFS empacotado copiado para: {:?}", bin_path);
            return Ok(());
        }
    }

    println!(
        "📥 Binário do IPFS não encontrado. Iniciando download da versão {}...",
        IPFS_VERSION
    );
    let bin_dir = ipfs_bin_dir();
    fs::create_dir_all(&bin_dir).map_err(|e| e.to_string())?;

    // Define a URL baseada no Sistema Operacional e Arquitetura
    let url = if cfg!(target_os = "windows") {
        format!(
            "https://dist.ipfs.tech/kubo/{}/kubo_{}_windows-amd64.zip",
            IPFS_VERSION, IPFS_VERSION
        )
    } else if cfg!(target_os = "macos") {
        format!(
            "https://dist.ipfs.tech/kubo/{}/kubo_{}_darwin-amd64.tar.gz",
            IPFS_VERSION, IPFS_VERSION
        )
    } else {
        // Padrão Linux (amd64)
        format!(
            "https://dist.ipfs.tech/kubo/{}/kubo_{}_linux-amd64.tar.gz",
            IPFS_VERSION, IPFS_VERSION
        )
    };

    // Baixa o arquivo para a memória
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|error| format!("Falha ao preparar o download do IPFS: {error}"))?;
    let response = client
        .get(&url)
        .send()
        .map_err(|e| format!("Falha ao baixar IPFS de {url}: {e}"))?
        .bytes()
        .map_err(|e| format!("Falha ao ler bytes do download: {}", e))?;

    let cursor = Cursor::new(response);

    // Extrai o binário de dentro do pacote compactado oficial
    if url.ends_with(".zip") {
        let mut archive = zip::ZipArchive::new(cursor).map_err(|e| e.to_string())?;
        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            if file.name().ends_with("ipfs.exe") {
                let mut out_file = File::create(&bin_path).map_err(|e| e.to_string())?;
                io::copy(&mut file, &mut out_file).map_err(|e| e.to_string())?;
                break;
            }
        }
    } else {
        // .tar.gz (Linux / macOS)
        let tar_gz = flate2::read::GzDecoder::new(cursor);
        let mut archive = tar::Archive::new(tar_gz);
        let entries = archive.entries().map_err(|e| e.to_string())?;

        for entry in entries {
            let mut entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path().map_err(|e| e.to_string())?;
            if path.file_name().unwrap_or_default() == "ipfs" {
                entry.unpack(&bin_path).map_err(|e| e.to_string())?;

                // No Linux, precisamos dar permissão de execução ao binário extraído
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let mut perms = fs::metadata(&bin_path)
                        .map_err(|e| e.to_string())?
                        .permissions();
                    perms.set_mode(0o755); // rwxr-xr-x
                    fs::set_permissions(&bin_path, perms).map_err(|e| e.to_string())?;
                }
                break;
            }
        }
    }

    println!("✅ IPFS baixado e extraído com sucesso em: {:?}", bin_path);
    Ok(())
}

/* =========================
   INIT REPO
========================= */
fn init_repo(bin: &PathBuf, repo: &PathBuf) -> Result<(), String> {
    // A previous interrupted startup may have created the directory without
    // completing `ipfs init`. Treat that as an incomplete repo, not as a valid
    // one, so subsequent activation attempts can recover normally.
    if repo.join("config").is_file() {
        return Ok(());
    }
    fs::create_dir_all(repo).map_err(|e| e.to_string())?;

    let out = Command::new(bin)
        .args(["init", "--profile=lowpower"])
        .env("IPFS_PATH", repo)
        .output()
        .map_err(|e| e.to_string())?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    Ok(())
}

/* =========================
   START DAEMON
========================= */
fn prepare_reader_repo() -> Result<(), String> {
    migrate_legacy_reader_repo()?;
    let bin = ipfs_bin();
    let repo = reader_repo();
    init_repo(&bin, &repo)?;
    let max = format!("{}B", (collaborator_storage_gb() * BYTES_PER_GB) as u64);
    for args in [
        vec!["config", "Addresses.API", "/ip4/127.0.0.1/tcp/5002"],
        vec!["config", "Addresses.Gateway", "/ip4/127.0.0.1/tcp/8082"],
        vec!["config", "Datastore.StorageMax", &max],
    ] {
        let output = Command::new(&bin)
            .args(args)
            .env("IPFS_PATH", &repo)
            .output()
            .map_err(|error| {
                format!("Não foi possível configurar o nó separado do leitor: {error}")
            })?;
        if !output.status.success() {
            return Err(format!(
                "Não foi possível configurar o nó separado do leitor: {}",
                String::from_utf8_lossy(&output.stderr)
            ));
        }
    }
    let swarm_addrs = r#"["/ip4/0.0.0.0/tcp/4002","/ip4/0.0.0.0/udp/4002/quic-v1","/ip6/::/tcp/4002","/ip6/::/udp/4002/quic-v1"]"#;
    let output = Command::new(&bin)
        .args(["config", "--json", "Addresses.Swarm", swarm_addrs])
        .env("IPFS_PATH", &repo)
        .output()
        .map_err(|error| format!("Não foi possível configurar as portas do nó leitor: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "Não foi possível configurar as portas do nó leitor: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    Ok(())
}

fn reader_ipfs_api_is_ready() -> bool {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .ok()
        .and_then(|client| client.post("http://127.0.0.1:5002/api/v0/id").send().ok())
        .is_some_and(|response| response.status().is_success())
}

fn start_reader_ipfs_daemon() -> Result<Option<Child>, String> {
    download_ipfs_if_needed()?;
    let bin = ipfs_bin();
    let repo = reader_repo();
    prepare_reader_repo()?;
    if reader_ipfs_api_is_ready() {
        return Ok(None);
    }

    let mut child = ipfs_command(&bin)
        .arg("daemon")
        .env("IPFS_PATH", &repo)
        // Never inherit the parent console. On Windows that would open a
        // terminal window beside the desktop app for the IPFS daemon.
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Não foi possível iniciar o nó IPFS do leitor: {error}"))?;

    // First startup can include repository initialization and a binary
    // download. Keep waiting for the API instead of killing a healthy daemon
    // just because the old 20-second window elapsed.
    for _ in 0..120 {
        thread::sleep(Duration::from_millis(500));
        if reader_ipfs_api_is_ready() {
            return Ok(Some(child));
        }
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("Não foi possível verificar o nó IPFS do leitor: {error}"))?
        {
            return Err(format!(
                "O nó IPFS do leitor encerrou durante a inicialização ({status})."
            ));
        }
    }
    let _ = child.kill();
    Err("O nó IPFS do leitor não abriu a API local na porta 5002.".into())
}

fn is_safe_reader_backup_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") {
        return false;
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(address) => {
                let octets = address.octets();
                !(address.is_private()
                    || address.is_loopback()
                    || (octets[0] == 169 && octets[1] == 254)
                    || address.is_unspecified()
                    || address.is_multicast())
            }
            std::net::IpAddr::V6(address) => {
                !(address.is_loopback()
                    || address.is_unspecified()
                    || address.is_multicast()
                    || (address.segments()[0] & 0xfe00 == 0xfc00)
                    || (address.segments()[0] & 0xffc0 == 0xfe80))
            }
        };
    }
    true
}

fn pin_reader_content_blocking(cid: String, telegram_url: Option<String>) -> Result<(), String> {
    if cid.len() < 40 || cid.len() > 120 || !cid.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
        return Err("CID inválido para armazenamento colaborativo.".into());
    }
    if !reader_ipfs_api_is_ready() {
        return Err("O nó IPFS do leitor ainda não está ativo. Reinicie o Kraken após ativar a colaboração.".into());
    }

    let bin = ipfs_bin();
    let repo = reader_repo();
    let pin = Command::new(&bin)
        .args(["pin", "add", "--progress=false", &cid])
        .env("IPFS_PATH", &repo)
        .output()
        .map_err(|error| format!("Falha ao solicitar o CID ao IPFS: {error}"))?;
    if pin.status.success() {
        return Ok(());
    }
    let pin_error = String::from_utf8_lossy(&pin.stderr).trim().to_string();

    let Some(telegram_url) = telegram_url else {
        return Err(if pin_error.is_empty() {
            "CID ainda não disponível na rede IPFS.".into()
        } else {
            pin_error
        });
    };
    let parsed_url =
        reqwest::Url::parse(&telegram_url).map_err(|_| "URL de reserva inválida.".to_string())?;
    if !is_safe_reader_backup_url(&parsed_url) {
        return Err("A URL de reserva não é HTTPS pública e segura.".into());
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !is_safe_reader_backup_url(attempt.url()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|error| format!("Falha ao preparar o download de reserva: {error}"))?;
    let response = client.get(parsed_url).send().map_err(|error| {
        format!("CID indisponível no IPFS e falha ao buscar a reserva: {error}")
    })?;
    if !response.status().is_success() {
        return Err(format!("A reserva retornou HTTP {}.", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|length| length > 50_000_000)
    {
        return Err("A página excede o limite permitido de 50 MB.".into());
    }
    let bytes = response
        .bytes()
        .map_err(|error| format!("Falha ao ler a página de reserva: {error}"))?;
    if bytes.len() > 50_000_000 || detect_image_mime(&bytes).is_none() {
        return Err("A reserva não retornou uma imagem válida de até 50 MB.".into());
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temporary_file =
        std::env::temp_dir().join(format!("kraken-reader-{}-{nonce}.img", std::process::id()));
    fs::write(&temporary_file, &bytes)
        .map_err(|error| format!("Falha ao preparar a página para o IPFS: {error}"))?;
    let add = Command::new(&bin)
        .args([
            "add",
            "-Q",
            "--cid-version=1",
            "--pin=true",
            temporary_file.to_string_lossy().as_ref(),
        ])
        .env("IPFS_PATH", &repo)
        .output();
    let _ = fs::remove_file(&temporary_file);
    let add = add.map_err(|error| format!("Falha ao importar a página de reserva: {error}"))?;
    if !add.status.success() {
        return Err(format!(
            "Falha ao importar a página de reserva: {}",
            String::from_utf8_lossy(&add.stderr).trim()
        ));
    }
    let imported_cid = String::from_utf8_lossy(&add.stdout).trim().to_string();
    if imported_cid != cid {
        let _ = Command::new(&bin)
            .args(["pin", "rm", &imported_cid])
            .env("IPFS_PATH", &repo)
            .output();
        return Err(
            "A imagem de reserva não corresponde ao CID publicado; ela não foi mantida no nó."
                .into(),
        );
    }
    Ok(())
}

fn pin_group_content_blocking(items: Vec<GroupStorageItem>) -> Result<(), String> {
    if !group_storage_enabled() {
        return Err("Ative o armazenamento das scans antes de receber os capítulos.".into());
    }
    if !group_ipfs_api_is_ready() {
        return Err(
            "O nó IPFS das scans ainda não está ativo. Ative o armazenamento e tente novamente."
                .into(),
        );
    }
    let bin = ipfs_bin();
    let repo = ipfs_repo();
    for item in items {
        if item.cid.len() < 40
            || item.cid.len() > 120
            || !item.cid.bytes().all(|byte| byte.is_ascii_alphanumeric())
        {
            return Err("A transferência contém um CID inválido.".into());
        }
        let pin = Command::new(&bin)
            .args(["pin", "add", "--progress=false", &item.cid])
            .env("IPFS_PATH", &repo)
            .output()
            .map_err(|error| format!("Falha ao fixar o CID {}: {error}", item.cid))?;
        if pin.status.success() {
            continue;
        }
        let Some(telegram_url) = item.telegram_url else {
            return Err(format!(
                "Não foi possível obter o CID {} pela rede IPFS e não há URL de reserva.",
                item.cid
            ));
        };
        let parsed_url = reqwest::Url::parse(&telegram_url)
            .map_err(|_| "URL de reserva inválida.".to_string())?;
        if !is_safe_reader_backup_url(&parsed_url) {
            return Err("A URL de reserva não é HTTPS pública e segura.".into());
        }
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(45))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 5 || !is_safe_reader_backup_url(attempt.url()) {
                    attempt.stop()
                } else {
                    attempt.follow()
                }
            }))
            .build()
            .map_err(|error| format!("Falha ao preparar o download de reserva: {error}"))?;
        let response = client
            .get(parsed_url)
            .send()
            .map_err(|error| format!("Falha ao baixar a reserva do CID {}: {error}", item.cid))?;
        if !response.status().is_success() {
            return Err(format!(
                "A reserva do CID {} retornou HTTP {}.",
                item.cid,
                response.status()
            ));
        }
        if response
            .content_length()
            .is_some_and(|length| length > 50_000_000)
        {
            return Err("A página excede o limite permitido de 50 MB.".into());
        }
        let bytes = response
            .bytes()
            .map_err(|error| format!("Falha ao ler a reserva do CID {}: {error}", item.cid))?;
        if bytes.len() > 50_000_000 || detect_image_mime(&bytes).is_none() {
            return Err("A reserva não retornou uma imagem válida de até 50 MB.".into());
        }
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let temporary_file = std::env::temp_dir().join(format!(
            "kraken-group-transfer-{}-{nonce}.img",
            std::process::id()
        ));
        fs::write(&temporary_file, &bytes)
            .map_err(|error| format!("Falha ao preparar a transferência: {error}"))?;
        let add = Command::new(&bin)
            .args([
                "add",
                "-Q",
                "--cid-version=1",
                "--pin=true",
                temporary_file.to_string_lossy().as_ref(),
            ])
            .env("IPFS_PATH", &repo)
            .output();
        let _ = fs::remove_file(&temporary_file);
        let add = add.map_err(|error| format!("Falha ao importar a reserva: {error}"))?;
        if !add.status.success() {
            return Err(format!(
                "Falha ao importar a reserva: {}",
                String::from_utf8_lossy(&add.stderr).trim()
            ));
        }
        let imported_cid = String::from_utf8_lossy(&add.stdout).trim().to_string();
        if imported_cid != item.cid {
            return Err(format!("A reserva não corresponde ao CID {}.", item.cid));
        }
    }
    Ok(())
}

#[tauri::command]
async fn pin_group_content(items: Vec<GroupStorageItem>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || pin_group_content_blocking(items))
        .await
        .map_err(|error| format!("A tarefa de transferência foi interrompida: {error}"))?
}

#[tauri::command]
fn remove_group_content(cids: Vec<String>) -> Result<(), String> {
    let bin = ipfs_bin();
    let repo = ipfs_repo();
    if group_ipfs_api_is_ready() {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|error| format!("Falha ao preparar a limpeza do IPFS: {error}"))?;
        for cid in cids.iter().filter(|cid| !cid.trim().is_empty()) {
            let response = client
                .post("http://127.0.0.1:5001/api/v0/pin/rm")
                .query(&[("arg", cid.trim()), ("recursive", "true")])
                .send()
                .map_err(|error| format!("Falha ao remover o pin IPFS {cid}: {error}"))?;
            if !response.status().is_success() {
                let detail = response.text().unwrap_or_default();
                if !detail.contains("not pinned") && !detail.contains("is not pinned") {
                    return Err(format!("O IPFS não removeu o pin {cid}: {detail}"));
                }
            }
            let block = client
                .post("http://127.0.0.1:5001/api/v0/block/rm")
                .query(&[("arg", cid.trim()), ("force", "true"), ("quiet", "true")])
                .send()
                .map_err(|error| format!("Falha ao remover o bloco IPFS {cid}: {error}"))?;
            if !block.status().is_success() {
                let detail = block.text().unwrap_or_default();
                if !detail.contains("not found") && !detail.contains("block was not found") {
                    return Err(format!("O IPFS não removeu o bloco {cid}: {detail}"));
                }
            }
        }
        let gc = client
            .post("http://127.0.0.1:5001/api/v0/repo/gc")
            .send()
            .map_err(|error| format!("Falha ao iniciar o garbage collection do IPFS: {error}"))?;
        if !gc.status().is_success() {
            return Err(format!(
                "O IPFS não concluiu o garbage collection: {}",
                gc.text().unwrap_or_default()
            ));
        }
        return Ok(());
    }
    for cid in cids.into_iter().filter(|cid| !cid.trim().is_empty()) {
        let output = Command::new(&bin)
            .args(["pin", "rm", "--progress=false", cid.trim()])
            .env("IPFS_PATH", &repo)
            .output()
            .map_err(|error| format!("Falha ao remover o pin IPFS: {error}"))?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr);
            if !detail.contains("not pinned") && !detail.contains("is not pinned") {
                return Err(format!("O IPFS não removeu o pin {cid}: {detail}"));
            }
        }
    }
    let gc = Command::new(&bin)
        .args(["repo", "gc"])
        .env("IPFS_PATH", &repo)
        .output()
        .map_err(|error| format!("Falha no garbage collection do IPFS: {error}"))?;
    if !gc.status.success() {
        return Err(format!(
            "O IPFS não concluiu o garbage collection: {}",
            String::from_utf8_lossy(&gc.stderr)
        ));
    }
    Ok(())
}

#[tauri::command]
fn compact_group_storage(app: tauri::AppHandle) -> Result<bool, String> {
    if group_ipfs_has_recursive_pins()? {
        return Ok(false);
    }

    let bin = ipfs_bin();
    let repo = ipfs_repo();
    let config = fs::read(repo.join("config"))
        .map_err(|error| format!("Não foi possível preservar a identidade do nó IPFS: {error}"))?;
    let api = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())?;
    if group_ipfs_api_is_ready() {
        let _ = api.post("http://127.0.0.1:5001/api/v0/shutdown").send();
        for _ in 0..40 {
            if !group_ipfs_api_is_ready() {
                break;
            }
            thread::sleep(Duration::from_millis(250));
        }
    }
    {
        let state = app.state::<IpfsProcess>();
        let mut processes = state.0.lock().map_err(|error| error.to_string())?;
        if let Some(mut child) = processes.groups.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    let parent = repo
        .parent()
        .ok_or_else(|| "Pasta do repositório IPFS inválida.".to_string())?;
    let backup = parent.join(format!(
        "groups-repo.backup-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    fs::rename(&repo, &backup)
        .map_err(|error| format!("Não foi possível preparar a compactação do IPFS: {error}"))?;
    let rebuild = (|| {
        init_repo(&bin, &repo)?;
        fs::write(repo.join("config"), &config)
            .map_err(|error| format!("Não foi possível restaurar a identidade do IPFS: {error}"))?;
        fs::remove_dir_all(&backup).map_err(|error| {
            format!("Não foi possível finalizar a compactação do IPFS: {error}")
        })?;
        Ok::<(), String>(())
    })();
    if let Err(error) = rebuild {
        let _ = fs::remove_dir_all(&repo);
        let _ = fs::rename(&backup, &repo);
        return Err(error);
    }

    if group_storage_enabled() {
        let child = start_ipfs_daemon()?
            .ok_or_else(|| "O nó IPFS já estava ativo depois da compactação.".to_string())?;
        app.state::<IpfsProcess>()
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .groups = Some(child);
    }
    Ok(true)
}

#[tauri::command]
async fn is_reader_ipfs_running() -> bool {
    tauri::async_runtime::spawn_blocking(reader_ipfs_api_is_ready)
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn pin_reader_content(cid: String, telegram_url: Option<String>) -> Result<(), String> {
    if !storage_preferences().collaborator_storage_enabled {
        return Err("Ative o armazenamento de colaborador antes de fixar capítulos.".into());
    }
    tauri::async_runtime::spawn_blocking(move || pin_reader_content_blocking(cid, telegram_url))
        .await
        .map_err(|error| format!("A tarefa de armazenamento foi interrompida: {error}"))?
}

fn stop_ipfs_children(app: &tauri::AppHandle) {
    let state = app.state::<IpfsProcess>();
    let mut processes = state.0.lock().unwrap();
    if let Some(mut child) = processes.reader.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(mut child) = processes.groups.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn restart_ipfs_nodes(app: tauri::AppHandle) -> Result<(), String> {
    stop_ipfs_children(&app);
    if group_storage_enabled() {
        if let Some(child) = start_ipfs_daemon()? {
            app.state::<IpfsProcess>().0.lock().unwrap().groups = Some(child);
        }
    }
    if storage_preferences().collaborator_storage_enabled {
        if let Some(child) = start_reader_ipfs_daemon()? {
            app.state::<IpfsProcess>().0.lock().unwrap().reader = Some(child);
        }
    }
    Ok(())
}

#[tauri::command]
async fn restart_storage_nodes(
    app: tauri::AppHandle,
    group_storage_gb: f64,
    collaborator_storage_gb: f64,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_ipfs_storage_limit(group_storage_gb)?;
        set_collaborator_storage_limit(collaborator_storage_gb)?;
        restart_ipfs_nodes(app)
    })
    .await
    .map_err(|error| format!("Falha ao reiniciar os nós IPFS: {error}"))?
}

fn start_ipfs_daemon() -> Result<Option<Child>, String> {
    download_ipfs_if_needed()?;
    migrate_legacy_group_repo()?;

    let bin = ipfs_bin();
    let repo = ipfs_repo();
    init_repo(&bin, &repo)?;

    // The local Telegram FileStream service uses port 8080. Keep Kubo's
    // optional HTTP gateway on a separate port so it cannot prevent startup.
    for (key, value, label) in [
        ("Addresses.API", "/ip4/127.0.0.1/tcp/5001", "API"),
        ("Addresses.Gateway", "/ip4/127.0.0.1/tcp/8081", "gateway"),
    ] {
        let output = Command::new(&bin)
            .args(["config", key, value])
            .env("IPFS_PATH", &repo)
            .output()
            .map_err(|error| format!("Erro ao configurar {label} IPFS: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "Erro ao configurar {label} IPFS: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
    }

    apply_storage_limit(&bin, &repo)?;

    let api = "http://127.0.0.1:5001/api/v0/id";
    let http = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(|e| format!("Erro ao criar cliente da API IPFS: {e}"))?;

    let api_is_ready = || {
        http.post(api)
            .send()
            .map(|response| response.status().is_success())
            .unwrap_or(false)
    };

    if api_is_ready() {
        println!("🟢 IPFS já estava ativo.");
        // The app must not try to stop a daemon it did not start.
        return Ok(None);
    }

    println!("🚀 Iniciando IPFS daemon em background...");
    let mut child = ipfs_command(&bin)
        .arg("daemon")
        .env("IPFS_PATH", &repo)
        // Never inherit the parent console. On Windows that would open a
        // terminal window beside the desktop app for the IPFS daemon.
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Erro ao iniciar daemon: {e}"))?;

    for _ in 0..40 {
        thread::sleep(Duration::from_millis(500));
        if api_is_ready() {
            println!("🟢 IPFS Daemon pronto para uso!");
            return Ok(Some(child));
        }
        if let Some(status) = child
            .try_wait()
            .map_err(|e| format!("Erro ao verificar daemon IPFS: {e}"))?
        {
            return Err(format!(
                "Daemon IPFS encerrou durante a inicialização ({status}). Verifique o log acima."
            ));
        }
    }

    let _ = child.kill();
    Err("Daemon IPFS não abriu a API local na porta 5001 dentro do tempo esperado".into())
}

/* =========================
   UPLOAD COMMAND
========================= */
#[tauri::command]
async fn upload_folder_to_ipfs(
    app: tauri::AppHandle,
    folder: String,
    api_url: String,
    auth_token: String,
) -> Result<Vec<UploadedImage>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        upload_folder_to_ipfs_blocking(app, folder, api_url, auth_token)
    })
    .await
    .map_err(|error| format!("A tarefa de upload foi interrompida: {error}"))?
}

#[tauri::command]
fn remove_chapter_pages_from_ipfs(cids: Vec<String>) -> Result<(), String> {
    let bin = ipfs_bin();
    let repo = ipfs_repo();
    for cid in cids.into_iter().filter(|cid| !cid.trim().is_empty()) {
        let output = Command::new(&bin)
            .args(["pin", "rm", "--progress=false", cid.trim()])
            .env("IPFS_PATH", &repo)
            .output()
            .map_err(|error| format!("Falha ao remover o pin IPFS: {error}"))?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr);
            if !detail.contains("not pinned") && !detail.contains("is not pinned") {
                return Err(format!("O IPFS não removeu o pin {cid}: {detail}"));
            }
        }
    }
    let gc = Command::new(&bin)
        .args(["repo", "gc"])
        .env("IPFS_PATH", &repo)
        .output()
        .map_err(|error| format!("Falha no garbage collection do IPFS: {error}"))?;
    if !gc.status.success() {
        return Err(format!(
            "O IPFS não concluiu o garbage collection: {}",
            String::from_utf8_lossy(&gc.stderr)
        ));
    }
    Ok(())
}

fn upload_folder_to_ipfs_blocking(
    app: tauri::AppHandle,
    folder: String,
    api_url: String,
    auth_token: String,
) -> Result<Vec<UploadedImage>, String> {
    if !group_storage_enabled() {
        return Err("Ative o armazenamento das scans antes de publicar capítulos.".into());
    }
    let repo = ipfs_repo();
    if !repo.join("config").is_file() {
        return Err(missing_group_repo_message());
    }
    let mut result = Vec::new();
    let http = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|error| {
            format!("Não foi possível configurar o cliente HTTP do upload: {error}")
        })?;

    // 1. Coleta todas as entradas do diretório em um vetor
    let mut entries = fs::read_dir(folder)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok()) // Remove erros de leitura individuais
        .collect::<Vec<_>>();

    // Mantém o fluxo de upload existente, usando ordem natural (1, 2, 10).
    entries.sort_by_key(|entry| natural_sort_key(&entry.path()));
    let total = entries
        .iter()
        .filter(|entry| is_supported_image(&entry.path()))
        .count();

    let incoming_bytes = entries
        .iter()
        .filter(|entry| is_supported_image(&entry.path()))
        .try_fold(0_u64, |total, entry| {
            entry
                .metadata()
                .map(|metadata| total.saturating_add(metadata.len()))
                .map_err(|error| format!("Não foi possível calcular o espaço do upload: {error}"))
        })?;
    let used_bytes = repo_size_bytes(&repo)?;
    let configured_limit_gb = configured_storage_gb();
    let max_bytes = (configured_limit_gb * BYTES_PER_GB) as u64;
    if used_bytes.saturating_add(incoming_bytes) > max_bytes {
        return Err(format!(
            "Sem espaço no nó IPFS: o limite é {:.1} GB, mas já há {:.1} MB em uso e este capítulo precisa de {:.1} MB. Aumente o limite de armazenamento.",
            configured_limit_gb,
            used_bytes as f64 / 1_048_576.0,
            incoming_bytes as f64 / 1_048_576.0
        ));
    }

    // 3. Agora o loop vai seguir a sequência correta de leitura
    for entry in entries {
        let path = entry.path();
        if !is_supported_image(&path) {
            continue;
        }

        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let completed = result.len();
        emit_chapter_upload_progress(
            &app,
            ChapterUploadProgress {
                completed,
                total,
                file_name: name.clone(),
                stage: "ipfs".into(),
                error: None,
            },
        );

        let bytes =
            fs::read(&path).map_err(|error| format!("Não foi possível ler {name}: {error}"))?;
        let mime = detect_image_mime(&bytes)
            .ok_or_else(|| format!("{name} não contém uma imagem JPEG, PNG ou WebP válida."))?;
        let upload_name = telegram_upload_filename(&name, mime);

        // Use the local HTTP API exposed by the bundled daemon instead of
        // spawning `ipfs add`. This keeps the bundled IPFS fully transparent
        // to the user and avoids Windows subprocess/piped-output hangs.
        let ipfs_part = reqwest::blocking::multipart::Part::bytes(bytes.clone())
            .file_name(name.clone())
            .mime_str(mime)
            .map_err(|error| error.to_string())?;
        let ipfs_response = match http
            .post("http://127.0.0.1:5001/api/v0/add?pin=true&cid-version=1&progress=false")
            .multipart(reqwest::blocking::multipart::Form::new().part("file", ipfs_part))
            .send()
        {
            Ok(response) => response,
            Err(error) => {
                let reason =
                    format!("Falha de comunicação com o daemon IPFS ao armazenar {name}: {error}");
                emit_chapter_upload_progress(
                    &app,
                    ChapterUploadProgress {
                        completed,
                        total,
                        file_name: name,
                        stage: "failed".into(),
                        error: Some(reason.clone()),
                    },
                );
                return Err(reason);
            }
        };
        let ipfs_status = ipfs_response.status();
        let ipfs_body = match ipfs_response.text() {
            Ok(body) => body,
            Err(error) => {
                let reason =
                    format!("O IPFS retornou uma resposta inválida ao armazenar {name}: {error}");
                emit_chapter_upload_progress(
                    &app,
                    ChapterUploadProgress {
                        completed,
                        total,
                        file_name: name,
                        stage: "failed".into(),
                        error: Some(reason.clone()),
                    },
                );
                return Err(reason);
            }
        };
        let ipfs_result = ipfs_body
            .lines()
            .filter(|line| !line.trim().is_empty())
            .last()
            .and_then(|line| serde_json::from_str::<serde_json::Value>(line).ok());
        if !ipfs_status.is_success()
            || ipfs_result
                .as_ref()
                .and_then(|value| value.get("Hash"))
                .and_then(|value| value.as_str())
                .is_none()
        {
            let detail = ipfs_result
                .as_ref()
                .and_then(|value| value.get("Message").or_else(|| value.get("error")))
                .and_then(|value| value.as_str())
                .or_else(|| (!ipfs_body.trim().is_empty()).then_some(ipfs_body.trim()))
                .unwrap_or("resposta inesperada do daemon");
            let reason =
                format!("Falha no IPFS ao armazenar {name} (HTTP {ipfs_status}): {detail}");
            emit_chapter_upload_progress(
                &app,
                ChapterUploadProgress {
                    completed,
                    total,
                    file_name: name,
                    stage: "failed".into(),
                    error: Some(reason.clone()),
                },
            );
            return Err(reason);
        }
        let cid = ipfs_result
            .and_then(|value| {
                value
                    .get("Hash")
                    .and_then(|hash| hash.as_str())
                    .map(str::to_owned)
            })
            .expect("validated IPFS response must contain Hash");
        emit_chapter_upload_progress(
            &app,
            ChapterUploadProgress {
                completed,
                total,
                file_name: name.clone(),
                stage: "telegram".into(),
                error: None,
            },
        );
        let part = reqwest::blocking::multipart::Part::bytes(bytes)
            .file_name(upload_name)
            .mime_str(mime)
            .map_err(|error| error.to_string())?;
        let response = match http
            .post(format!(
                "{}/uploads/chapter-pages/telegram",
                api_url.trim_end_matches('/')
            ))
            .bearer_auth(&auth_token)
            .multipart(reqwest::blocking::multipart::Form::new().part("file", part))
            .send()
        {
            Ok(response) => response,
            Err(error) => {
                let mut causes = Vec::new();
                let mut cause = std::error::Error::source(&error);
                while let Some(source) = cause {
                    causes.push(source.to_string());
                    cause = std::error::Error::source(source);
                }
                let detail = if causes.is_empty() {
                    error.to_string()
                } else {
                    format!("{}: {}", error, causes.join(": "))
                };
                let reason = format!(
                    "Falha de comunicação com o backend local ao enviar {name} ({api_url}): {detail}. Verifique se o backend continua ativo e acessível."
                );
                emit_chapter_upload_progress(
                    &app,
                    ChapterUploadProgress {
                        completed,
                        total,
                        file_name: name,
                        stage: "failed".into(),
                        error: Some(reason.clone()),
                    },
                );
                return Err(reason);
            }
        };
        let status = response.status();
        let body: serde_json::Value = match response.json() {
            Ok(body) => body,
            Err(error) => {
                let reason =
                    format!("O backend retornou uma resposta inválida ao enviar {name}: {error}");
                emit_chapter_upload_progress(
                    &app,
                    ChapterUploadProgress {
                        completed,
                        total,
                        file_name: name,
                        stage: "failed".into(),
                        error: Some(reason.clone()),
                    },
                );
                return Err(reason);
            }
        };
        if !status.is_success() {
            let detail = body
                .get("error")
                .and_then(|value| value.as_str())
                .unwrap_or("Falha no upload de reserva do Telegram.");
            let reason =
                format!("Falha ao armazenar {name} no backend/Telegram (HTTP {status}): {detail}");
            emit_chapter_upload_progress(
                &app,
                ChapterUploadProgress {
                    completed,
                    total,
                    file_name: name,
                    stage: "failed".into(),
                    error: Some(reason.clone()),
                },
            );
            return Err(reason);
        }
        let telegram_url = match body.get("url").and_then(|value| value.as_str()) {
            Some(url) => url.to_string(),
            None => {
                let reason = format!("O backend não retornou o link do Telegram para {name}.");
                emit_chapter_upload_progress(
                    &app,
                    ChapterUploadProgress {
                        completed,
                        total,
                        file_name: name,
                        stage: "failed".into(),
                        error: Some(reason.clone()),
                    },
                );
                return Err(reason);
            }
        };

        result.push(UploadedImage {
            name,
            cid,
            telegram_url,
        });
        let uploaded_name = result
            .last()
            .map(|image| image.name.clone())
            .unwrap_or_default();
        emit_chapter_upload_progress(
            &app,
            ChapterUploadProgress {
                completed: result.len(),
                total,
                file_name: uploaded_name,
                stage: "completed".into(),
                error: None,
            },
        );
    }

    Ok(result)
}

/* =========================
   FLUXO PRINCIPAL
========================= */
/* =========================
   FLUXO PRINCIPAL
========================= */
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Keep the runtime context authoritative. This is the value consumed by
    // Tauri when it creates the GTK event loop and forwards the application ID
    // to the Wayland xdg_toplevel surface.
    let mut context = tauri::generate_context!();
    #[cfg(target_os = "linux")]
    {
        context.config_mut().app.enable_gtk_app_id = true;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(IpfsProcess(Mutex::new(IpfsChildren::default())))
        .setup(|app| {
            let handle = app.handle().clone();

            #[cfg(desktop)]
            {
                use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
                let _ = app.handle().plugin(tauri_plugin_autostart::init(
                    MacosLauncher::LaunchAgent,
                    None::<Vec<&str>>,
                ));
                // The desktop is intentionally a background/tray application.
                // Register it once so it is available after the next login on
                // Windows, Linux and macOS as well.
                let _ = app.autolaunch().enable();
            }

            if let Ok(resource_dir) = app.path().resource_dir() {
                let filename = if cfg!(target_os = "windows") {
                    "ipfs.exe"
                } else {
                    "ipfs"
                };
                let bundled_path = resource_dir.join("resources/ipfs").join(filename);
                if bundled_path.is_file() {
                    std::env::set_var("KRAKEN_IPFS_BUNDLED_BIN", bundled_path);
                }
            }

            // Define the Linux task/window icon at runtime as well. This avoids
            // the desktop environment falling back to the generic Wry/Tauri icon.
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(tauri::image::Image::new(
                    include_bytes!("../icons/window-icon.rgba"),
                    128,
                    128,
                ))?;
                window.show()?;
                window.set_focus()?;
            }

            // 1. Criamos os itens do menu da bandeja
            let show_menu_item = tauri::menu::MenuItem::with_id(
                app,
                "show",
                "Abrir Kraken Desktop",
                true,
                None::<&str>,
            )
            .unwrap();
            let quit_menu_item = tauri::menu::MenuItem::with_id(
                app,
                "quit",
                "Sair do Kraken Desktop",
                true,
                None::<&str>,
            )
            .unwrap();

            // Colocamos "Abrir" primeiro e depois o "Sair" com uma linha separadora entre eles
            let menu = tauri::menu::Menu::with_items(
                app,
                &[
                    &show_menu_item,
                    &tauri::menu::PredefinedMenuItem::separator(app).unwrap(),
                    &quit_menu_item,
                ],
            )
            .unwrap();

            // Use the branded tray asset explicitly. The default window icon can
            // resolve to the platform fallback (the old generic Tauri mark).
            let tray_icon =
                tauri::image::Image::new(include_bytes!("../icons/tray-icon.rgba"), 32, 32);
            let _tray = tauri::tray::TrayIconBuilder::new()
                .icon(tray_icon)
                .menu(&menu)
                .on_menu_event(|app_handle, event| {
                    match event.id.as_ref() {
                        "show" => {
                            // Garante a abertura via clique direito -> Abrir Kraken Desktop
                            if let Some(window) = app_handle.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                        "quit" => {
                            // Se clicou em "Sair", limpa o IPFS e fecha tudo
                            let app_state = app_handle.state::<IpfsProcess>();
                            let mut process_guard = app_state.0.lock().unwrap();
                            if let Some(mut child) = process_guard.reader.take() {
                                println!("🛑 Finalizando nó IPFS do leitor...");
                                let _ = child.kill();
                            }
                            if let Some(mut child) = process_guard.groups.take() {
                                println!("🛑 Finalizando daemon do IPFS definitivamente...");
                                let _ = child.kill();
                            }
                            app_handle.exit(0);
                        }
                        _ => {}
                    }
                })
                .build(app)
                .unwrap();

            // Inicia o IPFS em outra thread normalmente
            thread::spawn(move || {
                let preferences = storage_preferences();
                if preferences.group_storage_enabled {
                    match start_ipfs_daemon() {
                        Ok(Some(child)) => {
                            let app_state = handle.state::<IpfsProcess>();
                            let mut process_guard = app_state.0.lock().unwrap();
                            process_guard.groups = Some(child);
                        }
                        Ok(None) => {}
                        Err(e) => eprintln!("❌ Falha ao iniciar armazenamento das scans: {}", e),
                    }
                }
                if preferences.collaborator_storage_enabled {
                    match start_reader_ipfs_daemon() {
                        Ok(Some(child)) => {
                            let app_state = handle.state::<IpfsProcess>();
                            let mut process_guard = app_state.0.lock().unwrap();
                            process_guard.reader = Some(child);
                        }
                        Ok(None) => {}
                        Err(e) => eprintln!(
                            "❌ Falha ao iniciar armazenamento do leitor colaborador: {}",
                            e
                        ),
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            upload_folder_to_ipfs,
            remove_chapter_pages_from_ipfs,
            pin_group_content,
            remove_group_content,
            compact_group_storage,
            inspect_manga_folder,
            get_ipfs_storage_status,
            get_storage_paths,
            set_ipfs_storage_limit,
            set_group_storage_enabled,
            set_reader_collaboration_enabled,
            get_reader_storage_status,
            set_collaborator_storage_limit,
            is_reader_ipfs_running,
            pin_reader_content,
            restart_storage_nodes
        ])
        .build(context)
        .expect("Erro ao buildar aplicação tauri")
        .run(|app_handle, event| match event {
            RunEvent::WindowEvent {
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } => {
                api.prevent_close();
                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.hide();
                    println!("🥷 Janela ocultada. Nó IPFS continua ativo em background.");
                }
            }
            _ => {}
        });
}

// use serde::Serialize;
// use std::{
//     fs,
//     process::{Command, Stdio},
//     thread,
//     time::Duration,
// };

// #[derive(Serialize)]
// struct UploadedImage {
//     name: String,
//     cid: String,
// }

// /* =========================
//    IPFS CORE HELPERS
// ========================= */
// fn run_ipfs(args: &[&str]) -> Result<String, String> {
//     let output = Command::new("ipfs")
//         .args(args)
//         .output()
//         .map_err(|e| format!("erro executando ipfs: {e}"))?;

//     if !output.status.success() {
//         return Err(String::from_utf8_lossy(&output.stderr).to_string());
//     }

//     Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
// }

// /* =========================
//    DAEMON CONTROL
// ========================= */
// fn ensure_ipfs_daemon() -> Result<(), String> {
//     // tenta detectar se API está viva
//     let check = Command::new("ipfs").args(["id"]).output();

//     if check.is_ok() && check.unwrap().status.success() {
//         println!("🟢 IPFS daemon já está rodando");
//         return Ok(());
//     }

//     println!("🚀 iniciando IPFS daemon...");

//     Command::new("ipfs")
//         .arg("daemon")
//         .stdout(Stdio::null())
//         .stderr(Stdio::null())
//         .spawn()
//         .map_err(|e| format!("erro ao iniciar daemon: {e}"))?;

//     // espera daemon subir (simples e robusto)
//     for _ in 0..10 {
//         thread::sleep(Duration::from_millis(800));

//         let test = Command::new("ipfs").args(["id"]).output();

//         if let Ok(out) = test {
//             if out.status.success() {
//                 println!("🟢 IPFS daemon pronto");
//                 return Ok(());
//             }
//         }
//     }

//     Err("IPFS daemon não iniciou corretamente".into())
// }

// /* =========================
//    UPLOAD
// ========================= */
// #[tauri::command]
// fn upload_folder_to_ipfs(folder: String) -> Result<Vec<UploadedImage>, String> {
//     ensure_ipfs_daemon()?;

//     let mut result = Vec::new();

//     let entries = fs::read_dir(&folder).map_err(|e| format!("erro lendo pasta: {e}"))?;

//     for entry in entries {
//         let path = entry.map_err(|e| e.to_string())?.path();

//         if !path.is_file() {
//             continue;
//         }

//         let ext = path
//             .extension()
//             .unwrap_or_default()
//             .to_string_lossy()
//             .to_lowercase();

//         if !["png", "jpg", "jpeg", "webp"].contains(&ext.as_str()) {
//             continue;
//         }

//         let path_str = path.to_str().ok_or("caminho inválido (UTF-8)")?;

//         println!("📤 enviando: {}", path.display());

//         // 1. upload + pin embutido
//         let cid = run_ipfs(&[
//             "add",
//             "-Q",
//             "--raw-leaves",
//             "--cid-version=1",
//             "--pin=true",
//             path_str,
//         ])?;

//         println!("✅ CID: {}", cid);

//         // 2. garante pin explícito (segurança extra)
//         run_ipfs(&["pin", "add", &cid])?;

//         result.push(UploadedImage {
//             name: path.file_name().unwrap().to_string_lossy().to_string(),
//             cid,
//         });
//     }

//     Ok(result)
// }

// /* =========================
//    TAURI ENTRY
// ========================= */
// #[cfg_attr(mobile, tauri::mobile_entry_point)]
// pub fn run() {
//     tauri::Builder::default()
//         .invoke_handler(tauri::generate_handler![upload_folder_to_ipfs])
//         .run(tauri::generate_context!())
//         .expect("erro iniciando aplicação");
// }
