use chrono::Utc;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use super::backup;
use super::media::format_bytes;
use super::store::{AppStore, SettingsPatch};

pub const OFFICIAL_UPDATE_REPO: &str = "khalilkorichi/OvermindStudio";

/// Cleans up leftover `.exe.bak` binary from a previously completed safe update.
pub fn cleanup_old_update_artifacts() {
    if let Ok(cur) = std::env::current_exe() {
        let bak = cur.with_extension("exe.bak");
        if bak.exists() {
            let _ = fs::remove_file(bak);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub published_at: String,
    pub download_url: String,
    pub asset_name: String,
    pub asset_size_bytes: u64,
    pub asset_size_human: String,
    pub expected_sha256: Option<String>,
    pub html_url: String,
    pub source_type: String, // "github" | "local"
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgressPayload {
    pub stage: String, // "backing_up" | "downloading" | "verifying" | "installing"
    pub percent: u8,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
struct LocalReleaseManifest {
    version: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    published_at: String,
    exe_path: String,
    #[serde(default)]
    sha256: Option<String>,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let cleaned = v.trim().trim_start_matches('v').trim_start_matches('V');
    let main_part = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = main_part.split('.');
    let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor, patch)
}

fn is_newer(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

fn normalize_github_repo(input: &str) -> Option<String> {
    let trimmed = input.trim().trim_end_matches('/').trim_end_matches(".git");
    if let Some(rest) = trimmed
        .strip_prefix("https://github.com/")
        .or_else(|| trimmed.strip_prefix("http://github.com/"))
    {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
        if parts.len() >= 2 {
            return Some(format!("{}/{}", parts[0], parts[1]));
        }
    }
    let parts: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() == 2 && !trimmed.contains('\\') && !trimmed.contains(':') {
        return Some(format!("{}/{}", parts[0], parts[1]));
    }
    None
}

fn extract_sha256_from_notes(notes: &str) -> Option<String> {
    let re = regex::Regex::new(r#"(?i)sha-?256[:\s`"'*=]+([a-f0-9]{64})"#).ok()?;
    re.captures(notes).map(|c| c[1].to_lowercase())
}

pub async fn check_for_updates(
    store: &AppStore,
    repo_override: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let (saved_repo, token, _) = store.get_update_credentials();
    let raw_repo = repo_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let s = saved_repo.trim().to_string();
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        })
        .unwrap_or_else(|| OFFICIAL_UPDATE_REPO.to_string());

    let current_version = env!("CARGO_PKG_VERSION").to_string();

    // Support local/network directory feed containing latest.json
    let local_path = Path::new(&raw_repo);
    if local_path.exists() && local_path.is_dir() {
        let manifest_path = local_path.join("latest.json");
        let raw = fs::read_to_string(&manifest_path)
            .map_err(|e| format!("تعذر قراءة latest.json من المجلد المحلي: {e}"))?;
        let manifest: LocalReleaseManifest = serde_json::from_str(&raw)
            .map_err(|e| format!("تنسيق latest.json غير صالح: {e}"))?;

        let exe_full = if Path::new(&manifest.exe_path).is_absolute() {
            PathBuf::from(&manifest.exe_path)
        } else {
            local_path.join(&manifest.exe_path)
        };
        let size = fs::metadata(&exe_full).map(|m| m.len()).unwrap_or(0);
        let asset_name = exe_full
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("overmind-studio.exe")
            .to_string();

        let _ = store.apply_settings_patch(SettingsPatch {
            last_update_check: Some(Utc::now().to_rfc3339()),
            ..Default::default()
        });

        return Ok(UpdateCheckResult {
            update_available: is_newer(&manifest.version, &current_version),
            current_version,
            latest_version: manifest.version.trim_start_matches('v').to_string(),
            release_name: if manifest.name.is_empty() {
                format!("إصدار {}", manifest.version)
            } else {
                manifest.name
            },
            release_notes: manifest.notes,
            published_at: manifest.published_at,
            download_url: exe_full.to_string_lossy().to_string(),
            asset_name,
            asset_size_bytes: size,
            asset_size_human: format_bytes(size),
            expected_sha256: manifest.sha256.map(|s| s.to_lowercase()),
            html_url: raw_repo,
            source_type: "local".to_string(),
        });
    }

    // GitHub Releases API
    let slug = normalize_github_repo(&raw_repo).ok_or_else(|| {
        "صيغة المستودع غير صالحة. استخدم owner/repo أو رابط GitHub أو مسار مجلد محلي."
            .to_string()
    })?;

    let client = Client::builder()
        .user_agent("OvermindStudio-Updater/1.0")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("خطأ في إنشاء عميل الاتصال: {e}"))?;

    let url = format!("https://api.github.com/repos/{slug}/releases/latest");
    let mut req = client.get(&url).header("Accept", "application/vnd.github+json");
    if !token.is_empty() {
        req = req.header("Authorization", format!("Bearer {token}"));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("فشل الاتصال بمستودع التحديثات: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Err(
            "لم يتم العثور على إصدارات منشورة (Releases) في هذا المستودع حتى الآن.".to_string(),
        );
    }
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("فشل فحص التحديثات (HTTP {status}): {body}"));
    }

    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("تعذر قراءة استجابة المستودع: {e}"))?;

    let tag = json["tag_name"].as_str().unwrap_or("0.0.0").to_string();
    let latest_version = tag.trim_start_matches('v').trim_start_matches('V').to_string();
    let release_name = json["name"].as_str().unwrap_or(&tag).to_string();
    let release_notes = json["body"].as_str().unwrap_or("").to_string();
    let published_at = json["published_at"].as_str().unwrap_or("").to_string();
    let html_url = json["html_url"].as_str().unwrap_or("").to_string();

    let assets = json["assets"].as_array().cloned().unwrap_or_default();

    // Prefer exact overmind-studio.exe, otherwise any .exe asset
    let chosen_asset = assets
        .iter()
        .find(|a| {
            let n = a["name"].as_str().unwrap_or("").to_lowercase();
            n == "overmind-studio.exe"
        })
        .or_else(|| {
            assets.iter().find(|a| {
                let n = a["name"].as_str().unwrap_or("").to_lowercase();
                n.ends_with(".exe")
            })
        });

    let (download_url, asset_name, asset_size_bytes) = if let Some(a) = chosen_asset {
        // For private repos with token, use API asset URL; for public repos use browser_download_url
        let dl = if !token.is_empty() {
            a["url"]
                .as_str()
                .or_else(|| a["browser_download_url"].as_str())
                .unwrap_or("")
        } else {
            a["browser_download_url"].as_str().unwrap_or("")
        };
        (
            dl.to_string(),
            a["name"].as_str().unwrap_or("overmind-studio.exe").to_string(),
            a["size"].as_u64().unwrap_or(0),
        )
    } else {
        (String::new(), String::new(), 0)
    };

    let expected_sha256 = extract_sha256_from_notes(&release_notes);

    let _ = store.apply_settings_patch(SettingsPatch {
        last_update_check: Some(Utc::now().to_rfc3339()),
        ..Default::default()
    });

    Ok(UpdateCheckResult {
        update_available: is_newer(&latest_version, &current_version),
        current_version,
        latest_version,
        release_name,
        release_notes,
        published_at,
        download_url,
        asset_name,
        asset_size_bytes,
        asset_size_human: format_bytes(asset_size_bytes),
        expected_sha256,
        html_url,
        source_type: "github".to_string(),
    })
}

