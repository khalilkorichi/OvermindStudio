use chrono::Utc;
use directories::ProjectDirs;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

use super::dpapi;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClientRecord {
    pub id: String,
    pub name: String,
    pub code: String,
    pub root_path: String,
    #[serde(default)]
    pub logo_path: String,
    pub created_at: String,
    pub last_accessed: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavoriteRecord {
    pub id: String,
    pub title: String,
    pub path: String,
    #[serde(rename = "type")]
    pub item_type: String, // "folder" | "file"
    #[serde(default)]
    pub client_name: String,
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentRecord {
    #[serde(rename = "type")]
    pub item_type: String, // "client" | "month" | "project" | "folder" | "file"
    pub title: String,
    pub path: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewMeta {
    pub status: String, // "pending" | "revision" | "rejected" | "approved"
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub history: Vec<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRecord {
    pub id: String,
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_name: String,
    pub title: String,
    #[serde(default)]
    pub due_date: String, // YYYY-MM-DD
    pub status: String,   // "todo" | "in_progress" | "done"
    #[serde(default = "default_medium")]
    pub priority: String, // "low" | "medium" | "high"
    #[serde(default)]
    pub notes: String,
    pub created_at: String,
}

fn default_medium() -> String {
    "medium".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimeEntryRecord {
    pub id: String,
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_name: String,
    #[serde(default)]
    pub project: String,
    pub started_at: String,
    pub ended_at: String,
    pub duration_seconds: u64,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrganizerRule {
    pub id: String,
    pub pattern: String,
    pub match_type: String, // "contains" | "ext" | "regex"
    pub target_category: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default)]
    pub master_clients_path: String,
    #[serde(default)]
    pub default_template_path: String,
    #[serde(default)]
    pub gemini_api_key_encrypted: String,
    #[serde(default = "default_gemini_model")]
    pub gemini_model: String,
    #[serde(default = "default_theme")]
    pub theme: String, // "dark" | "light" | "system"
    #[serde(default = "default_accent")]
    pub accent_color: String, // "indigo" | "blue" | "emerald" | "violet" | "rose" | "amber"
    #[serde(default = "default_ui_scale")]
    pub ui_scale: String, // "compact" | "normal" | "comfortable"
    #[serde(default = "default_true")]
    pub safe_delete_default: bool,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default = "default_true")]
    pub auto_backup_before_update: bool,
    #[serde(default = "default_update_repo")]
    pub update_repo: String, // Built-in default: khalilkorichi/OvermindStudio
    #[serde(default)]
    pub github_token_encrypted: String,
    #[serde(default)]
    pub last_update_check: String,
    #[serde(default = "default_language")]
    pub language: String, // "ar" | "en"
    #[serde(default)]
    pub onboarding_completed: bool,
    #[serde(default = "default_backup_schedule")]
    pub backup_schedule: String, // "off" | "daily" | "weekly"
    #[serde(default)]
    pub backup_external_dir: String,
    #[serde(default)]
    pub last_scheduled_backup: String,
    #[serde(default)]
    pub last_seen_version: String,
}

fn default_language() -> String {
    "ar".to_string()
}

fn default_backup_schedule() -> String {
    "off".to_string()
}

fn default_gemini_model() -> String {
    "gemini-2.5-flash".to_string()
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_accent() -> String {
    "indigo".to_string()
}

fn default_ui_scale() -> String {
    "normal".to_string()
}

fn default_true() -> bool {
    true
}

pub fn default_update_repo() -> String {
    super::updater::OFFICIAL_UPDATE_REPO.to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            master_clients_path: String::new(),
            default_template_path: String::new(),
            gemini_api_key_encrypted: String::new(),
            gemini_model: default_gemini_model(),
            theme: default_theme(),
            accent_color: default_accent(),
            ui_scale: default_ui_scale(),
            safe_delete_default: true,
            auto_check_updates: true,
            auto_backup_before_update: true,
            update_repo: default_update_repo(),
            github_token_encrypted: String::new(),
            last_update_check: String::new(),
            language: default_language(),
            onboarding_completed: false,
            backup_schedule: default_backup_schedule(),
            backup_external_dir: String::new(),
            last_scheduled_backup: String::new(),
            last_seen_version: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicSettings {
    pub master_clients_path: String,
    pub default_template_path: String,
    pub has_gemini_api_key: bool,
    pub gemini_api_key_masked: String,
    pub gemini_model: String,
    pub theme: String,
    pub accent_color: String,
    pub ui_scale: String,
    pub safe_delete_default: bool,
    pub auto_check_updates: bool,
    pub auto_backup_before_update: bool,
    pub update_repo: String,
    pub has_github_token: bool,
    pub github_token_masked: String,
    pub last_update_check: String,
    pub language: String,
    pub onboarding_completed: bool,
    pub backup_schedule: String,
    pub backup_external_dir: String,
    pub last_scheduled_backup: String,
    pub last_seen_version: String,
    pub data_dir: String,
    pub app_version: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct SettingsPatch {
    pub master_clients_path: Option<String>,
    pub default_template_path: Option<String>,
    pub gemini_api_key: Option<String>,
    pub clear_gemini_api_key: Option<bool>,
    pub gemini_model: Option<String>,
    pub theme: Option<String>,
    pub accent_color: Option<String>,
    pub ui_scale: Option<String>,
    pub safe_delete_default: Option<bool>,
    pub auto_check_updates: Option<bool>,
    pub auto_backup_before_update: Option<bool>,
    pub update_repo: Option<String>,
    pub github_token: Option<String>,
    pub clear_github_token: Option<bool>,
    pub last_update_check: Option<String>,
    pub language: Option<String>,
    pub onboarding_completed: Option<bool>,
    pub backup_schedule: Option<String>,
    pub backup_external_dir: Option<String>,
    pub last_scheduled_backup: Option<String>,
    pub last_seen_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DataStats {
    pub clients_count: usize,
    pub favorites_count: usize,
    pub recents_count: usize,
    pub tags_count: usize,
    pub data_dir: String,
    pub db_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppData {
    #[serde(default)]
    pub clients: Vec<ClientRecord>,
    #[serde(default)]
    pub favorites: Vec<FavoriteRecord>,
    #[serde(default)]
    pub recents: Vec<RecentRecord>,
    #[serde(default)]
    pub design_tags: HashMap<String, String>,
    #[serde(default)]
    pub review_notes: HashMap<String, ReviewMeta>,
    #[serde(default)]
    pub tasks: Vec<TaskRecord>,
    #[serde(default)]
    pub time_entries: Vec<TimeEntryRecord>,
    #[serde(default)]
    pub custom_rules: Vec<OrganizerRule>,
    #[serde(default)]
    pub settings: AppSettings,
}

pub struct AppStore {
    base_dir: PathBuf,
    data_path: PathBuf,
    templates_dir: PathBuf,
    backups_dir: PathBuf,
    undo_sessions_dir: PathBuf,
    data: RwLock<AppData>,
}

pub fn normalize_path_key(path: &str) -> String {
    let cleaned = path.replace('/', "\\").trim_end_matches('\\').to_string();
    cleaned.to_lowercase()
}

pub fn clean_windows_path(path: &str) -> String {
    let trimmed = path.trim();
    if trimmed.len() == 3 && trimmed.ends_with(":\\") {
        return trimmed.to_string();
    }
    trimmed.replace('/', "\\").trim_end_matches('\\').to_string()
}

fn mask_secret(plain: &str) -> String {
    if plain.len() > 8 {
        format!("{}••••••{}", &plain[..4], &plain[plain.len() - 4..])
    } else if !plain.is_empty() {
        "••••••••".to_string()
    } else {
        String::new()
    }
}

fn replace_path_prefix(path: &str, old_root: &str, new_root: &str) -> Option<String> {
    let norm_path = clean_windows_path(path);
    let norm_old = clean_windows_path(old_root);
    let norm_new = clean_windows_path(new_root);

    let lower_path = norm_path.to_lowercase();
    let lower_old = norm_old.to_lowercase();

    if lower_path == lower_old {
        return Some(norm_new);
    }
    let old_prefix = format!("{}\\", lower_old);
    if lower_path.starts_with(&old_prefix) {
        let suffix = &norm_path[norm_old.len()..];
        return Some(format!("{}{}", norm_new, suffix));
    }
    None
}

impl AppStore {
    pub fn new() -> Result<Self, String> {
        let base_dir = ProjectDirs::from("com", "OvermindStudios", "OvermindStudio")
            .map(|p| p.data_dir().to_path_buf())
            .unwrap_or_else(|| PathBuf::from("data"));

        fs::create_dir_all(&base_dir)
            .map_err(|e| format!("Failed to create app data directory: {e}"))?;

        let templates_dir = base_dir.join("templates");
        fs::create_dir_all(&templates_dir)
            .map_err(|e| format!("Failed to create templates directory: {e}"))?;

        let backups_dir = base_dir.join("backups");
        fs::create_dir_all(&backups_dir)
            .map_err(|e| format!("Failed to create backups directory: {e}"))?;

        let undo_sessions_dir = base_dir.join("undo_sessions");
        fs::create_dir_all(&undo_sessions_dir)
            .map_err(|e| format!("Failed to create undo_sessions directory: {e}"))?;

        let data_path = base_dir.join("app_data.json");

        let mut data = if data_path.exists() {
            let content = fs::read_to_string(&data_path).unwrap_or_default();
            serde_json::from_str::<AppData>(&content).unwrap_or_default()
        } else {
            let empty = AppData::default();
            Self::write_atomic(&data_path, &empty)?;
            empty
        };

        // Ensure official repository is automatically configured if empty
        if data.settings.update_repo.trim().is_empty() {
            data.settings.update_repo = default_update_repo();
            let _ = Self::write_atomic(&data_path, &data);
        }
        // Existing users with clients or configured paths skip first-run onboarding automatically
        if !data.settings.onboarding_completed
            && (!data.clients.is_empty() || !data.settings.master_clients_path.trim().is_empty())
        {
            data.settings.onboarding_completed = true;
            let _ = Self::write_atomic(&data_path, &data);
        }

        Ok(Self {
            base_dir,
            data_path,
            templates_dir,
            backups_dir,
            undo_sessions_dir,
            data: RwLock::new(data),
        })
    }

    pub fn base_dir(&self) -> &Path {
        &self.base_dir
    }

    pub fn data_path(&self) -> &Path {
        &self.data_path
    }

    pub fn templates_dir(&self) -> &Path {
        &self.templates_dir
    }

    pub fn backups_dir(&self) -> &Path {
        &self.backups_dir
    }

    pub fn undo_sessions_dir(&self) -> &Path {
        &self.undo_sessions_dir
    }

    pub fn sync_moved_file_paths(&self, moves: &[(String, String)]) -> Result<usize, String> {
        if moves.is_empty() {
            return Ok(0);
        }
        let mut map = HashMap::<String, String>::with_capacity(moves.len());
        for (old_p, new_p) in moves {
            map.insert(normalize_path_key(old_p), clean_windows_path(new_p));
        }

        let mut data = self.data.write();
        let mut updated = 0usize;

        for f in &mut data.favorites {
            let k = normalize_path_key(&f.path);
            if let Some(new_p) = map.get(&k) {
                f.path = new_p.clone();
                if let Some(fname) = Path::new(new_p).file_name().and_then(|n| n.to_str()) {
                    f.title = fname.to_string();
                }
                updated += 1;
            }
        }

        for r in &mut data.recents {
            let k = normalize_path_key(&r.path);
            if let Some(new_p) = map.get(&k) {
                r.path = new_p.clone();
                updated += 1;
            }
        }

        let old_tags = std::mem::take(&mut data.design_tags);
        for (k, v) in old_tags {
            if let Some(new_p) = map.get(&k) {
                data.design_tags.insert(normalize_path_key(new_p), v);
                updated += 1;
            } else {
                data.design_tags.insert(k, v);
            }
        }

        if updated > 0 {
            self.save_locked(&data)?;
        }
        Ok(updated)
    }

    pub fn reload_from_disk(&self) -> Result<(), String> {
        let content = fs::read_to_string(&self.data_path)
            .map_err(|e| format!("فشل قراءة قاعدة البيانات: {e}"))?;
        let parsed = serde_json::from_str::<AppData>(&content)
            .map_err(|e| format!("تنسيق قاعدة البيانات تالف: {e}"))?;
        *self.data.write() = parsed;
        Ok(())
    }

    pub fn get_stats(&self) -> DataStats {
        let d = self.data.read();
        let db_size_bytes = fs::metadata(&self.data_path).map(|m| m.len()).unwrap_or(0);
        DataStats {
            clients_count: d.clients.len(),
            favorites_count: d.favorites.len(),
            recents_count: d.recents.len(),
            tags_count: d.design_tags.len(),
            data_dir: self.base_dir.to_string_lossy().to_string(),
            db_size_bytes,
        }
    }

    fn write_atomic(path: &Path, data: &AppData) -> Result<(), String> {
        let json = serde_json::to_string_pretty(data)
            .map_err(|e| format!("Serialization error: {e}"))?;
        let tmp_path = path.with_extension("json.tmp");
        fs::write(&tmp_path, json).map_err(|e| format!("Failed writing temp data file: {e}"))?;
        fs::rename(&tmp_path, path).map_err(|e| format!("Failed committing data file: {e}"))?;
        Ok(())
    }

    fn save_locked(&self, data: &AppData) -> Result<(), String> {
        Self::write_atomic(&self.data_path, data)
    }

    pub fn list_clients(&self) -> Vec<ClientRecord> {
        self.data.read().clients.clone()
    }

    pub fn add_client(
        &self,
        name: String,
        code: String,
        root_path: String,
        logo_path: String,
    ) -> Result<ClientRecord, String> {
        let clean_root = clean_windows_path(&root_path);
        let key = normalize_path_key(&clean_root);
        let mut data = self.data.write();

        if data
            .clients
            .iter()
            .any(|c| normalize_path_key(&c.root_path) == key)
        {
            return Err("هذا المجلد مسجل بالفعل كعميل".to_string());
        }

        let now = Utc::now().to_rfc3339();
        let client = ClientRecord {
            id: Uuid::new_v4().to_string()[..8].to_string(),
            name: name.trim().to_string(),
            code: code.trim().to_uppercase(),
            root_path: clean_root.clone(),
            logo_path: clean_windows_path(&logo_path),
            created_at: now.clone(),
            last_accessed: now.clone(),
        };

        data.clients.push(client.clone());
        Self::push_recent_locked(&mut data, "client", &client.name, &clean_root);
        self.save_locked(&data)?;
        Ok(client)
    }

    pub fn remove_client(&self, client_id: &str) -> Result<Option<ClientRecord>, String> {
        let mut data = self.data.write();
        let pos = data.clients.iter().position(|c| c.id == client_id);
        let removed = pos.map(|i| data.clients.remove(i));
        if removed.is_some() {
            self.save_locked(&data)?;
        }
        Ok(removed)
    }

    pub fn touch_client(&self, client_id: &str) {
        let mut data = self.data.write();
        if let Some(c) = data.clients.iter_mut().find(|c| c.id == client_id) {
            c.last_accessed = Utc::now().to_rfc3339();
            let _ = self.save_locked(&data);
        }
    }

    pub fn list_favorites(&self) -> Vec<FavoriteRecord> {
        self.data.read().favorites.clone()
    }

    pub fn add_favorite(
        &self,
        title: String,
        path: String,
        item_type: String,
        client_name: String,
    ) -> Result<FavoriteRecord, String> {
        let clean = clean_windows_path(&path);
        let key = normalize_path_key(&clean);
        let mut data = self.data.write();

        if let Some(existing) = data
            .favorites
            .iter()
            .find(|f| normalize_path_key(&f.path) == key)
        {
            return Ok(existing.clone());
        }

        let fav = FavoriteRecord {
            id: Uuid::new_v4().to_string()[..8].to_string(),
            title: title.trim().to_string(),
            path: clean.clone(),
            item_type,
            client_name,
            added_at: Utc::now().to_rfc3339(),
        };
        data.favorites.insert(0, fav.clone());
        self.save_locked(&data)?;
        Ok(fav)
    }

    pub fn remove_favorite(&self, fav_id: &str) -> Result<Option<FavoriteRecord>, String> {
        let mut data = self.data.write();
        let pos = data.favorites.iter().position(|f| f.id == fav_id);
        let removed = pos.map(|i| data.favorites.remove(i));
        if removed.is_some() {
            self.save_locked(&data)?;
        }
        Ok(removed)
    }

    pub fn list_recents(&self) -> Vec<RecentRecord> {
        self.data.read().recents.clone()
    }

    fn push_recent_locked(data: &mut AppData, item_type: &str, title: &str, path: &str) {
        let clean = clean_windows_path(path);
        let key = normalize_path_key(&clean);
        data.recents
            .retain(|r| normalize_path_key(&r.path) != key);
        data.recents.insert(
            0,
            RecentRecord {
                item_type: item_type.to_string(),
                title: title.to_string(),
                path: clean,
                timestamp: Utc::now().to_rfc3339(),
            },
        );
        if data.recents.len() > 50 {
            data.recents.truncate(50);
        }
    }

    pub fn add_recent(&self, item_type: &str, title: &str, path: &str) -> Result<(), String> {
        let mut data = self.data.write();
        Self::push_recent_locked(&mut data, item_type, title, path);
        self.save_locked(&data)
    }

    pub fn clear_recents(&self) -> Result<(), String> {
        let mut data = self.data.write();
        data.recents.clear();
        self.save_locked(&data)
    }

    pub fn get_design_tag(&self, filepath: &str) -> Option<String> {
        let key = normalize_path_key(filepath);
        self.data.read().design_tags.get(&key).cloned()
    }

    pub fn set_design_tag(&self, filepath: &str, tag: Option<String>) -> Result<(), String> {
        let key = normalize_path_key(filepath);
        let mut data = self.data.write();
        match tag {
            Some(t) if !t.trim().is_empty() => {
                data.design_tags.insert(key, t.trim().to_string());
            }
            _ => {
                data.design_tags.remove(&key);
            }
        }
        self.save_locked(&data)
    }

    pub fn transfer_design_tag(&self, old_path: &str, new_path: &str) -> Result<(), String> {
        let old_key = normalize_path_key(old_path);
        let new_key = normalize_path_key(new_path);
        let mut data = self.data.write();
        if let Some(tag) = data.design_tags.remove(&old_key) {
            data.design_tags.insert(new_key, tag);
            self.save_locked(&data)?;
        }
        Ok(())
    }

    pub fn sync_renamed_path(
        &self,
        old_path: &str,
        new_path: &str,
        new_name: &str,
    ) -> Result<usize, String> {
        let mut data = self.data.write();
        let mut updated = 0usize;

        for c in &mut data.clients {
            if let Some(replaced) = replace_path_prefix(&c.root_path, old_path, new_path) {
                if normalize_path_key(&c.root_path) == normalize_path_key(old_path) {
                    c.name = new_name.to_string();
                }
                c.root_path = replaced;
                updated += 1;
            }
            if !c.logo_path.is_empty() {
                if let Some(replaced) = replace_path_prefix(&c.logo_path, old_path, new_path) {
                    c.logo_path = replaced;
                }
            }
        }

        for f in &mut data.favorites {
            if let Some(replaced) = replace_path_prefix(&f.path, old_path, new_path) {
                if normalize_path_key(&f.path) == normalize_path_key(old_path) {
                    f.title = new_name.to_string();
                }
                f.path = replaced;
                updated += 1;
            }
        }

        for r in &mut data.recents {
            if let Some(replaced) = replace_path_prefix(&r.path, old_path, new_path) {
                if normalize_path_key(&r.path) == normalize_path_key(old_path) {
                    r.title = new_name.to_string();
                }
                r.path = replaced;
                updated += 1;
            }
        }

        let old_tags = std::mem::take(&mut data.design_tags);
        for (k, v) in old_tags {
            if let Some(replaced) = replace_path_prefix(&k, old_path, new_path) {
                data.design_tags.insert(normalize_path_key(&replaced), v);
                updated += 1;
            } else {
                data.design_tags.insert(k, v);
            }
        }

        if updated > 0 {
            self.save_locked(&data)?;
        }
        Ok(updated)
    }

    pub fn get_public_settings(&self) -> PublicSettings {
        let s = &self.data.read().settings;
        let plain_key = dpapi::unprotect_secret(&s.gemini_api_key_encrypted).unwrap_or_default();
        let plain_gh = dpapi::unprotect_secret(&s.github_token_encrypted).unwrap_or_default();

        PublicSettings {
            master_clients_path: s.master_clients_path.clone(),
            default_template_path: s.default_template_path.clone(),
            has_gemini_api_key: !plain_key.is_empty(),
            gemini_api_key_masked: mask_secret(&plain_key),
            gemini_model: s.gemini_model.clone(),
            theme: s.theme.clone(),
            accent_color: s.accent_color.clone(),
            ui_scale: s.ui_scale.clone(),
            safe_delete_default: s.safe_delete_default,
            auto_check_updates: s.auto_check_updates,
            auto_backup_before_update: s.auto_backup_before_update,
            update_repo: s.update_repo.clone(),
            has_github_token: !plain_gh.is_empty(),
            github_token_masked: mask_secret(&plain_gh),
            last_update_check: s.last_update_check.clone(),
            language: s.language.clone(),
            onboarding_completed: s.onboarding_completed,
            backup_schedule: s.backup_schedule.clone(),
            backup_external_dir: s.backup_external_dir.clone(),
            last_scheduled_backup: s.last_scheduled_backup.clone(),
            last_seen_version: s.last_seen_version.clone(),
            data_dir: self.base_dir.to_string_lossy().to_string(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
        }
    }

    pub fn get_backup_schedule_config(&self) -> (String, String, String) {
        let s = &self.data.read().settings;
        (
            s.backup_schedule.clone(),
            s.backup_external_dir.clone(),
            s.last_scheduled_backup.clone(),
        )
    }

    pub fn get_review_meta(&self, filepath: &str) -> Option<ReviewMeta> {
        let key = normalize_path_key(filepath);
        self.data.read().review_notes.get(&key).cloned()
    }

    pub fn set_review_meta(
        &self,
        filepath: &str,
        status: String,
        note: String,
    ) -> Result<ReviewMeta, String> {
        let key = normalize_path_key(filepath);
        let mut data = self.data.write();
        let now = Utc::now().to_rfc3339();
        let entry = data.review_notes.entry(key).or_insert_with(|| ReviewMeta {
            status: "pending".to_string(),
            note: String::new(),
            version: 1,
            history: Vec::new(),
            updated_at: now.clone(),
        });
        if status == "revision" && entry.status != "revision" {
            entry.version = entry.version.saturating_add(1);
        }
        entry.status = status.clone();
        entry.note = note.trim().to_string();
        entry.updated_at = now.clone();
        if !entry.note.is_empty() {
            entry.history.push(format!("[v{} - {}] {}", entry.version, status, entry.note));
            if entry.history.len() > 20 {
                let excess = entry.history.len() - 20;
                entry.history.drain(0..excess);
            }
        }
        let cloned = entry.clone();
        self.save_locked(&data)?;
        Ok(cloned)
    }

    pub fn transfer_review_meta(&self, old_path: &str, new_path: &str) -> Result<(), String> {
        let old_key = normalize_path_key(old_path);
        let new_key = normalize_path_key(new_path);
        let mut data = self.data.write();
        if let Some(meta) = data.review_notes.remove(&old_key) {
            data.review_notes.insert(new_key, meta);
            self.save_locked(&data)?;
        }
        Ok(())
    }

    pub fn list_tasks(&self) -> Vec<TaskRecord> {
        self.data.read().tasks.clone()
    }

    pub fn upsert_task(&self, mut task: TaskRecord) -> Result<TaskRecord, String> {
        let mut data = self.data.write();
        if task.id.trim().is_empty() {
            task.id = Uuid::new_v4().to_string()[..8].to_string();
            task.created_at = Utc::now().to_rfc3339();
            data.tasks.insert(0, task.clone());
        } else if let Some(existing) = data.tasks.iter_mut().find(|t| t.id == task.id) {
            *existing = task.clone();
        } else {
            if task.created_at.is_empty() {
                task.created_at = Utc::now().to_rfc3339();
            }
            data.tasks.insert(0, task.clone());
        }
        self.save_locked(&data)?;
        Ok(task)
    }

    pub fn delete_task(&self, task_id: &str) -> Result<(), String> {
        let mut data = self.data.write();
        data.tasks.retain(|t| t.id != task_id);
        self.save_locked(&data)
    }

    pub fn list_time_entries(&self) -> Vec<TimeEntryRecord> {
        self.data.read().time_entries.clone()
    }

    pub fn add_time_entry(&self, mut entry: TimeEntryRecord) -> Result<TimeEntryRecord, String> {
        let mut data = self.data.write();
        if entry.id.trim().is_empty() {
            entry.id = Uuid::new_v4().to_string()[..8].to_string();
        }
        data.time_entries.insert(0, entry.clone());
        self.save_locked(&data)?;
        Ok(entry)
    }

    pub fn delete_time_entry(&self, entry_id: &str) -> Result<(), String> {
        let mut data = self.data.write();
        data.time_entries.retain(|e| e.id != entry_id);
        self.save_locked(&data)
    }

    pub fn list_custom_rules(&self) -> Vec<OrganizerRule> {
        self.data.read().custom_rules.clone()
    }

    pub fn save_custom_rules(&self, rules: Vec<OrganizerRule>) -> Result<Vec<OrganizerRule>, String> {
        let mut data = self.data.write();
        data.custom_rules = rules.clone();
        self.save_locked(&data)?;
        Ok(rules)
    }

    pub fn get_gemini_credentials(&self) -> (String, String) {
        let s = &self.data.read().settings;
        let key = dpapi::unprotect_secret(&s.gemini_api_key_encrypted).unwrap_or_default();
        (key, s.gemini_model.clone())
    }

    pub fn get_update_credentials(&self) -> (String, String, bool) {
        let s = &self.data.read().settings;
        let token = dpapi::unprotect_secret(&s.github_token_encrypted).unwrap_or_default();
        (
            s.update_repo.trim().to_string(),
            token,
            s.auto_backup_before_update,
        )
    }

    pub fn apply_settings_patch(&self, patch: SettingsPatch) -> Result<PublicSettings, String> {
        {
            let mut data = self.data.write();
            let s = &mut data.settings;

            if let Some(p) = patch.master_clients_path {
                s.master_clients_path = clean_windows_path(&p);
            }
            if let Some(p) = patch.default_template_path {
                s.default_template_path = clean_windows_path(&p);
            }
            if patch.clear_gemini_api_key.unwrap_or(false) {
                s.gemini_api_key_encrypted.clear();
            } else if let Some(k) = patch.gemini_api_key {
                let trimmed = k.trim();
                if !trimmed.is_empty() {
                    s.gemini_api_key_encrypted = dpapi::protect_secret(trimmed)?;
                }
            }
            if let Some(m) = patch.gemini_model {
                if !m.trim().is_empty() {
                    s.gemini_model = m.trim().to_string();
                }
            }
            if let Some(t) = patch.theme {
                s.theme = t;
            }
            if let Some(a) = patch.accent_color {
                s.accent_color = a;
            }
            if let Some(sc) = patch.ui_scale {
                s.ui_scale = sc;
            }
            if let Some(v) = patch.safe_delete_default {
                s.safe_delete_default = v;
            }
            if let Some(v) = patch.auto_check_updates {
                s.auto_check_updates = v;
            }
            if let Some(v) = patch.auto_backup_before_update {
                s.auto_backup_before_update = v;
            }
            if let Some(repo) = patch.update_repo {
                s.update_repo = repo.trim().to_string();
            }
            if patch.clear_github_token.unwrap_or(false) {
                s.github_token_encrypted.clear();
            } else if let Some(tok) = patch.github_token {
                let trimmed = tok.trim();
                if !trimmed.is_empty() {
                    s.github_token_encrypted = dpapi::protect_secret(trimmed)?;
                }
            }
            if let Some(ts) = patch.last_update_check {
                s.last_update_check = ts;
            }
            if let Some(lang) = patch.language {
                if lang == "ar" || lang == "en" {
                    s.language = lang;
                }
            }
            if let Some(done) = patch.onboarding_completed {
                s.onboarding_completed = done;
            }
            if let Some(sched) = patch.backup_schedule {
                if matches!(sched.as_str(), "off" | "daily" | "weekly") {
                    s.backup_schedule = sched;
                }
            }
            if let Some(ext) = patch.backup_external_dir {
                s.backup_external_dir = clean_windows_path(&ext);
            }
            if let Some(ts) = patch.last_scheduled_backup {
                s.last_scheduled_backup = ts;
            }
            if let Some(ver) = patch.last_seen_version {
                s.last_seen_version = ver;
            }
            self.save_locked(&data)?;
        }
        Ok(self.get_public_settings())
    }
}
