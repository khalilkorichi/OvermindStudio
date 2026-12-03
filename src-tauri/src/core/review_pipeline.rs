use chrono::{DateTime, Local};
use rayon::prelude::*;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use super::media::fast_image_dimensions;
use super::store::{AppStore, ClientRecord};

#[derive(Debug, Clone, Serialize)]
pub struct ReviewDesignItem {
    pub id: String,
    pub client_id: String,
    pub client_name: String,
    pub client_root: String,
    pub filename: String,
    pub filepath: String,
    pub relative_folder: String,
    pub extension: String,
    pub size_bytes: u64,
    pub modified_at: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub is_image: bool,
    pub auto_tag: String,
    pub auto_tag_color: String,
    pub custom_tag: Option<String>,
    pub display_tag: String,
    pub display_tag_color: String,
    pub review_status: String, // "pending" | "revision" | "rejected"
    pub review_note: String,
    pub version_number: u32,
    pub review_history: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ApproveBatchResult {
    pub approved_count: usize,
    pub failed_count: usize,
    pub errors: Vec<String>,
}

const IGNORED_DIRS: &[&str] = &[
    "00_resources",
    "01_sources_psd",
    "01_sources_ai",
    "03_approved",
    "_temp",
    "_brand_assets",
    ".git",
    "node_modules",
];

const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tiff", "tif"];

pub fn detect_design_tag(path: &Path) -> (String, String, Option<u32>, Option<u32>, bool) {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    if IMAGE_EXTS.contains(&ext.as_str()) {
        if let Some((w, h)) = fast_image_dimensions(path) {
            if h > 0 {
                let ratio = w as f64 / h as f64;
                let (tag, color) = if (ratio - 9.0 / 16.0).abs() <= 0.08 {
                    ("ستوري / ريلز (9:16)", "#8b5cf6")
                } else if (ratio - 4.0 / 5.0).abs() <= 0.07 {
                    ("بوست عمودي (4:5)", "#ec4899")
                } else if (ratio - 1.0).abs() <= 0.07 {
                    ("بوست مربع (1:1)", "#10b981")
                } else if (ratio - 1.91).abs() <= 0.12 {
                    ("بنر إعلاني (1.91:1)", "#f59e0b")
                } else if (ratio - 16.0 / 9.0).abs() <= 0.1 {
                    ("عرض شاشة (16:9)", "#3b82f6")
                } else if ratio > 1.15 {
                    ("تصميم أفقي", "#0ea5e9")
                } else {
                    ("تصميم عمودي", "#a855f7")
                };
                return (tag.to_string(), color.to_string(), Some(w), Some(h), true);
            }
        }
        return ("صورة تصميم".to_string(), "#3b82f6".to_string(), None, None, true);
    }

    let (tag, color) = match ext.as_str() {
        "psd" | "psb" => ("ملف فوتوشوب (PSD)", "#2563eb"),
        "ai" | "eps" => ("ملف إليستريتور (AI)", "#f97316"),
        "svg" => ("فيكتور (SVG)", "#14b8a6"),
        "pdf" => ("مستند طباعة (PDF)", "#ef4444"),
        "indd" => ("إن ديزاين (INDD)", "#db2777"),
        "fig" => ("فيجما (Figma)", "#8b5cf6"),
        "xd" => ("أدوبي XD", "#d946ef"),
        "mp4" | "mov" | "mkv" | "webm" => ("فيديو / موشن", "#06b6d4"),
        _ => ("ملف للمراجعة", "#64748b"),
    };
    (tag.to_string(), color.to_string(), None, None, false)
}

fn scan_client_reviews(client: &ClientRecord, store: &AppStore) -> Vec<ReviewDesignItem> {
    let root = Path::new(&client.root_path);
    if !root.exists() {
        return Vec::new();
    }

    let mut items = Vec::new();

    let walker = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                let name = e.file_name().to_string_lossy().to_lowercase();
                return !IGNORED_DIRS.contains(&name.as_str());
            }
            true
        });

    for entry in walker.flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let in_review = path.ancestors().any(|a| {
            a.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case("02_In_Review"))
                .unwrap_or(false)
        });
        if !in_review {
            continue;
        }

        let filename = entry.file_name().to_string_lossy().to_string();
        if filename.starts_with('.') || filename.eq_ignore_ascii_case("thumbs.db") {
            continue;
        }

        let filepath = path.to_string_lossy().to_string();
        let meta = entry.metadata().ok();
        let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_at = meta
            .and_then(|m| m.modified().ok())
            .map(|t| {
                let dt: DateTime<Local> = t.into();
                dt.format("%Y-%m-%d %H:%M").to_string()
            })
            .unwrap_or_default();

        let (auto_tag, auto_tag_color, width, height, is_image) = detect_design_tag(path);
        let custom_tag = store.get_design_tag(&filepath);
        let (display_tag, display_tag_color) = match &custom_tag {
            Some(ct) => (ct.clone(), "#6366f1".to_string()),
            None => (auto_tag.clone(), auto_tag_color.clone()),
        };
        let meta_rec = store.get_review_meta(&filepath);
        let detected_ver = regex::Regex::new(r"(?i)[_\-\s]v(\d+)")
            .ok()
            .and_then(|re| re.captures(&filename))
            .and_then(|c| c[1].parse::<u32>().ok())
            .unwrap_or(1);
        let (review_status, review_note, version_number, review_history) = match meta_rec {
            Some(m) => (m.status, m.note, m.version.max(detected_ver), m.history),
            None => ("pending".to_string(), String::new(), detected_ver, Vec::new()),
        };

        let rel_folder = path
            .parent()
            .and_then(|p| p.strip_prefix(root).ok())
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();

        let extension = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_uppercase();

        items.push(ReviewDesignItem {
            id: filepath.to_lowercase(),
            client_id: client.id.clone(),
            client_name: client.name.clone(),
            client_root: client.root_path.clone(),
            filename,
            filepath,
            relative_folder: rel_folder,
            extension,
            size_bytes,
            modified_at,
            width,
            height,
            is_image,
            auto_tag,
            auto_tag_color,
            custom_tag,
            display_tag,
            display_tag_color,
            review_status,
            review_note,
            version_number,
            review_history,
        });
    }

    items
}

