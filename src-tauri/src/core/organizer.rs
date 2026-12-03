use chrono::{DateTime, Datelike, Local, Utc};
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;
use walkdir::WalkDir;

use super::client_manager::{
    month_folder_name, sanitize_windows_name, BRAND_ASSETS_SUBFOLDERS, MONTH_WORKFLOW_SUBFOLDERS,
};
use super::media::format_bytes;
use super::store::{normalize_path_key, AppStore, OrganizerRule};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;

pub const AVAILABLE_GEMINI_MODELS: &[&str] = &[
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-pro",
    "gemini-2.0-flash",
];

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedFile {
    pub id: String,
    pub filename: String,
    pub source_path: String,
    pub relative_path: String,
    pub extension: String,
    pub size_bytes: u64,
    pub size_human: String,
    pub is_image: bool,
    pub detected_year: u32,
    pub detected_month: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedClientFolder {
    pub name: String,
    pub folder_path: String,
    pub file_count: usize,
    pub total_size_bytes: u64,
    pub total_size_human: String,
    pub files: Vec<ScannedFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlannedFileMove {
    pub id: String,
    pub filename: String,
    pub clean_name: String,
    pub source_path: String,
    pub extension: String,
    pub size_bytes: u64,
    pub size_human: String,
    pub is_image: bool,
    pub target_rel_folder: String,
    pub action: String, // "MOVE" | "COPY" | "SKIP"
    pub semantic_meaning: String,
    pub user_modified: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationPlan {
    pub client_name: String,
    pub source_root: String,
    pub target_root: String,
    pub global_mode: String, // "MOVE" (In-Place default) | "COPY" (_Organized)
    #[serde(default = "default_true")]
    pub cleanup_empty_dirs: bool,
    pub ai_summary: String,
    pub precreated_folders: Vec<String>,
    pub items: Vec<PlannedFileMove>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationProgressPayload {
    pub current: usize,
    pub total: usize,
    pub current_file: String,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationExecutionResult {
    pub session_id: String,
    pub target_root: String,
    pub source_root: String,
    pub is_in_place: bool,
    pub succeeded: usize,
    pub unchanged: usize,
    pub skipped: usize,
    pub failed: usize,
    pub cleaned_empty_dirs: usize,
    pub can_undo: bool,
    pub log_path: String,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoMoveEntry {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationUndoSession {
    pub session_id: String,
    pub client_name: String,
    pub source_root: String,
    pub target_root: String,
    pub mode: String,
    pub created_at: String,
    pub undone: bool,
    pub moves: Vec<UndoMoveEntry>,
    pub created_dirs: Vec<String>,
    pub removed_empty_dirs: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UndoSessionSummary {
    pub session_id: String,
    pub client_name: String,
    pub source_root: String,
    pub created_at: String,
    pub moved_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct UndoExecutionResult {
    pub session_id: String,
    pub restored_count: usize,
    pub failed_count: usize,
    pub cleaned_new_dirs: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LeftoverFolderCandidate {
    pub folder_path: String,
    pub relative_path: String,
    pub is_verified_empty: bool,
    pub remaining_real_files: usize,
    pub remaining_file_names: Vec<String>,
    pub os_junk_files: Vec<String>,
    pub nested_dirs_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct LeftoverCleanupResult {
    pub deleted_count: usize,
    pub skipped_non_empty: usize,
    pub errors: Vec<String>,
}

const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tiff", "tif"];

fn detect_month_from_text(text: &str) -> Option<u32> {
    let lower = text.to_lowercase();
    let mappings: &[(&[&str], u32)] = &[
        (&["january", "jan", "يناير", "جانفي", "كانون الثاني"], 1),
        (&["february", "feb", "فبراير", "فيفري", "شباط"], 2),
        (&["march", "mar", "مارس", "آذار"], 3),
        (&["april", "apr", "أبريل", "ابريل", "أفريل", "نيسان"], 4),
        (&["may", "مايو", "ماي", "أيار"], 5),
        (&["june", "jun", "يونيو", "جوان", "حزيران"], 6),
        (&["july", "jul", "يوليو", "جويلية", "تموز"], 7),
        (&["august", "aug", "أغسطس", "اغسطس", "أوت", "آب"], 8),
        (&["september", "sep", "sept", "سبتمبر", "أيلول"], 9),
        (&["october", "oct", "أكتوبر", "اكتوبر", "تشرين الأول"], 10),
        (&["november", "nov", "نوفمبر", "تشرين الثاني"], 11),
        (&["december", "dec", "ديسمبر", "كانون الأول"], 12),
    ];
    for (keywords, m) in mappings {
        if keywords.iter().any(|kw| lower.contains(kw)) {
            return Some(*m);
        }
    }
    None
}

fn detect_year_month(path: &Path, fallback_dt: DateTime<Local>) -> (u32, u32) {
    let text = path.to_string_lossy();
    let ym_re = Regex::new(r"(20\d{2})[-_/\\.](0?[1-9]|1[0-2])\b").unwrap();
    if let Some(caps) = ym_re.captures(&text) {
        if let (Ok(y), Ok(m)) = (caps[1].parse::<u32>(), caps[2].parse::<u32>()) {
            return (y, m);
        }
    }
    let year_re = Regex::new(r"\b(20[1-3]\d)\b").unwrap();
    let year = year_re
        .captures(&text)
        .and_then(|c| c[1].parse::<u32>().ok())
        .unwrap_or_else(|| fallback_dt.year() as u32);

    let month = detect_month_from_text(&text).unwrap_or_else(|| fallback_dt.month());
    (year, month)
}

fn scan_single_client_dir(root: &Path) -> ScannedClientFolder {
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Client")
        .to_string();

    let mut files = Vec::new();
    let mut total_size = 0u64;

    for (idx, entry) in WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .flatten()
        .enumerate()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let filename = entry.file_name().to_string_lossy().to_string();
        if filename.starts_with('.')
            || filename.eq_ignore_ascii_case("thumbs.db")
            || filename.eq_ignore_ascii_case("desktop.ini")
            || filename.eq_ignore_ascii_case("_migration_log.json")
        {
            continue;
        }

        let meta = entry.metadata().ok();
        let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        total_size += size_bytes;

        let dt: DateTime<Local> = meta
            .and_then(|m| m.modified().ok())
            .map(Into::into)
            .unwrap_or_else(Local::now);
        let (year, month) = detect_year_month(path, dt);

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let is_image = IMAGE_EXTS.contains(&ext.as_str());
        let rel = path
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| filename.clone());

        files.push(ScannedFile {
            id: format!("f_{idx}"),
            filename,
            source_path: path.to_string_lossy().to_string(),
            relative_path: rel,
            extension: ext,
            size_bytes,
            size_human: format_bytes(size_bytes),
            is_image,
            detected_year: year,
            detected_month: month,
        });
    }

    ScannedClientFolder {
        name,
        folder_path: root.to_string_lossy().to_string(),
        file_count: files.len(),
        total_size_bytes: total_size,
        total_size_human: format_bytes(total_size),
        files,
    }
}

pub fn scan_organizer_directory(
    dir_path: &str,
    mode: &str,
) -> Result<Vec<ScannedClientFolder>, String> {
    let root = Path::new(dir_path);
    if !root.exists() || !root.is_dir() {
        return Err("المجلد المحدد غير موجود".to_string());
    }

    if mode.eq_ignore_ascii_case("SINGLE") {
        return Ok(vec![scan_single_client_dir(root)]);
    }

    let mut clients = Vec::new();
    let entries = fs::read_dir(root).map_err(|e| format!("فشل قراءة المجلد الرئيسي: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.ends_with("_Organized") || name.ends_with("_Archive") {
            continue;
        }
        clients.push(scan_single_client_dir(&p));
    }
    clients.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(clients)
}

fn heuristic_category(file: &ScannedFile) -> (String, String) {
    let lower_path = file.relative_path.to_lowercase();
    let lower_name = file.filename.to_lowercase();
    let ext = file.extension.as_str();

    if lower_name.contains("logo")
        || lower_path.contains("logo")
        || lower_name.contains("شعار")
        || lower_path.contains("شعار")
        || lower_name.contains("لوجو")
        || lower_name.contains("لوغو")
    {
        return (
            "_Brand_Assets\\01_Logos".to_string(),
            "شعار الهوية البصرية".to_string(),
        );
    }
    if matches!(ext, "ttf" | "otf" | "woff" | "woff2")
        || lower_path.contains("font")
        || lower_path.contains("خطوط")
        || lower_name.contains("خط_")
    {
        return (
            "_Brand_Assets\\02_Fonts".to_string(),
            "ملف خط للعميل".to_string(),
        );
    }
    if lower_name.contains("guideline")
        || lower_name.contains("brandbook")
        || lower_name.contains("styleguide")
        || lower_name.contains("palette")
        || lower_name.contains("identity")
        || lower_path.contains("brand")
        || lower_name.contains("هوية")
        || lower_path.contains("هوية")
        || lower_path.contains("الهوية")
        || lower_name.contains("ألوان")
        || lower_name.contains("الوان")
        || lower_path.contains("ملحقات")
    {
        return (
            "_Brand_Assets\\03_Colors_Guidelines".to_string(),
            "دليل وملحقات الهوية البصرية".to_string(),
        );
    }
    if lower_name.contains("mockup")
        || lower_path.contains("mockup")
        || lower_name.contains("موكاب")
        || lower_path.contains("موكاب")
        || lower_path.contains("مراجع")
    {
        return (
            "_Brand_Assets\\04_Mockups_References".to_string(),
            "موكاب / مرجع بصري".to_string(),
        );
    }

    let ym_prefix = format!(
        "{}\\{}",
        file.detected_year,
        month_folder_name(file.detected_month)
    );

    if lower_name.contains("temp")
        || lower_name.contains("tmp")
        || lower_name.contains("backup")
        || ext == "tmp"
    {
        return (format!("{ym_prefix}\\_TEMP"), "ملف مؤقت".to_string());
    }
    if matches!(ext, "psd" | "psb") {
        return (
            format!("{ym_prefix}\\01_Sources_PSD"),
            "ملف مصدر فوتوشوب".to_string(),
        );
    }
    if matches!(ext, "ai" | "eps" | "svg" | "cdr") {
        return (
            format!("{ym_prefix}\\01_Sources_AI"),
            "ملف مصدر فيكتور".to_string(),
        );
    }
    if lower_name.contains("final")
        || lower_name.contains("approved")
        || lower_name.contains("معتمد")
        || lower_name.contains("نهائي")
        || lower_path.contains("03_approved")
    {
        return (
            format!("{ym_prefix}\\03_Approved"),
            "تصميم معتمد نهائي".to_string(),
        );
    }
    if lower_name.contains("review")
        || lower_name.contains("preview")
        || lower_name.contains("مراجعة")
        || lower_path.contains("02_in_review")
        || matches!(ext, "png" | "jpg" | "jpeg" | "webp" | "mp4" | "mov")
    {
        return (
            format!("{ym_prefix}\\02_In_Review"),
            "مخرجات للمراجعة".to_string(),
        );
    }

    (
        format!("{ym_prefix}\\00_Resources"),
        "مواد ومصادر خام".to_string(),
    )
}

#[derive(Debug, Clone, Serialize)]
pub struct DuplicateGroup {
    pub sha256: String,
    pub size_bytes: u64,
    pub size_human: String,
    pub file_ids: Vec<String>,
    pub file_paths: Vec<String>,
    pub filenames: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiCostEstimate {
    pub total_files: usize,
    pub files_to_analyze: usize,
    pub batch_count: usize,
    pub model: String,
    pub estimated_input_tokens: usize,
    pub estimated_output_tokens: usize,
    pub estimated_cost_usd: f64,
}

fn match_custom_rule(file: &ScannedFile, rules: &[OrganizerRule]) -> Option<(String, String)> {
    let lower_name = file.filename.to_lowercase();
    let lower_rel = file.relative_path.to_lowercase();
    let lower_ext = file.extension.to_lowercase();

    for rule in rules {
        if !rule.enabled || rule.pattern.trim().is_empty() {
            continue;
        }
        let pat = rule.pattern.trim();
        let matched = match rule.match_type.as_str() {
            "ext" => lower_ext == pat.trim_start_matches('.').to_lowercase(),
            "regex" => Regex::new(pat)
                .map(|re| re.is_match(&file.filename) || re.is_match(&file.relative_path))
                .unwrap_or(false),
            _ => {
                let lp = pat.to_lowercase();
                lower_name.contains(&lp) || lower_rel.contains(&lp)
            }
        };
        if matched {
            let folder = category_to_rel_folder(
                &rule.target_category,
                file.detected_year,
                file.detected_month,
            );
            let meaning = if rule.label.trim().is_empty() {
                format!("قاعدة مخصصة: {}", rule.pattern)
            } else {
                format!("قاعدة: {}", rule.label)
            };
            return Some((folder, meaning));
        }
    }
    None
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn build_heuristic_plan(client: &ScannedClientFolder, global_mode: &str) -> MigrationPlan {
    build_heuristic_plan_with_rules(client, global_mode, &[])
}

pub fn build_heuristic_plan_with_rules(
    client: &ScannedClientFolder,
    global_mode: &str,
    rules: &[OrganizerRule],
) -> MigrationPlan {
    // Default mode is fast In-Place MOVE; COPY -> _Organized is secondary
    let is_copy = global_mode.eq_ignore_ascii_case("COPY");
    let mode = if is_copy { "COPY" } else { "MOVE" };
    let target_root = if is_copy {
        format!("{}_Organized", client.folder_path.trim_end_matches('\\'))
    } else {
        client.folder_path.clone()
    };

    let mut folder_set = BTreeSet::new();
    for sub in BRAND_ASSETS_SUBFOLDERS {
        folder_set.insert(format!("_Brand_Assets\\{sub}"));
    }

    let mut items = Vec::with_capacity(client.files.len());
    for f in &client.files {
        let (target_rel_folder, meaning) =
            match_custom_rule(f, rules).unwrap_or_else(|| heuristic_category(f));
        let ym_prefix = format!("{}\\{}", f.detected_year, month_folder_name(f.detected_month));
        for sub in MONTH_WORKFLOW_SUBFOLDERS {
            folder_set.insert(format!("{ym_prefix}\\{sub}"));
        }
        folder_set.insert(target_rel_folder.clone());

        items.push(PlannedFileMove {
            id: f.id.clone(),
            filename: f.filename.clone(),
            clean_name: f.filename.clone(),
            source_path: f.source_path.clone(),
            extension: f.extension.clone(),
            size_bytes: f.size_bytes,
            size_human: f.size_human.clone(),
            is_image: f.is_image,
            target_rel_folder,
            action: mode.to_string(),
            semantic_meaning: meaning,
            user_modified: false,
        });
    }

    MigrationPlan {
        client_name: client.name.clone(),
        source_root: client.folder_path.clone(),
        target_root,
        global_mode: mode.to_string(),
        cleanup_empty_dirs: !is_copy,
        ai_summary: String::new(),
        precreated_folders: folder_set.into_iter().collect(),
        items,
    }
}

/// Fast two-stage duplicate detector: groups by exact byte size first, then hashes only same-size candidates with SHA-256.
pub fn detect_duplicate_files(items: &[PlannedFileMove]) -> Vec<DuplicateGroup> {
    let mut by_size: HashMap<u64, Vec<&PlannedFileMove>> = HashMap::new();
    for it in items {
        if it.size_bytes > 0 {
            by_size.entry(it.size_bytes).or_default().push(it);
        }
    }

    let mut by_hash: HashMap<String, Vec<&PlannedFileMove>> = HashMap::new();
    let mut buf = [0u8; 65536];

    for (_sz, group) in by_size {
        if group.len() < 2 {
            continue;
        }
        for it in group {
            let Ok(mut f) = fs::File::open(&it.source_path) else {
                continue;
            };
            let mut hasher = Sha256::new();
            let mut ok = true;
            loop {
                match f.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => hasher.update(&buf[..n]),
                    Err(_) => {
                        ok = false;
                        break;
                    }
                }
            }
            if ok {
                let digest = format!("{:x}", hasher.finalize());
                by_hash.entry(digest).or_default().push(it);
            }
        }
    }

    let mut groups: Vec<DuplicateGroup> = by_hash
        .into_iter()
        .filter(|(_, v)| v.len() >= 2)
        .map(|(sha256, v)| {
            let size_bytes = v[0].size_bytes;
            DuplicateGroup {
                sha256,
                size_bytes,
                size_human: format_bytes(size_bytes),
                file_ids: v.iter().map(|x| x.id.clone()).collect(),
                file_paths: v.iter().map(|x| x.source_path.clone()).collect(),
                filenames: v.iter().map(|x| x.filename.clone()).collect(),
            }
        })
        .collect();

    groups.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    groups
}

/// Estimates batch count, tokens, and approximate USD cost before sending a plan to Gemini AI.
pub fn estimate_ai_plan_cost(plan: &MigrationPlan, model: &str) -> AiCostEstimate {
    let chunk_size = 60usize;
    let total_files = plan.items.len();
    let files_to_analyze = plan.items.iter().filter(|i| !i.user_modified).count();
    let batch_count = if files_to_analyze == 0 {
        0
    } else {
        files_to_analyze.div_ceil(chunk_size)
    };

    // ~45 input tokens per file + ~220 prompt overhead per batch; ~55 output tokens per file
    let estimated_input_tokens = files_to_analyze * 45 + batch_count * 220;
    let estimated_output_tokens = files_to_analyze * 55 + batch_count * 60;

    // Approximate per-1M token pricing (USD)
    let (in_per_m, out_per_m) = match model {
        m if m.contains("flash-lite") => (0.10, 0.40),
        m if m.contains("2.5-pro") => (1.25, 10.0),
        _ => (0.30, 2.50), // gemini-2.5-flash / 2.0-flash
    };
    let estimated_cost_usd = (estimated_input_tokens as f64 / 1_000_000.0) * in_per_m
        + (estimated_output_tokens as f64 / 1_000_000.0) * out_per_m;

    AiCostEstimate {
        total_files,
        files_to_analyze,
        batch_count,
        model: model.to_string(),
        estimated_input_tokens,
        estimated_output_tokens,
        estimated_cost_usd,
    }
}

pub async fn test_gemini_connection(api_key: &str, model: &str) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("يرجى إدخال مفتاح Gemini API أولاً".to_string());
    }
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("خطأ في إنشاء عميل HTTP: {e}"))?;

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    );

    let resp = client
        .post(&url)
        .header("x-goog-api-key", api_key.trim())
        .json(&json!({
            "contents": [{ "parts": [{ "text": "Reply with OK" }] }]
        }))
        .send()
        .await
        .map_err(|e| format!("فشل الاتصال بخادم Gemini: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("فشل التحقق (HTTP {status}): {body}"));
    }

    Ok(format!("تم الاتصال بنجاح بالنموذج {model} ✨"))
}

#[derive(Debug, Deserialize)]
struct AiFileSuggestion {
    id: String,
    #[serde(default)]
    semantic_meaning: String,
    #[serde(default)]
    target_category: String,
    #[serde(default)]
    target_year: Option<u32>,
    #[serde(default)]
    target_month: Option<u32>,
    #[serde(default)]
    suggested_clean_name: String,
}

#[derive(Debug, Deserialize)]
struct AiBatchResponse {
    #[serde(default)]
    executive_summary: String,
    #[serde(default)]
    files: Vec<AiFileSuggestion>,
}

fn category_to_rel_folder(cat: &str, year: u32, month: u32) -> String {
    let ym = format!("{year}\\{}", month_folder_name(month));
    match cat {
        "01_Logos" | "_Brand_Assets/01_Logos" | "_Brand_Assets\\01_Logos" => {
            "_Brand_Assets\\01_Logos".to_string()
        }
        "02_Fonts" | "_Brand_Assets/02_Fonts" | "_Brand_Assets\\02_Fonts" => {
            "_Brand_Assets\\02_Fonts".to_string()
        }
        "03_Colors_Guidelines" | "_Brand_Assets/03_Colors_Guidelines" => {
            "_Brand_Assets\\03_Colors_Guidelines".to_string()
        }
        "04_Mockups_References" | "_Brand_Assets/04_Mockups_References" => {
            "_Brand_Assets\\04_Mockups_References".to_string()
        }
        "00_Resources" => format!("{ym}\\00_Resources"),
        "01_Sources_PSD" => format!("{ym}\\01_Sources_PSD"),
        "01_Sources_AI" => format!("{ym}\\01_Sources_AI"),
        "02_In_Review" => format!("{ym}\\02_In_Review"),
        "03_Approved" => format!("{ym}\\03_Approved"),
        "_TEMP" => format!("{ym}\\_TEMP"),
        _ => format!("{ym}\\00_Resources"),
    }
}

pub async fn analyze_plan_with_gemini(
    api_key: &str,
    model: &str,
    mut plan: MigrationPlan,
) -> Result<MigrationPlan, String> {
    if api_key.trim().is_empty() {
        return Err("لم يتم ضبط مفتاح Gemini API في الإعدادات".to_string());
    }

    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("خطأ في HTTP: {e}"))?;

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    );

    let chunk_size = 60;
    let total_items = plan.items.len();
    let mut summaries = Vec::new();
    let mut folder_set: BTreeSet<String> = plan.precreated_folders.iter().cloned().collect();

    for start in (0..total_items).step_by(chunk_size) {
        let end = (start + chunk_size).min(total_items);
        let batch_meta: Vec<Value> = plan.items[start..end]
            .iter()
            .filter(|it| !it.user_modified)
            .map(|it| {
                json!({
                    "id": it.id,
                    "filename": it.filename,
                    "ext": it.extension,
                    "current_folder": it.target_rel_folder
                })
            })
            .collect();

        if batch_meta.is_empty() {
            continue;
        }

        let prompt = format!(
            "أنت خبير تنظيم ملفات استوديو تصميم إبداعي. حلل ملفات العميل '{}' وصنف كل ملف بدقة.\n\
            التصنيفات المسموحة لـ target_category هي فقط:\n\
            01_Logos, 02_Fonts, 03_Colors_Guidelines, 04_Mockups_References, 00_Resources, 01_Sources_PSD, 01_Sources_AI, 02_In_Review, 03_Approved, _TEMP.\n\
            أعد JSON صارم فقط بالشكل:\n\
            {{\"executive_summary\":\"ملخص عربي مختصر من جملتين\",\"files\":[{{\"id\":\"...\",\"semantic_meaning\":\"وصف عربي مختصر\",\"target_category\":\"...\",\"target_year\":2026,\"target_month\":3,\"suggested_clean_name\":\"same_or_cleaner_name.ext\"}}]}}\n\
            الملفات:\n{}",
            plan.client_name,
            serde_json::to_string(&batch_meta).unwrap_or_default()
        );

        let resp = client
            .post(&url)
            .header("x-goog-api-key", api_key.trim())
            .json(&json!({
                "contents": [{ "parts": [{ "text": prompt }] }],
                "generationConfig": {
                    "responseMimeType": "application/json",
                    "temperature": 0.2
                }
            }))
            .send()
            .await
            .map_err(|e| format!("فشل الاتصال بـ Gemini AI: {e}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let txt = resp.text().await.unwrap_or_default();
            return Err(format!("خطأ من Gemini (HTTP {status}): {txt}"));
        }

        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("تعذر قراءة استجابة Gemini: {e}"))?;

        let raw_text = body["candidates"][0]["content"]["parts"][0]["text"]
            .as_str()
            .unwrap_or("{}");

        let parsed: AiBatchResponse = serde_json::from_str(raw_text)
            .map_err(|e| format!("تعذر تحليل JSON من الذكاء الاصطناعي: {e}"))?;

        if !parsed.executive_summary.is_empty() {
            summaries.push(parsed.executive_summary);
        }

        for sug in parsed.files {
            if let Some(item) = plan.items.iter_mut().find(|x| x.id == sug.id) {
                if item.user_modified {
                    continue;
                }
                let fallback_year = Local::now().year() as u32;
                let fallback_month = Local::now().month();
                let y = sug
                    .target_year
                    .filter(|&y| (2010..=2040).contains(&y))
                    .unwrap_or(fallback_year);
                let m = sug
                    .target_month
                    .filter(|&m| (1..=12).contains(&m))
                    .unwrap_or(fallback_month);

                let rel_folder = category_to_rel_folder(&sug.target_category, y, m);
                folder_set.insert(rel_folder.clone());
                item.target_rel_folder = rel_folder;

                if !sug.semantic_meaning.trim().is_empty() {
                    item.semantic_meaning = sug.semantic_meaning.trim().to_string();
                }
                if !sug.suggested_clean_name.trim().is_empty() {
                    let safe = sanitize_windows_name(&sug.suggested_clean_name);
                    if !safe.is_empty() {
                        item.clean_name = safe;
                    }
                }
            }
        }
    }

    if !summaries.is_empty() {
        plan.ai_summary = summaries.join(" ");
    }
    plan.precreated_folders = folder_set.into_iter().collect();
    Ok(plan)
}

fn non_colliding_target(target: &Path) -> PathBuf {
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
        let name = if ext.is_empty() {
            format!("{stem}_({i})")
        } else {
            format!("{stem}_({i}).{ext}")
        };
        let cand = parent.join(name);
        if !cand.exists() {
            return cand;
        }
    }
    target.to_path_buf()
}

fn same_path_ci(a: &Path, b: &Path) -> bool {
    normalize_path_key(&a.to_string_lossy()) == normalize_path_key(&b.to_string_lossy())
}

fn is_cross_device_error(err: &std::io::Error) -> bool {
    // Windows ERROR_NOT_SAME_DEVICE = 17, Unix EXDEV = 18
    matches!(err.raw_os_error(), Some(17) | Some(18))
}

fn ensure_dir_tracking_created(
    dir: &Path,
    root: &Path,
    created_dirs: &mut Vec<String>,
    created_set: &mut HashSet<String>,
) -> std::io::Result<()> {
    if dir.exists() {
        return Ok(());
    }
    // Collect missing ancestors up to root so Undo knows exactly which folders were newly created
    let mut missing = Vec::new();
    let mut cur = dir;
    while !cur.exists() {
        missing.push(cur.to_path_buf());
        if same_path_ci(cur, root) {
            break;
        }
        match cur.parent() {
            Some(p) => cur = p,
            None => break,
        }
    }
    fs::create_dir_all(dir)?;
    for m in missing.into_iter().rev() {
        let key = normalize_path_key(&m.to_string_lossy());
        if created_set.insert(key) {
            created_dirs.push(m.to_string_lossy().to_string());
        }
    }
    Ok(())
}

fn move_file_safe(src: &Path, dst: &Path) -> std::io::Result<()> {
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(e) if is_cross_device_error(&e) => {
            fs::copy(src, dst)?;
            fs::remove_file(src)
        }
        Err(e) => Err(e),
    }
}

fn cleanup_empty_dirs_bottom_up(
    candidate_dirs: &HashSet<PathBuf>,
    root: &Path,
    protected_keys: &HashSet<String>,
) -> Vec<String> {
    let root_key = normalize_path_key(&root.to_string_lossy());
    let mut all_candidates = HashSet::<PathBuf>::new();

    for dir in candidate_dirs {
        let mut cur = dir.as_path();
        while let Some(parent) = cur.parent() {
            let cur_key = normalize_path_key(&cur.to_string_lossy());
            if cur_key == root_key || !cur_key.starts_with(&format!("{root_key}\\")) {
                break;
            }
            all_candidates.insert(cur.to_path_buf());
            cur = parent;
        }
    }

    // Sort deepest first (bottom-up)
    let mut sorted: Vec<PathBuf> = all_candidates.into_iter().collect();
    sorted.sort_by(|a, b| {
        b.components()
            .count()
            .cmp(&a.components().count())
            .then_with(|| b.as_os_str().len().cmp(&a.as_os_str().len()))
    });

    let mut removed = Vec::new();
    for dir in sorted {
        let key = normalize_path_key(&dir.to_string_lossy());
        if protected_keys.contains(&key) || !dir.exists() {
            continue;
        }
        if let Ok(mut entries) = fs::read_dir(&dir) {
            if entries.next().is_none() && fs::remove_dir(&dir).is_ok() {
                removed.push(dir.to_string_lossy().to_string());
            }
        }
    }
    removed
}

fn save_undo_session(undo_dir: &Path, session: &MigrationUndoSession) -> Result<(), String> {
    fs::create_dir_all(undo_dir).map_err(|e| format!("فشل إنشاء مجلد التراجع: {e}"))?;
    let path = undo_dir.join(format!("{}.json", session.session_id));
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(session)
        .map_err(|e| format!("فشل تسلسل سجل التراجع: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("فشل كتابة سجل التراجع: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("فشل حفظ سجل التراجع: {e}"))?;
    Ok(())
}

pub fn execute_migration_plan_with_undo<F>(
    undo_dir: &Path,
    store: Option<&AppStore>,
    plan: &MigrationPlan,
    mut on_progress: F,
) -> Result<MigrationExecutionResult, String>
where
    F: FnMut(MigrationProgressPayload),
{
    let source_root = Path::new(&plan.source_root);
    let target_root = Path::new(&plan.target_root);
    let is_in_place = same_path_ci(source_root, target_root);

    fs::create_dir_all(target_root)
        .map_err(|e| format!("فشل إنشاء مجلد الوجهة {}: {e}", plan.target_root))?;

    let mut created_dirs = Vec::new();
    let mut created_dirs_set = HashSet::new();
    let mut protected_target_dirs = HashSet::<String>::new();

    // Always build and protect the full approved standard folder hierarchy
    // (_Brand_Assets/* + active YYYY/MM_Month/*) in BOTH In-Place MOVE and COPY modes!
    for rel in &plan.precreated_folders {
        let full_dir = target_root.join(rel);
        let _ = ensure_dir_tracking_created(
            &full_dir,
            target_root,
            &mut created_dirs,
            &mut created_dirs_set,
        );
        let mut prot_cur = full_dir.as_path();
        while !same_path_ci(prot_cur, target_root) {
            protected_target_dirs.insert(normalize_path_key(&prot_cur.to_string_lossy()));
            match prot_cur.parent() {
                Some(p) => prot_cur = p,
                None => break,
            }
        }
    }

    let log_path = target_root.join("_migration_log.json");
    let mut log_file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .ok();

    let session_id = format!(
        "mig_{}_{}",
        Utc::now().format("%Y%m%d_%H%M%S"),
        &Uuid::new_v4().to_string()[..6]
    );

    let total = plan.items.len().max(1);
    let mut succeeded = 0usize;
    let mut unchanged = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();

    let mut undo_moves = Vec::new();
    let mut store_path_updates = Vec::new();
    let mut candidate_cleanup_dirs = HashSet::<PathBuf>::new();

    for (idx, item) in plan.items.iter().enumerate() {
        let percent = (((idx + 1) as f64 / total as f64) * 100.0).round() as u8;
        on_progress(MigrationProgressPayload {
            current: idx + 1,
            total: plan.items.len(),
            current_file: item.filename.clone(),
            percent,
        });

        if item.action.eq_ignore_ascii_case("SKIP") {
            skipped += 1;
            continue;
        }

        let src = Path::new(&item.source_path);
        if !src.exists() {
            failed += 1;
            errors.push(format!("{}: الملف المصدر غير موجود", item.filename));
            continue;
        }

        let dst_dir = target_root.join(&item.target_rel_folder);
        // Protect destination directory and its ancestors from empty-folder cleanup
        let mut prot_cur = dst_dir.as_path();
        while !same_path_ci(prot_cur, target_root) {
            protected_target_dirs.insert(normalize_path_key(&prot_cur.to_string_lossy()));
            match prot_cur.parent() {
                Some(p) => prot_cur = p,
                None => break,
            }
        }

        let safe_name = sanitize_windows_name(&item.clean_name);
        let final_name = if safe_name.is_empty() {
            item.filename.clone()
        } else {
            safe_name
        };
        let raw_dst = dst_dir.join(&final_name);

        // Guard 1: Check if file is already in exact target path (case-insensitive on Windows)
        if same_path_ci(src, &raw_dst) {
            let exact_same_name = src.file_name() == raw_dst.file_name();
            if exact_same_name {
                unchanged += 1;
                continue;
            }
            // Case-only rename in same directory: two-step rename via temporary sibling
            if item.action.eq_ignore_ascii_case("MOVE") {
                let tmp = dst_dir.join(format!("._case_{}_{}", &Uuid::new_v4().to_string()[..6], final_name));
                match fs::rename(src, &tmp).and_then(|_| fs::rename(&tmp, &raw_dst)) {
                    Ok(_) => {
                        succeeded += 1;
                        let dst_str = raw_dst.to_string_lossy().to_string();
                        undo_moves.push(UndoMoveEntry {
                            source: item.source_path.clone(),
                            target: dst_str.clone(),
                        });
                        store_path_updates.push((item.source_path.clone(), dst_str));
                    }
                    Err(e) => {
                        let _ = fs::rename(&tmp, src);
                        failed += 1;
                        errors.push(format!("{}: {e}", item.filename));
                    }
                }
                continue;
            }
        }

        if let Err(e) = ensure_dir_tracking_created(
            &dst_dir,
            target_root,
            &mut created_dirs,
            &mut created_dirs_set,
        ) {
            failed += 1;
            errors.push(format!("{}: {e}", item.filename));
            continue;
        }

        let dst = non_colliding_target(&raw_dst);
        let is_move = item.action.eq_ignore_ascii_case("MOVE");

        let op_res = if is_move {
            move_file_safe(src, &dst)
        } else {
            fs::copy(src, &dst).map(|_| ())
        };

        let (status, err_str) = match op_res {
            Ok(_) => {
                succeeded += 1;
                let dst_str = dst.to_string_lossy().to_string();
                if is_move {
                    if let Some(parent) = src.parent() {
                        candidate_cleanup_dirs.insert(parent.to_path_buf());
                    }
                    undo_moves.push(UndoMoveEntry {
                        source: item.source_path.clone(),
                        target: dst_str.clone(),
                    });
                    store_path_updates.push((item.source_path.clone(), dst_str));
                }
                ("SUCCESS", String::new())
            }
            Err(e) => {
                failed += 1;
                let reason = if matches!(e.raw_os_error(), Some(32) | Some(33))
                    || e.kind() == std::io::ErrorKind::PermissionDenied
                {
                    format!("الملف مفتوح أو مقفل ببرنامج آخر ({e})")
                } else {
                    e.to_string()
                };
                let msg = format!("{}: {reason}", item.filename);
                errors.push(msg.clone());
                ("FAILED", msg)
            }
        };

        if let Some(lf) = log_file.as_mut() {
            let entry = json!({
                "session_id": session_id,
                "timestamp": Utc::now().to_rfc3339(),
                "action": item.action,
                "source": item.source_path,
                "target": dst.to_string_lossy(),
                "status": status,
                "error": err_str
            });
            let _ = writeln!(lf, "{}", entry);
        }
    }

    // Bottom-up cleanup of strictly empty legacy directories in In-Place MOVE mode
    let removed_empty_dirs = if is_in_place && plan.cleanup_empty_dirs && !candidate_cleanup_dirs.is_empty() {
        cleanup_empty_dirs_bottom_up(&candidate_cleanup_dirs, source_root, &protected_target_dirs)
    } else {
        Vec::new()
    };

    // Sync moved file paths in AppStore (favorites, recents, design_tags)
    if let Some(st) = store {
        if !store_path_updates.is_empty() {
            let _ = st.sync_moved_file_paths(&store_path_updates);
        }
    }

    // Persist Undo journal when any MOVE operations occurred
    let can_undo = !undo_moves.is_empty();
    if can_undo {
        let session = MigrationUndoSession {
            session_id: session_id.clone(),
            client_name: plan.client_name.clone(),
            source_root: plan.source_root.clone(),
            target_root: plan.target_root.clone(),
            mode: plan.global_mode.clone(),
            created_at: Utc::now().to_rfc3339(),
            undone: false,
            moves: undo_moves,
            created_dirs,
            removed_empty_dirs: removed_empty_dirs.clone(),
        };
        let _ = save_undo_session(undo_dir, &session);
    }

    Ok(MigrationExecutionResult {
        session_id,
        target_root: plan.target_root.clone(),
        source_root: plan.source_root.clone(),
        is_in_place,
        succeeded,
        unchanged,
        skipped,
        failed,
        cleaned_empty_dirs: removed_empty_dirs.len(),
        can_undo,
        log_path: log_path.to_string_lossy().to_string(),
        errors,
    })
}

pub fn get_latest_undo_session_for_root(
    undo_dir: &Path,
    source_root: &str,
) -> Option<UndoSessionSummary> {
    let target_key = normalize_path_key(source_root);
    let entries = fs::read_dir(undo_dir).ok()?;
    let mut best: Option<MigrationUndoSession> = None;

    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&p) else {
            continue;
        };
        let Ok(sess) = serde_json::from_str::<MigrationUndoSession>(&raw) else {
            continue;
        };
        if sess.undone || sess.moves.is_empty() {
            continue;
        }
        if normalize_path_key(&sess.source_root) == target_key {
            let is_newer = best
                .as_ref()
                .map(|b| sess.created_at > b.created_at)
                .unwrap_or(true);
            if is_newer {
                best = Some(sess);
            }
        }
    }

    best.map(|s| UndoSessionSummary {
        session_id: s.session_id,
        client_name: s.client_name,
        source_root: s.source_root,
        created_at: s.created_at,
        moved_count: s.moves.len(),
    })
}

pub fn undo_migration_session(
    undo_dir: &Path,
    store: Option<&AppStore>,
    session_id: &str,
) -> Result<UndoExecutionResult, String> {
    let path = undo_dir.join(format!("{session_id}.json"));
    if !path.exists() {
        return Err("سجل التراجع غير موجود أو تم حذفه".to_string());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("تعذر قراءة سجل التراجع: {e}"))?;
    let mut session: MigrationUndoSession =
        serde_json::from_str(&raw).map_err(|e| format!("سجل التراجع تالف: {e}"))?;

    if session.undone {
        return Err("تم التراجع عن هذه العملية مسبقاً".to_string());
    }

    // Recreate any removed legacy empty dirs first
    for d in &session.removed_empty_dirs {
        let _ = fs::create_dir_all(d);
    }

    let mut restored_count = 0usize;
    let mut failed_count = 0usize;
    let mut errors = Vec::new();
    let mut reverse_store_updates = Vec::new();

    for mv in session.moves.iter().rev() {
        let cur_path = Path::new(&mv.target);
        let orig_path = Path::new(&mv.source);

        if !cur_path.exists() {
            failed_count += 1;
            errors.push(format!(
                "الملف غير موجود في المسار الجديد (ربما نُقل يدوياً): {}",
                mv.target
            ));
            continue;
        }

        if let Some(parent) = orig_path.parent() {
            if let Err(e) = fs::create_dir_all(parent) {
                failed_count += 1;
                errors.push(format!("{}: {e}", mv.source));
                continue;
            }
        }

        let dest = if same_path_ci(cur_path, orig_path) {
            // Case-only reversal
            let tmp = orig_path.with_file_name(format!(
                "._undo_{}",
                &Uuid::new_v4().to_string()[..6]
            ));
            match fs::rename(cur_path, &tmp).and_then(|_| fs::rename(&tmp, orig_path)) {
                Ok(_) => {
                    restored_count += 1;
                    reverse_store_updates.push((mv.target.clone(), mv.source.clone()));
                }
                Err(e) => {
                    let _ = fs::rename(&tmp, cur_path);
                    failed_count += 1;
                    errors.push(format!("{}: {e}", mv.target));
                }
            }
            continue;
        } else {
            non_colliding_target(orig_path)
        };

        match move_file_safe(cur_path, &dest) {
            Ok(_) => {
                restored_count += 1;
                reverse_store_updates
                    .push((mv.target.clone(), dest.to_string_lossy().to_string()));
            }
            Err(e) => {
                failed_count += 1;
                errors.push(format!("{}: {e}", mv.target));
            }
        }
    }

    // Remove newly created structure directories that are now completely empty (bottom-up)
    let mut created_paths: Vec<PathBuf> = session.created_dirs.iter().map(PathBuf::from).collect();
    created_paths.sort_by(|a, b| b.components().count().cmp(&a.components().count()));

    let mut cleaned_new_dirs = 0usize;
    for dir in created_paths {
        if dir.exists() {
            if let Ok(mut entries) = fs::read_dir(&dir) {
                if entries.next().is_none() && fs::remove_dir(&dir).is_ok() {
                    cleaned_new_dirs += 1;
                }
            }
        }
    }

    if let Some(st) = store {
        if !reverse_store_updates.is_empty() {
            let _ = st.sync_moved_file_paths(&reverse_store_updates);
        }
    }

    session.undone = true;
    let _ = save_undo_session(undo_dir, &session);

    Ok(UndoExecutionResult {
        session_id: session.session_id,
        restored_count,
        failed_count,
        cleaned_new_dirs,
        errors,
    })
}

pub fn post_migration_action(source_root: &str, action: &str) -> Result<String, String> {
    let src = Path::new(source_root);
    if !src.exists() {
        return Ok("المجلد الأصلي غير موجود مسبقاً".to_string());
    }
    match action {
        "KEEP" => Ok("تم الإبقاء على المجلد الأصلي والمجلد المنظم بأمان".to_string()),
        "ARCHIVE" => {
            let archive_path = format!("{}_Archive", source_root.trim_end_matches('\\'));
            fs::rename(src, &archive_path)
                .map_err(|e| format!("فشل أرشفة المجلد الأصلي: {e}"))?;
            Ok(format!("تمت الأرشفة إلى {archive_path}"))
        }
        "RECYCLE" => {
            trash::delete(src)
                .map_err(|e| format!("فشل نقل المجلد إلى سلة المحذوفات: {e}"))?;
            Ok("تم نقل المجلد الأصلي إلى سلة المحذوفات بأمان".to_string())
        }
        _ => Err("إجراء غير معروف".to_string()),
    }
}

const OS_JUNK_FILENAMES: &[&str] = &[
    "thumbs.db",
    "ehthumbs.db",
    "ehthumbs_vista.db",
    "desktop.ini",
    ".ds_store",
    ".localized",
    ".bridgesort",
    ".bridgelabels",
    ".bridgelabelsandratings",
    ".bridgecache",
    ".bridgecachet",
    "_migration_log.json",
    ".gitkeep",
];

fn is_os_or_hidden_junk(path: &Path, name: &str) -> bool {
    let lower = name.to_lowercase();
    // Known Windows / macOS / Adobe Bridge cache & metadata junk
    if OS_JUNK_FILENAMES.contains(&lower.as_str())
        || lower.starts_with("._")
        || lower.starts_with(".bridge")
    {
        return true;
    }

    // On Windows, treat files marked BOTH HIDDEN (0x2) and SYSTEM (0x4) as OS metadata junk
    // (these are invisible in Windows Explorer by default)
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if let Ok(meta) = fs::symlink_metadata(path) {
            let attrs = meta.file_attributes();
            const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
            const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
            if (attrs & FILE_ATTRIBUTE_HIDDEN) != 0 && (attrs & FILE_ATTRIBUTE_SYSTEM) != 0 {
                return true;
            }
        }
    }

    false
}

fn is_standard_organized_top_dir(name: &str) -> bool {
    if name.eq_ignore_ascii_case("_Brand_Assets") {
        return true;
    }
    name.len() == 4 && name.chars().all(|c| c.is_ascii_digit()) && name.starts_with("20")
}

#[derive(Default)]
struct DirInspectionSummary {
    real_files: usize,
    sample_real_names: Vec<String>,
    os_junk: Vec<String>,
    nested_dirs: usize,
}

/// Fast single-pass recursive bottom-up inspection (strictly O(N) across the subtree).
/// Never re-walks any subdirectory twice!
fn inspect_tree_single_pass(
    dir: &Path,
    protected_keys: &HashSet<String>,
    out_summaries: &mut std::collections::HashMap<PathBuf, DirInspectionSummary>,
) -> DirInspectionSummary {
    let mut acc = DirInspectionSummary::default();
    let Ok(entries) = fs::read_dir(dir) else {
        return acc;
    };

    for entry in entries.flatten() {
        let p = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };

        if ft.is_dir() {
            let child_key = normalize_path_key(&p.to_string_lossy());
            if protected_keys.contains(&child_key) {
                // Protected organized folder nested inside a legacy parent — treat parent as non-empty
                acc.real_files += 1;
                if acc.sample_real_names.len() < 5 {
                    acc.sample_real_names.push(format!(
                        "[مجلد منظم: {}]",
                        entry.file_name().to_string_lossy()
                    ));
                }
                continue;
            }
            acc.nested_dirs += 1;
            let child = inspect_tree_single_pass(&p, protected_keys, out_summaries);
            acc.real_files += child.real_files;
            acc.nested_dirs += child.nested_dirs;
            for n in child.sample_real_names {
                if acc.sample_real_names.len() < 5 {
                    acc.sample_real_names.push(n);
                }
            }
            for j in child.os_junk {
                if acc.os_junk.len() < 8 && !acc.os_junk.contains(&j) {
                    acc.os_junk.push(j);
                }
            }
        } else if ft.is_file() {
            let fname = entry.file_name().to_string_lossy().to_string();
            if is_os_or_hidden_junk(&p, &fname) {
                if acc.os_junk.len() < 8 && !acc.os_junk.contains(&fname) {
                    acc.os_junk.push(fname);
                }
            } else {
                acc.real_files += 1;
                if acc.sample_real_names.len() < 5 {
                    acc.sample_real_names.push(fname);
                }
            }
        }
    }

    out_summaries.insert(
        dir.to_path_buf(),
        DirInspectionSummary {
            real_files: acc.real_files,
            sample_real_names: acc.sample_real_names.clone(),
            os_junk: acc.os_junk.clone(),
            nested_dirs: acc.nested_dirs,
        },
    );
    acc
}