fn verify_pe_and_sha256(file_path: &Path, expected_sha256: Option<&str>) -> Result<(), String> {
    let mut f = File::open(file_path).map_err(|e| format!("تعذر فتح ملف التحديث للتحقق: {e}"))?;
    let mut magic = [0u8; 2];
    f.read_exact(&mut magic)
        .map_err(|_| "ملف التحديث فارغ أو تالف".to_string())?;
    if &magic != b"MZ" {
        return Err("الملف المحمّل ليس ملفاً تنفيذياً صالحاً لنظام ويندوز (PE Header غير صالح)".to_string());
    }

    if let Some(expected) = expected_sha256 {
        let mut f2 = File::open(file_path).map_err(|e| format!("فشل التحقق من البصمة: {e}"))?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 65536];
        loop {
            let n = f2.read(&mut buf).map_err(|e| format!("خطأ قراءة: {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        let actual = format!("{:x}", hasher.finalize());
        if actual != expected.to_lowercase() {
            return Err(format!(
                "فشل التحقق من سلامة الملف (SHA-256 غير متطابق). تم إلغاء التحديث لحماية جهازك."
            ));
        }
    }
    Ok(())
}

pub async fn download_and_prepare_update<F>(
    store: &AppStore,
    info: &UpdateCheckResult,
    mut on_progress: F,
) -> Result<String, String>
where
    F: FnMut(UpdateProgressPayload),
{
    if info.download_url.is_empty() {
        return Err("لا يوجد ملف تنفيذي (.exe) مرفق بهذا الإصدار في المستودع.".to_string());
    }

    let (_, token, auto_backup) = store.get_update_credentials();

    // 1. Pre-update safety backup of user data + templates
    let mut backup_id = String::new();
    if auto_backup {
        on_progress(UpdateProgressPayload {
            stage: "backing_up".to_string(),
            percent: 5,
            downloaded_bytes: 0,
            total_bytes: info.asset_size_bytes,
            message: "جاري إنشاء نسخة احتياطية آمنة لبياناتك وقوالبك قبل التحديث...".to_string(),
        });
        let b = backup::create_backup(store, &format!("قبل التحديث إلى v{}", info.latest_version))?;
        backup_id = b.id;
    }

    let updates_dir = store.base_dir().join("updates");
    fs::create_dir_all(&updates_dir).map_err(|e| format!("تعذر إنشاء مجلد التحديثات: {e}"))?;
    let staged_exe = updates_dir.join(format!("overmind-studio-v{}.exe", info.latest_version));

    // 2. Download or copy executable with live progress
    if info.source_type == "local" {
        on_progress(UpdateProgressPayload {
            stage: "downloading".to_string(),
            percent: 50,
            downloaded_bytes: 0,
            total_bytes: info.asset_size_bytes,
            message: "جاري نسخ الإصدار الجديد...".to_string(),
        });
        fs::copy(&info.download_url, &staged_exe)
            .map_err(|e| format!("فشل نسخ ملف التحديث المحلي: {e}"))?;
    } else {
        let client = Client::builder()
            .user_agent("OvermindStudio-Updater/1.0")
            .timeout(std::time::Duration::from_secs(300))
            .build()
            .map_err(|e| format!("خطأ HTTP: {e}"))?;

        let mut req = client.get(&info.download_url);
        if !token.is_empty() {
            req = req
                .header("Authorization", format!("Bearer {token}"))
                .header("Accept", "application/octet-stream");
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("فشل تحميل التحديث: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("فشل تحميل ملف التحديث (HTTP {})", resp.status()));
        }

        let total = resp.content_length().unwrap_or(info.asset_size_bytes);
        let mut out = File::create(&staged_exe)
            .map_err(|e| format!("تعذر إنشاء ملف التحديث المؤقت: {e}"))?;

        let mut downloaded = 0u64;
        let mut stream = resp.bytes_stream();
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| format!("انقطع التحميل: {e}"))?;
            out.write_all(&chunk)
                .map_err(|e| format!("خطأ كتابة على القرص: {e}"))?;
            downloaded += chunk.len() as u64;

            let pct = if total > 0 {
                (10.0 + (downloaded as f64 / total as f64) * 75.0).min(85.0) as u8
            } else {
                50
            };
            on_progress(UpdateProgressPayload {
                stage: "downloading".to_string(),
                percent: pct,
                downloaded_bytes: downloaded,
                total_bytes: total,
                message: format!(
                    "جاري تحميل v{} ({} / {})",
                    info.latest_version,
                    format_bytes(downloaded),
                    format_bytes(total)
                ),
            });
        }
        out.flush().map_err(|e| format!("خطأ إنهاء الكتابة: {e}"))?;
    }

    // 3. Verify integrity (PE header + SHA-256 if provided)
    on_progress(UpdateProgressPayload {
        stage: "verifying".to_string(),
        percent: 90,
        downloaded_bytes: info.asset_size_bytes,
        total_bytes: info.asset_size_bytes,
        message: "جاري التحقق من سلامة الملف التنفيذي...".to_string(),
    });
    if let Err(e) = verify_pe_and_sha256(&staged_exe, info.expected_sha256.as_deref()) {
        let _ = fs::remove_file(&staged_exe);
        return Err(e);
    }

    // 4. Write detached atomic swapper script with automatic binary rollback
    on_progress(UpdateProgressPayload {
        stage: "installing".to_string(),
        percent: 98,
        downloaded_bytes: info.asset_size_bytes,
        total_bytes: info.asset_size_bytes,
        message: "جاري تطبيق التحديث وإعادة تشغيل البرنامج بأمان...".to_string(),
    });

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("تعذر تحديد مسار البرنامج الحالي: {e}"))?;
    let current_pid = std::process::id();
    let backup_exe = current_exe.with_extension("exe.bak");
    let script_path = updates_dir.join("apply_update.cmd");

    let script = format!(
        "@echo off\r\n\
         chcp 65001 >nul\r\n\
         set \"PID={current_pid}\"\r\n\
         set \"CUR={cur}\"\r\n\
         set \"NEW={new_exe}\"\r\n\
         set \"BAK={bak}\"\r\n\
         set /a RETRIES=0\r\n\
         :waitloop\r\n\
         tasklist /FI \"PID eq %PID%\" 2>NUL | find /I \"%PID%\" >NUL\r\n\
         if not errorlevel 1 (\r\n\
             set /a RETRIES+=1\r\n\
             if %RETRIES% GTR 30 goto swap\r\n\
             timeout /t 1 /nobreak >nul\r\n\
             goto waitloop\r\n\
         )\r\n\
         :swap\r\n\
         if exist \"%BAK%\" del /f /q \"%BAK%\" >nul 2>&1\r\n\
         move /y \"%CUR%\" \"%BAK%\" >nul 2>&1\r\n\
         if errorlevel 1 goto rollback\r\n\
         move /y \"%NEW%\" \"%CUR%\" >nul 2>&1\r\n\
         if errorlevel 1 goto rollback\r\n\
         start \"\" \"%CUR%\"\r\n\
         del /f /q \"%~f0\" >nul 2>&1\r\n\
         exit /b 0\r\n\
         :rollback\r\n\
         if exist \"%BAK%\" move /y \"%BAK%\" \"%CUR%\" >nul 2>&1\r\n\
         start \"\" \"%CUR%\"\r\n\
         exit /b 1\r\n",
        cur = current_exe.to_string_lossy(),
        new_exe = staged_exe.to_string_lossy(),
        bak = backup_exe.to_string_lossy(),
    );

    fs::write(&script_path, script)
        .map_err(|e| format!("فشل إنشاء سكريبت التبديل الآمن: {e}"))?;

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const DETACHED_PROCESS: u32 = 0x00000008;
        Command::new("cmd")
            .args(["/C", &script_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
            .spawn()
            .map_err(|e| format!("تعذر تشغيل مثبت التحديث: {e}"))?;
    }

    Ok(backup_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_comparison() {
        assert!(is_newer("1.2.0", "1.1.0"));
        assert!(is_newer("v2.0.0", "1.9.9"));
        assert!(is_newer("1.2.1", "1.2.0"));
        assert!(!is_newer("1.2.0", "1.2.0"));
        assert!(!is_newer("1.1.9", "1.2.0"));
    }

    #[test]
    fn test_sha256_extraction_from_markdown() {
        let hash = "a".repeat(64);
        let md = format!("### Release v1.2.0\n- SHA256: `{hash}`\n");
        assert_eq!(extract_sha256_from_notes(&md), Some(hash.clone()));

        let plain = format!("SHA-256: {hash}");
        assert_eq!(extract_sha256_from_notes(&plain), Some(hash));
    }

    #[test]
    fn test_normalize_github_repo() {
        assert_eq!(
            normalize_github_repo("khalilkorichi/OvermindStudio"),
            Some("khalilkorichi/OvermindStudio".to_string())
        );
        assert_eq!(
            normalize_github_repo("https://github.com/khalilkorichi/OvermindStudio.git"),
            Some("khalilkorichi/OvermindStudio".to_string())
        );
        assert_eq!(normalize_github_repo("H:\\LocalReleases"), None);
    }

    #[test]
    fn test_pe_and_sha256_verification() {
        let tmp_dir = std::env::temp_dir().join("overmind_updater_test");
        let _ = fs::create_dir_all(&tmp_dir);
        let bad_file = tmp_dir.join("bad.exe");
        fs::write(&bad_file, b"<html>404</html>").unwrap();
        assert!(verify_pe_and_sha256(&bad_file, None).is_err());

        let good_file = tmp_dir.join("good.exe");
        let bytes = b"MZ\x90\x00test_pe_payload";
        fs::write(&good_file, bytes).unwrap();
        let expected = format!("{:x}", Sha256::digest(bytes));
        assert!(verify_pe_and_sha256(&good_file, Some(&expected)).is_ok());
        assert!(verify_pe_and_sha256(&good_file, Some(&"0".repeat(64))).is_err());

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
