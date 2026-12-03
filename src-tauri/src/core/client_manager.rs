use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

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