fn inspect_folder_emptiness_live(dir: &Path) -> (usize, Vec<String>, Vec<String>, usize) {
    let mut map = std::collections::HashMap::new();
    let empty_prot = HashSet::new();
    let s = inspect_tree_single_pass(dir, &empty_prot, &mut map);
    (s.real_files, s.sample_real_names, s.os_junk, s.nested_dirs)
}

/// Fast O(N) scanner for legacy/old folders inside `source_root`:
/// - Accurately distinguishes real user files from hidden OS/Adobe/Mac junk.
/// - Finds nested empty legacy subfolders even if a parent folder still contains a skipped file.
/// - Protects all standard organized folders (`_Brand_Assets`, `20xx/*`) and active destination folders.
pub fn scan_leftover_empty_folders(
    undo_dir: &Path,
    source_root: &str,
    session_id: Option<&str>,
) -> Result<Vec<LeftoverFolderCandidate>, String> {
    let root = Path::new(source_root);
    if !root.exists() || !root.is_dir() {
        return Err("مجلد العميل غير موجود".to_string());
    }

    let root_key = normalize_path_key(&root.to_string_lossy());
    let mut protected_keys = HashSet::<String>::new();

    // Protect destinations recorded in the latest undo session
    if let Some(sid) = session_id {
        let sess_path = undo_dir.join(format!("{sid}.json"));
        if let Ok(raw) = fs::read_to_string(&sess_path) {
            if let Ok(sess) = serde_json::from_str::<MigrationUndoSession>(&raw) {
                for created in &sess.created_dirs {
                    protected_keys.insert(normalize_path_key(created));
                }
                for mv in &sess.moves {
                    if let Some(mut cur) = Path::new(&mv.target).parent() {
                        while !same_path_ci(cur, root) {
                            protected_keys.insert(normalize_path_key(&cur.to_string_lossy()));
                            match cur.parent() {
                                Some(p) => cur = p,
                                None => break,
                            }
                        }
                    }
                }
            }
        }
    }

    // Collect top-level non-standard legacy folders inside `source_root`
    let mut legacy_top_dirs = Vec::new();
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let k = normalize_path_key(&p.to_string_lossy());
            if name.starts_with('.') || is_standard_organized_top_dir(&name) || protected_keys.contains(&k) {
                continue;
            }
            legacy_top_dirs.push(p);
        }
    }

    // Single-pass O(N) inspection of all legacy subtrees
    let mut summaries = std::collections::HashMap::<PathBuf, DirInspectionSummary>::new();
    for top in &legacy_top_dirs {
        inspect_tree_single_pass(top, &protected_keys, &mut summaries);
    }

    // Sort shallowest first so if a parent folder is already verified empty, we collapse its empty children cleanly,
    // while STILL surfacing empty subfolders inside a non-empty parent!
    let mut all_dirs: Vec<PathBuf> = summaries.keys().cloned().collect();
    all_dirs.sort_by_key(|p| p.components().count());

    let mut accepted_empty_roots: Vec<String> = Vec::new();
    let mut results = Vec::new();

    for dir in all_dirs {
        let dir_key = normalize_path_key(&dir.to_string_lossy());
        if dir_key == root_key || protected_keys.contains(&dir_key) {
            continue;
        }
        if accepted_empty_roots
            .iter()
            .any(|parent_key| dir_key.starts_with(&format!("{parent_key}\\")))
        {
            continue;
        }

        let Some(summary) = summaries.get(&dir) else {
            continue;
        };
        let is_verified_empty = summary.real_files == 0;

        // Only include non-empty folders if they are top-level legacy folders (avoid cluttering UI with every non-empty subfolder)
        let is_top_legacy = legacy_top_dirs.iter().any(|t| same_path_ci(t, &dir));
        if !is_verified_empty && !is_top_legacy {
            continue;
        }

        if is_verified_empty {
            accepted_empty_roots.push(dir_key);
        }

        let rel = dir
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| dir.to_string_lossy().to_string());

        results.push(LeftoverFolderCandidate {
            folder_path: dir.to_string_lossy().to_string(),
            relative_path: rel,
            is_verified_empty,
            remaining_real_files: summary.real_files,
            remaining_file_names: summary.sample_real_names.clone(),
            os_junk_files: summary.os_junk.clone(),
            nested_dirs_count: summary.nested_dirs,
        });
    }

    // Verified empty folders first, then protected non-empty top-level legacy folders
    results.sort_by(|a, b| {
        b.is_verified_empty
            .cmp(&a.is_verified_empty)
            .then_with(|| a.relative_path.cmp(&b.relative_path))
    });

    Ok(results)
}

