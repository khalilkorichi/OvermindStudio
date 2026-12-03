use chrono::{DateTime, Local};
use regex::Regex;
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use super::media::format_bytes;
use super::store::ClientRecord;

pub const BRAND_ASSETS_SUBFOLDERS: &[&str] = &[
    "01_Logos",
    "02_Fonts",
    "03_Colors_Guidelines",
    "04_Mockups_References",
];

pub const MONTH_WORKFLOW_SUBFOLDERS: &[&str] = &[
    "00_Resources",
    "01_Sources_PSD",
    "01_Sources_AI",
    "02_In_Review",
    "03_Approved",
    "_TEMP",
];

pub const MONTH_NAMES_EN: &[(&str, &str)] = &[
    ("01", "01_January"),
    ("02", "02_February"),
    ("03", "03_March"),
    ("04", "04_April"),
    ("05", "05_May"),
    ("06", "06_June"),
    ("07", "07_July"),
    ("08", "08_August"),
    ("09", "09_September"),
    ("10", "10_October"),
    ("11", "11_November"),
    ("12", "12_December"),
];

pub fn month_folder_name(month: u32) -> String {
    let idx = month.saturating_sub(1) as usize;
    MONTH_NAMES_EN
        .get(idx)
        .map(|(_, name)| (*name).to_string())
        .unwrap_or_else(|| format!("{:02}_Month", month))
}

/// Sanitize a folder/file name so it is 100% valid on Windows NTFS.
pub fn sanitize_windows_name(name: &str) -> String {
    let invalid = ['\\', '/', ':', '*', '?', '"', '<', '>', '|'];
    let mut cleaned: String = name
        .chars()
        .map(|c| if invalid.contains(&c) || c.is_control() { '_' } else { c })
        .collect();
    cleaned = cleaned.trim().trim_end_matches('.').to_string();

    // Prevent reserved Windows device names
    let upper = cleaned.to_uppercase();
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if reserved.contains(&upper.as_str()) {
        cleaned.push('_');
    }
    cleaned
}

pub fn auto_generate_code(name: &str) -> String {
    let stripped = name
        .trim_start_matches(|c: char| c.is_ascii_digit() || c == '_' || c == '-' || c == ' ');
    let words: Vec<&str> = stripped
        .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
        .filter(|w| !w.is_empty())
        .collect();

    if words.len() >= 2 {
        words
            .iter()
            .take(3)
            .filter_map(|w| w.chars().next())
            .collect::<String>()
            .to_uppercase()
    } else if let Some(first) = words.first() {
        first.chars().take(3).collect::<String>().to_uppercase()
    } else {
        name.chars().take(3).collect::<String>().to_uppercase()
    }
}

pub fn create_brand_assets(client_root: &str) -> Result<String, String> {
    let brand_root = Path::new(client_root).join("_Brand_Assets");
    fs::create_dir_all(&brand_root)
        .map_err(|e| format!("فشل إنشاء مجلد الهوية البصرية: {e}"))?;
    for sub in BRAND_ASSETS_SUBFOLDERS {
        fs::create_dir_all(brand_root.join(sub))
            .map_err(|e| format!("فشل إنشاء المجلد الفرعي {sub}: {e}"))?;
    }
    Ok(brand_root.to_string_lossy().to_string())
}

pub fn create_month_structure(
    client_root: &str,
    year: u32,
    month: u32,
) -> Result<String, String> {
    let month_dir = Path::new(client_root)
        .join(year.to_string())
        .join(month_folder_name(month));
    fs::create_dir_all(&month_dir).map_err(|e| format!("فشل إنشاء مجلد الشهر: {e}"))?;
    for sub in MONTH_WORKFLOW_SUBFOLDERS {
        fs::create_dir_all(month_dir.join(sub))
            .map_err(|e| format!("فشل إنشاء المجلد {sub}: {e}"))?;
    }
    Ok(month_dir.to_string_lossy().to_string())
}

