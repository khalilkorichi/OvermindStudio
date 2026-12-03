use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use super::media::format_bytes;
use super::store::{AppStore, SettingsPatch};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub id: String,
    pub created_at: String,
    pub app_version: String,
    pub reason: String,
    pub templates_count: usize,
    pub size_bytes: u64,
    pub size_human: String,
    pub path: String,
}

fn dir_size(dir: &Path) -> u64 {
    WalkDir::new(dir)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .map(|e| e.metadata().map(|m| m.len()).unwrap_or(0))
        .sum()
}

pub fn create_backup(store: &AppStore, reason: &str) -> Result<BackupManifest, String> {
    let now = Utc::now();
    let stamp = now.format("%Y%m%d_%H%M%S").to_string();
    let id = format!("backup_{stamp}");
    let dest = store.backups_dir().join(&id);
    let dest_templates = dest.join("templates");

    fs::create_dir_all(&dest_templates)
        .map_err(|e| format!("فشل إنشاء مجلد النسخة الاحتياطية: {e}"))?;

    // Copy app_data.json
    let src_db = store.data_path();
    if src_db.exists() {
        fs::copy(src_db, dest.join("app_data.json"))
            .map_err(|e| format!("فشل نسخ قاعدة البيانات: {e}"))?;
    }

    // Copy all templates
    let mut templates_count = 0usize;
    if let Ok(entries) = fs::read_dir(store.templates_dir()) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(name) = p.file_name() {
                    if fs::copy(&p, dest_templates.join(name)).is_ok() {
                        templates_count += 1;
                    }
                }
            }
        }
    }

    let size_bytes = dir_size(&dest);
    let manifest = BackupManifest {
        id: id.clone(),
        created_at: now.to_rfc3339(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        reason: reason.to_string(),
        templates_count,
        size_bytes,
        size_human: format_bytes(size_bytes),
        path: dest.to_string_lossy().to_string(),
    };

    let manifest_json = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("فشل حفظ بيان النسخة الاحتياطية: {e}"))?;
    fs::write(dest.join("manifest.json"), manifest_json)
        .map_err(|e| format!("فشل كتابة بيان النسخة الاحتياطية: {e}"))?;

    // Keep at most 20 recent backups to prevent disk bloat
    prune_old_backups(store, 20);

    // Optional mirror copy to external disk / secondary folder if configured
    let (_, external_dir, _) = store.get_backup_schedule_config();
    if !external_dir.trim().is_empty() {
        let ext_root = Path::new(&external_dir);
        if ext_root.exists() || fs::create_dir_all(ext_root).is_ok() {
            let ext_dest = ext_root.join(&id);
            let _ = copy_dir_recursive(&dest, &ext_dest);
        }
    }

    Ok(manifest)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)?.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_recursive(&p, &target)?;
        } else if p.is_file() {
            fs::copy(&p, &target)?;
        }
    }
    Ok(())
}

/// Runs a scheduled backup if `backup_schedule` is `"daily"` or `"weekly"` and enough time has elapsed.
pub fn run_scheduled_backup_if_due(store: &AppStore) {
    let (schedule, _, last_ts) = store.get_backup_schedule_config();
    let required_gap = match schedule.as_str() {
        "daily" => Duration::hours(24),
        "weekly" => Duration::days(7),
        _ => return,
    };

    let now = Utc::now();
    let is_due = if last_ts.trim().is_empty() {
        true
    } else if let Ok(prev) = DateTime::parse_from_rfc3339(&last_ts) {
        now.signed_duration_since(prev.with_timezone(&Utc)) >= required_gap
    } else {
        true
    };

    if is_due {
        let label = if schedule == "daily" {
            "نسخة احتياطية مجدولة (يومية)"
        } else {
            "نسخة احتياطية مجدولة (أسبوعية)"
        };
        if create_backup(store, label).is_ok() {
            let _ = store.apply_settings_patch(SettingsPatch {
                last_scheduled_backup: Some(now.to_rfc3339()),
                ..Default::default()
            });
        }
    }
}

fn prune_old_backups(store: &AppStore, keep: usize) {
    let mut list = list_backups(store);
    if list.len() <= keep {
        return;
    }
    for old in list.drain(keep..) {
        let _ = fs::remove_dir_all(&old.path);
    }
}

pub fn list_backups(store: &AppStore) -> Vec<BackupManifest> {
    let mut results = Vec::new();
    let Ok(entries) = fs::read_dir(store.backups_dir()) else {
        return results;
    };

    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let manifest_path = p.join("manifest.json");
        if let Ok(content) = fs::read_to_string(&manifest_path) {
            if let Ok(mut m) = serde_json::from_str::<BackupManifest>(&content) {
                m.path = p.to_string_lossy().to_string();
                results.push(m);
            }
        }
    }

    results.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    results
}

pub fn restore_backup(store: &AppStore, backup_id: &str) -> Result<String, String> {
    let backup_dir = store.backups_dir().join(backup_id);
    if !backup_dir.exists() {
        return Err("النسخة الاحتياطية غير موجودة".to_string());
    }
    let backup_db = backup_dir.join("app_data.json");
    if !backup_db.exists() {
        return Err("ملف قاعدة البيانات مفقود داخل النسخة الاحتياطية".to_string());
    }

    // Validate JSON before touching live DB
    let raw = fs::read_to_string(&backup_db)
        .map_err(|e| format!("تعذر قراءة النسخة الاحتياطية: {e}"))?;
    serde_json::from_str::<super::store::AppData>(&raw)
        .map_err(|e| format!("ملف النسخة الاحتياطية غير صالح: {e}"))?;

    // Safety snapshot of current state before restoring
    let _ = create_backup(store, "نسخة أمان تلقائية قبل الاستعادة");

    // Atomic replace live app_data.json
    let tmp_target = store.data_path().with_extension("json.restore_tmp");
    fs::copy(&backup_db, &tmp_target)
        .map_err(|e| format!("فشل تجهيز ملف الاستعادة: {e}"))?;
    fs::rename(&tmp_target, store.data_path())
        .map_err(|e| format!("فشل استبدال قاعدة البيانات: {e}"))?;

    // Restore templates
    let src_tpl = backup_dir.join("templates");
    if src_tpl.exists() {
        if let Ok(entries) = fs::read_dir(&src_tpl) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(name) = p.file_name() {
                        let _ = fs::copy(&p, store.templates_dir().join(name));
                    }
                }
            }
        }
    }

    store.reload_from_disk()?;
    Ok(format!("تمت استعادة النسخة الاحتياطية ({backup_id}) بنجاح"))
}

pub fn delete_backup(store: &AppStore, backup_id: &str) -> Result<(), String> {
    let dir: PathBuf = store.backups_dir().join(backup_id);
    if dir.exists() && dir.starts_with(store.backups_dir()) {
        fs::remove_dir_all(&dir).map_err(|e| format!("فشل حذف النسخة الاحتياطية: {e}"))?;
    }
    Ok(())
}
