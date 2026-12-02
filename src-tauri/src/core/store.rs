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
}

fn default_gemini_model() -> String {
    "gemini-2.5-flash".to_string()
}

fn default_theme() -> String {
    "dark".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            master_clients_path: String::new(),
            default_template_path: String::new(),
            gemini_api_key_encrypted: String::new(),
            gemini_model: default_gemini_model(),
            theme: default_theme(),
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
    pub settings: AppSettings,
}

pub struct AppStore {
    data_path: PathBuf,
    templates_dir: PathBuf,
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

        let data_path = base_dir.join("app_data.json");

        let data = if data_path.exists() {
            let content = fs::read_to_string(&data_path).unwrap_or_default();
            serde_json::from_str::<AppData>(&content).unwrap_or_default()
        } else {
            let empty = AppData::default();
            Self::write_atomic(&data_path, &empty)?;
            empty
        };

        Ok(Self {
            data_path,
            templates_dir,
            data: RwLock::new(data),
        })
    }

    pub fn templates_dir(&self) -> &Path {
        &self.templates_dir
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

    /// Full prefix-aware path sync across clients, favorites, recents, and design_tags
    pub fn sync_renamed_path(&self, old_path: &str, new_path: &str, new_name: &str) -> Result<usize, String> {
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
        let has_key = !plain_key.is_empty();
        let masked = if plain_key.len() > 8 {
            format!(
                "{}••••••{}",
                &plain_key[..4],
                &plain_key[plain_key.len() - 4..]
            )
        } else if has_key {
            "••••••••".to_string()
        } else {
            String::new()
        };

        PublicSettings {
            master_clients_path: s.master_clients_path.clone(),
            default_template_path: s.default_template_path.clone(),
            has_gemini_api_key: has_key,
            gemini_api_key_masked: masked,
            gemini_model: s.gemini_model.clone(),
            theme: s.theme.clone(),
        }
    }

    pub fn get_gemini_credentials(&self) -> (String, String) {
        let s = &self.data.read().settings;
        let key = dpapi::unprotect_secret(&s.gemini_api_key_encrypted).unwrap_or_default();
        (key, s.gemini_model.clone())
    }

    pub fn update_settings(
        &self,
        master_clients_path: Option<String>,
        default_template_path: Option<String>,
        gemini_api_key: Option<String>,
        gemini_model: Option<String>,
        theme: Option<String>,
    ) -> Result<PublicSettings, String> {
        {
            let mut data = self.data.write();
            if let Some(p) = master_clients_path {
                data.settings.master_clients_path = clean_windows_path(&p);
            }
            if let Some(p) = default_template_path {
                data.settings.default_template_path = clean_windows_path(&p);
            }
            if let Some(k) = gemini_api_key {
                let trimmed = k.trim();
                data.settings.gemini_api_key_encrypted = dpapi::protect_secret(trimmed)?;
            }
            if let Some(m) = gemini_model {
                if !m.trim().is_empty() {
                    data.settings.gemini_model = m.trim().to_string();
                }
            }
            if let Some(t) = theme {
                data.settings.theme = t;
            }
            self.save_locked(&data)?;
        }
        Ok(self.get_public_settings())
    }
}