/// Re-verifies every folder on disk right before deletion to guarantee 0 real user files are ever deleted.
pub fn delete_verified_empty_folders(
    undo_dir: &Path,
    source_root: &str,
    folder_paths: &[String],
    use_recycle_bin: bool,
    session_id: Option<&str>,
) -> Result<LeftoverCleanupResult, String> {
    let root = Path::new(source_root);
    let root_key = normalize_path_key(&root.to_string_lossy());

    let mut paths: Vec<PathBuf> = folder_paths.iter().map(PathBuf::from).collect();
    paths.sort_by(|a, b| b.components().count().cmp(&a.components().count()));

    let mut deleted_count = 0usize;
    let mut skipped_non_empty = 0usize;
    let mut deleted_list = Vec::new();
    let mut errors = Vec::new();

    for p in paths {
        if !p.exists() || !p.is_dir() {
            continue;
        }
        let key = normalize_path_key(&p.to_string_lossy());
        if key == root_key || !key.starts_with(&format!("{root_key}\\")) {
            errors.push(format!("مسار مرفوض خارج مجلد العميل: {}", p.display()));
            continue;
        }

        // Strict live re-verification on disk right before deletion!
        let (real_files, _, _, _) = inspect_folder_emptiness_live(&p);
        if real_files > 0 {
            skipped_non_empty += 1;
            continue;
        }

        let res = if use_recycle_bin {
            trash::delete(&p).map_err(|e| e.to_string())
        } else {
            fs::remove_dir_all(&p).map_err(|e| e.to_string())
        };

        match res {
            Ok(_) => {
                deleted_count += 1;
                deleted_list.push(p.to_string_lossy().to_string());
            }
            Err(e) => {
                errors.push(format!("{}: {e}", p.display()));
            }
        }
    }

    if !deleted_list.is_empty() {
        if let Some(sid) = session_id {
            let sess_path = undo_dir.join(format!("{sid}.json"));
            if let Ok(raw) = fs::read_to_string(&sess_path) {
                if let Ok(mut sess) = serde_json::from_str::<MigrationUndoSession>(&raw) {
                    for d in deleted_list {
                        if !sess.removed_empty_dirs.contains(&d) {
                            sess.removed_empty_dirs.push(d);
                        }
                    }
                    let _ = save_undo_session(undo_dir, &sess);
                }
            }
        }
    }

    Ok(LeftoverCleanupResult {
        deleted_count,
        skipped_non_empty,
        errors,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_test_root(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "overmind_org_test_{}_{}",
            label,
            &Uuid::new_v4().to_string()[..6]
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn test_in_place_move_cleanup_and_undo_roundtrip() {
        let root = make_temp_test_root("inplace");
        let client_dir = root.join("AcmeClient");
        let undo_dir = root.join("undo_sessions");
        let old_nested = client_dir.join("Old_Random").join("SubFolder");
        fs::create_dir_all(&old_nested).unwrap();

        let logo = old_nested.join("brand_logo.png");
        let psd = old_nested.join("campaign_2026_03.psd");
        fs::write(&logo, b"fake_png").unwrap();
        fs::write(&psd, b"fake_psd").unwrap();

        let scanned = scan_organizer_directory(&client_dir.to_string_lossy(), "SINGLE").unwrap();
        assert_eq!(scanned.len(), 1);
        let plan = build_heuristic_plan(&scanned[0], "MOVE");
        assert_eq!(plan.global_mode, "MOVE");
        assert_eq!(plan.target_root, plan.source_root);
        assert!(plan.cleanup_empty_dirs);

        let res = execute_migration_plan_with_undo(&undo_dir, None, &plan, |_| {}).unwrap();
        assert!(res.is_in_place);
        assert_eq!(res.succeeded, 2);
        assert_eq!(res.failed, 0);
        assert!(res.can_undo);
        assert!(res.cleaned_empty_dirs >= 2);
        // Old nested empty directories should be cleaned up
        assert!(!old_nested.exists());
        assert!(!client_dir.join("Old_Random").exists());
        // Files exist in their new organized folders inside same client_dir
        assert!(client_dir.join("_Brand_Assets\\01_Logos\\brand_logo.png").exists());

        // Re-running on already organized folder must produce unchanged=2, succeeded=0, NO _(1) duplicates!
        let scanned2 = scan_organizer_directory(&client_dir.to_string_lossy(), "SINGLE").unwrap();
        let plan2 = build_heuristic_plan(&scanned2[0], "MOVE");
        let res2 = execute_migration_plan_with_undo(&undo_dir, None, &plan2, |_| {}).unwrap();
        assert_eq!(res2.unchanged, 2);
        assert_eq!(res2.succeeded, 0);
        assert!(!client_dir.join("_Brand_Assets\\01_Logos\\brand_logo_(1).png").exists());

        // Latest undo session should be discoverable
        let latest = get_latest_undo_session_for_root(&undo_dir, &client_dir.to_string_lossy());
        assert!(latest.is_some());
        assert_eq!(latest.unwrap().session_id, res.session_id);

        // Execute 1-Click Undo -> restores exact original paths & cleans up newly created empty dirs
        let undo_res = undo_migration_session(&undo_dir, None, &res.session_id).unwrap();
        assert_eq!(undo_res.restored_count, 2);
        assert_eq!(undo_res.failed_count, 0);
        assert!(logo.exists());
        assert!(psd.exists());
        assert!(!client_dir.join("_Brand_Assets\\01_Logos").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_copy_mode_keeps_source_intouched() {
        let root = make_temp_test_root("copy");
        let client_dir = root.join("BetaClient");
        let undo_dir = root.join("undo_sessions");
        fs::create_dir_all(&client_dir).unwrap();
        let f = client_dir.join("poster_final.png");
        fs::write(&f, b"img").unwrap();

        let scanned = scan_organizer_directory(&client_dir.to_string_lossy(), "SINGLE").unwrap();
        let plan = build_heuristic_plan(&scanned[0], "COPY");
        assert_eq!(plan.global_mode, "COPY");
        assert!(plan.target_root.ends_with("_Organized"));

        let res = execute_migration_plan_with_undo(&undo_dir, None, &plan, |_| {}).unwrap();
        assert!(!res.is_in_place);
        assert_eq!(res.succeeded, 1);
        assert!(f.exists()); // Original untouched!
        assert!(Path::new(&plan.target_root).exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_leftover_empty_folder_verification_and_protection() {
        let root = make_temp_test_root("leftover");
        let client_dir = root.join("GammaClient");
        let undo_dir = root.join("undo_sessions");

        // Folder 1: has a moved file + leftover Windows Thumbs.db + macOS ._ fork + Adobe .BridgeSort
        let old_with_junk = client_dir.join("Old_Photos");
        fs::create_dir_all(&old_with_junk).unwrap();
        fs::write(old_with_junk.join("shot_2026_03.jpg"), b"jpg").unwrap();
        fs::write(old_with_junk.join("Thumbs.db"), b"windows_thumb_cache").unwrap();
        fs::write(old_with_junk.join("._shot_2026_03.jpg"), b"mac_fork").unwrap();
        fs::write(old_with_junk.join(".BridgeSort"), b"adobe_bridge").unwrap();

        // Folder 2: has a file that we will SKIP + an empty nested subfolder inside it
        let old_with_skipped = client_dir.join("Keep_Me");
        let empty_nested_inside_kept = old_with_skipped.join("Empty_Sub");
        fs::create_dir_all(&empty_nested_inside_kept).unwrap();
        fs::write(old_with_skipped.join("contract.docx"), b"doc").unwrap();

        let scanned = scan_organizer_directory(&client_dir.to_string_lossy(), "SINGLE").unwrap();
        let mut plan = build_heuristic_plan(&scanned[0], "MOVE");
        for it in &mut plan.items {
            if it.filename == "contract.docx" {
                it.action = "SKIP".to_string();
            }
        }

        let res = execute_migration_plan_with_undo(&undo_dir, None, &plan, |_| {}).unwrap();
        assert_eq!(res.succeeded, 1);
        assert_eq!(res.skipped, 1);
        // Full approved _Brand_Assets structure MUST exist even when no brand files were present!
        assert!(client_dir.join("_Brand_Assets\\01_Logos").exists());
        assert!(client_dir.join("_Brand_Assets\\02_Fonts").exists());
        assert!(client_dir.join("_Brand_Assets\\03_Colors_Guidelines").exists());
        assert!(client_dir.join("_Brand_Assets\\04_Mockups_References").exists());

        let leftovers = scan_leftover_empty_folders(
            &undo_dir,
            &client_dir.to_string_lossy(),
            Some(&res.session_id),
        )
        .unwrap();

        // Standard _Brand_Assets must NEVER appear as a leftover!
        assert!(!leftovers.iter().any(|x| x.relative_path.contains("_Brand_Assets")));

        let junk_entry = leftovers.iter().find(|x| x.relative_path == "Old_Photos").unwrap();
        assert!(junk_entry.is_verified_empty);
        assert_eq!(junk_entry.remaining_real_files, 0);
        assert!(junk_entry.os_junk_files.len() >= 3);

        // Nested empty subfolder inside Keep_Me MUST be surfaced as verified empty!
        let nested_empty = leftovers
            .iter()
            .find(|x| x.relative_path == "Keep_Me\\Empty_Sub")
            .unwrap();
        assert!(nested_empty.is_verified_empty);

        let keep_entry = leftovers.iter().find(|x| x.relative_path == "Keep_Me").unwrap();
        assert!(!keep_entry.is_verified_empty);
        assert_eq!(keep_entry.remaining_real_files, 1);
        assert_eq!(keep_entry.remaining_file_names, vec!["contract.docx".to_string()]);

        let del_res = delete_verified_empty_folders(
            &undo_dir,
            &client_dir.to_string_lossy(),
            &[
                junk_entry.folder_path.clone(),
                nested_empty.folder_path.clone(),
                keep_entry.folder_path.clone(),
            ],
            false,
            Some(&res.session_id),
        )
        .unwrap();

        assert_eq!(del_res.deleted_count, 2);
        assert_eq!(del_res.skipped_non_empty, 1);
        assert!(!old_with_junk.exists());
        assert!(!empty_nested_inside_kept.exists());
        assert!(old_with_skipped.exists());
        assert!(old_with_skipped.join("contract.docx").exists());

        let _ = fs::remove_dir_all(&root);
    }
}