pub fn create_project_structure(
    client_root: &str,
    year: u32,
    month: u32,
    project_name: &str,
) -> Result<String, String> {
    let safe_name = sanitize_windows_name(project_name);
    if safe_name.is_empty() {
        return Err("اسم المشروع غير صالح".to_string());
    }
    let project_dir = Path::new(client_root)
        .join(year.to_string())
        .join(month_folder_name(month))
        .join(&safe_name);

    fs::create_dir_all(&project_dir).map_err(|e| format!("فشل إنشاء مجلد المشروع: {e}"))?;
    for sub in MONTH_WORKFLOW_SUBFOLDERS {
        fs::create_dir_all(project_dir.join(sub))
            .map_err(|e| format!("فشل إنشاء المجلد {sub}: {e}"))?;
    }
    Ok(project_dir.to_string_lossy().to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct ClientYearMonth {
    pub year: String,
    pub months: Vec<String>,
}

pub fn list_client_years_months(client_root: &str) -> Vec<ClientYearMonth> {
    let root = Path::new(client_root);
    let mut results = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return results;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.len() == 4 && name.chars().all(|c| c.is_ascii_digit()) {
            let mut months = Vec::new();
            if let Ok(m_entries) = fs::read_dir(&path) {
                for m in m_entries.flatten() {
                    if m.path().is_dir() {
                        months.push(m.file_name().to_string_lossy().to_string());
                    }
                }
            }
            months.sort();
            results.push(ClientYearMonth { year: name, months });
        }
    }
    results.sort_by(|a, b| b.year.cmp(&a.year));
    results
}

#[derive(Debug, Clone, Serialize)]
pub struct ClientRecentFile {
    pub filename: String,
    pub filepath: String,
    pub relative_path: String,
    pub extension: String,
    pub size_human: String,
    pub modified_at: String,
    pub is_image: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BrandIdentityCard {
    pub brand_root: String,
    pub exists: bool,
    pub logos: Vec<String>,
    pub fonts: Vec<String>,
    pub colors: Vec<String>,
    pub guidelines: Vec<String>,
    pub mockups: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClientDetails {
    pub client: ClientRecord,
    pub years_months: Vec<ClientYearMonth>,
    pub total_files: usize,
    pub total_size_bytes: u64,
    pub total_size_human: String,
    pub pending_reviews_count: usize,
    pub approved_count: usize,
    pub recent_files: Vec<ClientRecentFile>,
    pub brand: BrandIdentityCard,
}

pub fn inspect_client_details(client: &ClientRecord) -> ClientDetails {
    let root = Path::new(&client.root_path);
    let years_months = list_client_years_months(&client.root_path);

    let mut total_files = 0usize;
    let mut total_size_bytes = 0u64;
    let mut pending_reviews_count = 0usize;
    let mut approved_count = 0usize;
    let mut recent_candidates: Vec<(std::time::SystemTime, ClientRecentFile)> = Vec::new();

    const IMG_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tiff", "tif"];

    if root.exists() {
        for entry in WalkDir::new(root).follow_links(false).into_iter().flatten() {
            if !entry.file_type().is_file() {
                continue;
            }
            let fname = entry.file_name().to_string_lossy().to_string();
            if fname.starts_with('.')
                || fname.eq_ignore_ascii_case("thumbs.db")
                || fname.eq_ignore_ascii_case("desktop.ini")
            {
                continue;
            }
            total_files += 1;
            let meta = entry.metadata().ok();
            let sz = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            total_size_bytes += sz;

            let p = entry.path();
            if p.ancestors().any(|a| {
                a.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.eq_ignore_ascii_case("02_In_Review"))
                    .unwrap_or(false)
            }) {
                pending_reviews_count += 1;
            } else if p.ancestors().any(|a| {
                a.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.eq_ignore_ascii_case("03_Approved"))
                    .unwrap_or(false)
            }) {
                approved_count += 1;
            }

            if let Some(modified) = meta.and_then(|m| m.modified().ok()) {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                let dt: DateTime<Local> = modified.into();
                let rel = p
                    .strip_prefix(root)
                    .map(|r| r.to_string_lossy().to_string())
                    .unwrap_or_else(|_| fname.clone());
                recent_candidates.push((
                    modified,
                    ClientRecentFile {
                        filename: fname,
                        filepath: p.to_string_lossy().to_string(),
                        relative_path: rel,
                        is_image: IMG_EXTS.contains(&ext.as_str()),
                        extension: ext,
                        size_human: format_bytes(sz),
                        modified_at: dt.format("%Y-%m-%d %H:%M").to_string(),
                    },
                ));
            }
        }
    }

    recent_candidates.sort_by(|a, b| b.0.cmp(&a.0));
    let recent_files = recent_candidates
        .into_iter()
        .take(12)
        .map(|(_, f)| f)
        .collect();

    // Inspect _Brand_Assets for Brand Identity Card
    let brand_root = root.join("_Brand_Assets");
    let mut logos = Vec::new();
    let mut fonts = Vec::new();
    let mut color_set = BTreeSet::new();
    let mut guidelines = Vec::new();
    let mut mockups = Vec::new();

    if brand_root.exists() {
        let collect_files = |sub: &str, limit: usize| -> Vec<PathBuf> {
            let dir = brand_root.join(sub);
            if !dir.exists() {
                return Vec::new();
            }
            WalkDir::new(dir)
                .follow_links(false)
                .into_iter()
                .flatten()
                .filter(|e| {
                    e.file_type().is_file()
                        && !e.file_name().to_string_lossy().starts_with('.')
                        && !e.file_name().to_string_lossy().eq_ignore_ascii_case("thumbs.db")
                })
                .take(limit)
                .map(|e| e.into_path())
                .collect()
        };

        logos = collect_files("01_Logos", 12)
            .into_iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();

        fonts = collect_files("02_Fonts", 24)
            .into_iter()
            .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
            .collect();

        let hex_re = Regex::new(r"#[0-9A-Fa-f]{6}\b").unwrap();
        for gp in collect_files("03_Colors_Guidelines", 20) {
            guidelines.push(gp.to_string_lossy().to_string());
            let ext = gp
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if matches!(ext.as_str(), "txt" | "md" | "css" | "json" | "svg" | "yaml" | "yml" | "hex") {
                if let Ok(content) = fs::read_to_string(&gp) {
                    for cap in hex_re.find_iter(&content).take(16) {
                        color_set.insert(cap.as_str().to_uppercase());
                    }
                }
            }
        }

        mockups = collect_files("04_Mockups_References", 12)
            .into_iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();
    }

    ClientDetails {
        client: client.clone(),
        years_months,
        total_files,
        total_size_bytes,
        total_size_human: format_bytes(total_size_bytes),
        pending_reviews_count,
        approved_count,
        recent_files,
        brand: BrandIdentityCard {
            brand_root: brand_root.to_string_lossy().to_string(),
            exists: brand_root.exists(),
            logos,
            fonts,
            colors: color_set.into_iter().collect(),
            guidelines,
            mockups,
        },
    }
}

pub fn delete_path_safe(path: &str, permanent: bool) -> Result<(), String> {
    let p = PathBuf::from(path);
    if !p.exists() {
        return Ok(());
    }
    if permanent {
        if p.is_dir() {
            fs::remove_dir_all(&p).map_err(|e| format!("فشل الحذف النهائي للمجلد: {e}"))?;
        } else {
            fs::remove_file(&p).map_err(|e| format!("فشل الحذف النهائي للملف: {e}"))?;
        }
    } else {
        trash::delete(&p).map_err(|e| format!("فشل النقل إلى سلة المحذوفات: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_windows_name_sanitization() {
        assert_eq!(sanitize_windows_name("Client: A/B*C?"), "Client_ A_B_C_");
        assert_eq!(sanitize_windows_name("CON"), "CON_");
        assert_eq!(sanitize_windows_name("  شركة النخبة...  "), "شركة النخبة");
    }

    #[test]
    fn test_auto_generate_code() {
        assert_eq!(auto_generate_code("01_Overmind Studio"), "OS");
        assert_eq!(auto_generate_code("37_بلاندو"), "بلا");
    }
}