pub fn scan_all_reviews(store: &AppStore) -> Vec<ReviewDesignItem> {
    let clients = store.list_clients();
    let mut all: Vec<ReviewDesignItem> = clients
        .par_iter()
        .flat_map(|c| scan_client_reviews(c, store))
        .collect();
    all.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    all
}

fn find_approved_target(src: &Path) -> Result<PathBuf, String> {
    let mut parts: Vec<String> = Vec::new();
    let mut review_dir: Option<PathBuf> = None;

    for ancestor in src.ancestors() {
        if let Some(name) = ancestor.file_name().and_then(|n| n.to_str()) {
            if name.eq_ignore_ascii_case("02_In_Review") {
                review_dir = Some(ancestor.to_path_buf());
                break;
            }
        }
    }

    let review_path =
        review_dir.ok_or_else(|| "الملف لا يقع داخل مجلد 02_In_Review".to_string())?;
    let parent = review_path
        .parent()
        .ok_or_else(|| "تعذر تحديد المجلد الأب".to_string())?;
    let rel = src
        .strip_prefix(&review_path)
        .map_err(|e| format!("خطأ في المسار النسبي: {e}"))?;

    for comp in rel.components() {
        parts.push(comp.as_os_str().to_string_lossy().to_string());
    }

    let mut dest = parent.join("03_Approved");
    for p in parts {
        dest = dest.join(p);
    }
    Ok(dest)
}

fn non_colliding_path(target: &Path) -> PathBuf {
    if !target.exists() {
        return target.to_path_buf();
    }
    let stem = target
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("");
    let parent = target.parent().unwrap_or_else(|| Path::new("."));

    for i in 1..10_000 {
        let candidate_name = if ext.is_empty() {
            format!("{stem}_{i}")
        } else {
            format!("{stem}_{i}.{ext}")
        };
        let candidate = parent.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    target.to_path_buf()
}

pub fn approve_design_file(store: &AppStore, filepath: &str) -> Result<String, String> {
    let src = PathBuf::from(filepath);
    if !src.exists() {
        return Err("الملف غير موجود على القرص".to_string());
    }
    let raw_dest = find_approved_target(&src)?;
    if let Some(parent) = raw_dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("تعذر إنشاء مجلد الاعتماد: {e}"))?;
    }
    let final_dest = non_colliding_path(&raw_dest);

    if let Err(_) = fs::rename(&src, &final_dest) {
        fs::copy(&src, &final_dest).map_err(|e| format!("فشل نسخ الملف للاعتماد: {e}"))?;
        fs::remove_file(&src).map_err(|e| format!("تم النسخ لكن فشل حذف النسخة القديمة: {e}"))?;
    }

    let dest_str = final_dest.to_string_lossy().to_string();
    let _ = store.transfer_design_tag(filepath, &dest_str);
    let _ = store.transfer_review_meta(filepath, &dest_str);
    Ok(dest_str)
}

pub fn undo_approve_design_file(
    store: &AppStore,
    approved_path: &str,
    original_path: &str,
) -> Result<String, String> {
    let src = PathBuf::from(approved_path);
    if !src.exists() {
        return Err("الملف المعتمد غير موجود للتراجع عنه".to_string());
    }
    let dst = non_colliding_path(Path::new(original_path));
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("تعذر استعادة المجلد الأصلي: {e}"))?;
    }
    if fs::rename(&src, &dst).is_err() {
        fs::copy(&src, &dst).map_err(|e| format!("فشل التراجع عن الاعتماد: {e}"))?;
        let _ = fs::remove_file(&src);
    }
    let dst_str = dst.to_string_lossy().to_string();
    let _ = store.transfer_design_tag(approved_path, &dst_str);
    let _ = store.transfer_review_meta(approved_path, &dst_str);
    Ok(dst_str)
}

pub fn approve_batch(store: &AppStore, filepaths: &[String]) -> ApproveBatchResult {
    let mut approved = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();

    for fp in filepaths {
        match approve_design_file(store, fp) {
            Ok(_) => approved += 1,
            Err(e) => {
                failed += 1;
                errors.push(format!("{fp}: {e}"));
            }
        }
    }
    ApproveBatchResult {
        approved_count: approved,
        failed_count: failed,
        errors,
    }
}
