use chrono::{DateTime, Datelike, Local, Utc};
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use super::client_manager::{
    month_folder_name, sanitize_windows_name, BRAND_ASSETS_SUBFOLDERS, MONTH_WORKFLOW_SUBFOLDERS,
};
use super::media::format_bytes;

pub const AVAILABLE_GEMINI_MODELS: &[&str] = &[
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-pro",
    "gemini-2.0-flash",
];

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
    pub target_rel_folder: String, // e.g., "_Brand_Assets\\01_Logos" or "2026\\03_March\\01_Sources_PSD"
    pub action: String,            // "COPY" | "MOVE" | "SKIP"
    pub semantic_meaning: String,
    pub user_modified: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationPlan {
    pub client_name: String,
    pub source_root: String,
    pub target_root: String,
    pub global_mode: String, // "COPY" | "MOVE"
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
    pub target_root: String,
    pub source_root: String,
    pub succeeded: usize,
    pub skipped: usize,
    pub failed: usize,
    pub log_path: String,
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

pub fn scan_organizer_directory(dir_path: &str, mode: &str) -> Result<Vec<ScannedClientFolder>, String> {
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

    // Brand assets detection
    if lower_name.contains("logo") || lower_path.contains("logo") || lower_name.contains("شعار") {
        return (
            "_Brand_Assets\\01_Logos".to_string(),
            "شعار الهوية البصرية".to_string(),
        );
    }
    if matches!(ext, "ttf" | "otf" | "woff" | "woff2")
        || lower_path.contains("font")
        || lower_path.contains("خطوط")
    {
        return ("_Brand_Assets\\02_Fonts".to_string(), "ملف خط للعميل".to_string());
    }
    if lower_name.contains("guideline")
        || lower_name.contains("brandbook")
        || lower_name.contains("palette")
        || lower_name.contains("هوية")
    {
        return (
            "_Brand_Assets\\03_Colors_Guidelines".to_string(),
            "دليل الهوية والألوان".to_string(),
        );
    }
    if lower_name.contains("mockup") || lower_path.contains("mockup") || lower_name.contains("موكاب")
    {
        return (
            "_Brand_Assets\\04_Mockups_References".to_string(),
            "موكاب / مرجع بصري".to_string(),
        );
    }

    let ym_prefix = format!("{}\\{}", file.detected_year, month_folder_name(file.detected_month));

    if lower_name.contains("temp") || lower_name.contains("tmp") || lower_name.contains("backup") || ext == "tmp" {
        return (format!("{ym_prefix}\\_TEMP"), "ملف مؤقت".to_string());
    }
    if matches!(ext, "psd" | "psb") {
        return (format!("{ym_prefix}\\01_Sources_PSD"), "ملف مصدر فوتوشوب".to_string());
    }
    if matches!(ext, "ai" | "eps" | "svg" | "cdr") {
        return (format!("{ym_prefix}\\01_Sources_AI"), "ملف مصدر فيكتور".to_string());
    }
    if lower_name.contains("final")
        || lower_name.contains("approved")
        || lower_name.contains("معتمد")
        || lower_name.contains("نهائي")
        || lower_path.contains("03_approved")
    {
        return (format!("{ym_prefix}\\03_Approved"), "تصميم معتمد نهائي".to_string());
    }
    if lower_name.contains("review")
        || lower_name.contains("preview")
        || lower_name.contains("مراجعة")
        || lower_path.contains("02_in_review")
        || matches!(ext, "png" | "jpg" | "jpeg" | "webp" | "mp4" | "mov")
    {
        return (format!("{ym_prefix}\\02_In_Review"), "مخرجات للمراجعة".to_string());
    }

    (format!("{ym_prefix}\\00_Resources"), "مواد ومصادر خام".to_string())
}

pub fn build_heuristic_plan(client: &ScannedClientFolder, global_mode: &str) -> MigrationPlan {
    let mode = if global_mode.eq_ignore_ascii_case("MOVE") {
        "MOVE"
    } else {
        "COPY"
    };
    let target_root = format!("{}_Organized", client.folder_path);

    let mut folder_set = BTreeSet::new();
    for sub in BRAND_ASSETS_SUBFOLDERS {
        folder_set.insert(format!("_Brand_Assets\\{sub}"));
    }

    let mut items = Vec::with_capacity(client.files.len());
    for f in &client.files {
        let (target_rel_folder, meaning) = heuristic_category(f);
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
        ai_summary: String::new(),
        precreated_folders: folder_set.into_iter().collect(),
        items,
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

/// Batched Gemini semantic analysis — handles unlimited files in chunks of 60 and preserves manual user edits!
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
                let y = sug.target_year.filter(|&y| (2010..=2040).contains(&y)).unwrap_or(fallback_year);
                let m = sug.target_month.filter(|&m| (1..=12).contains(&m)).unwrap_or(fallback_month);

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

pub fn execute_migration_plan<F>(
    plan: &MigrationPlan,
    mut on_progress: F,
) -> Result<MigrationExecutionResult, String>
where
    F: FnMut(MigrationProgressPayload),
{
    let target_root = Path::new(&plan.target_root);
    fs::create_dir_all(target_root)
        .map_err(|e| format!("فشل إنشاء مجلد الوجهة {}: {e}", plan.target_root))?;

    for rel in &plan.precreated_folders {
        let _ = fs::create_dir_all(target_root.join(rel));
    }

    let log_path = target_root.join("_migration_log.json");
    let mut log_file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .ok();

    let total = plan.items.len().max(1);
    let mut succeeded = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();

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
        let dst_dir = target_root.join(&item.target_rel_folder);
        if let Err(e) = fs::create_dir_all(&dst_dir) {
            failed += 1;
            errors.push(format!("{}: {e}", item.filename));
            continue;
        }

        let safe_name = sanitize_windows_name(&item.clean_name);
        let final_name = if safe_name.is_empty() {
            item.filename.clone()
        } else {
            safe_name
        };
        let dst = non_colliding_target(&dst_dir.join(final_name));

        let op_res = if item.action.eq_ignore_ascii_case("MOVE") {
            fs::rename(src, &dst).or_else(|_| {
                fs::copy(src, &dst)?;
                fs::remove_file(src)
            })
        } else {
            fs::copy(src, &dst).map(|_| ())
        };

        let (status, err_str) = match op_res {
            Ok(_) => {
                succeeded += 1;
                ("SUCCESS", String::new())
            }
            Err(e) => {
                failed += 1;
                let msg = format!("{}: {e}", item.filename);
                errors.push(msg.clone());
                ("FAILED", msg)
            }
        };

        if let Some(lf) = log_file.as_mut() {
            let entry = json!({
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

    Ok(MigrationExecutionResult {
        target_root: plan.target_root.clone(),
        source_root: plan.source_root.clone(),
        succeeded,
        skipped,
        failed,
        log_path: log_path.to_string_lossy().to_string(),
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
