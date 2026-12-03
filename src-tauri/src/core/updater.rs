use chrono::Utc;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

use super::backup;
use super::media::format_bytes;
use super::store::{AppStore, SettingsPatch};

pub const OFFICIAL_UPDATE_REPO: &str = "khalilkorichi/OvermindStudio";

const APPLY_UPDATE_FLAG: &str = "--apply-update";
const STATUS_FILENAME: &str = "last_update_status.json";
const LOG_FILENAME: &str = "last_update.log";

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateResultRecord {
    pub status: String, // "success" | "failed"
    pub from_version: String,
    pub to_version: String,
    #[serde(default)]
    pub error: Option<String>,
    pub timestamp: String,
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

#[derive(Debug, Clone, PartialEq, Eq)]
struct HelperArgs {
    pid: u32,
    current_exe: PathBuf,
    new_exe: PathBuf,
    staged_exe: Option<PathBuf>,
    status_path: Option<PathBuf>,
    log_path: Option<PathBuf>,
    from_version: String,
    to_version: String,
}

fn append_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut os = OsString::from(path.as_os_str());
    os.push(suffix);
    PathBuf::from(os)
}

/// Cleans up leftover `.bak`, `.new`, helper binaries, and legacy `.cmd` files from completed updates.
pub fn cleanup_old_update_artifacts(base_dir: &Path) {
    if let Ok(cur) = std::env::current_exe() {
        for suffix in [".bak", ".new"] {
            let candidate = append_suffix(&cur, suffix);
            if candidate.exists() {
                let _ = fs::remove_file(candidate);
            }
        }
        // Also clean legacy `.exe.bak` if different
        let legacy_bak = cur.with_extension("exe.bak");
        if legacy_bak.exists() {
            let _ = fs::remove_file(legacy_bak);
        }
    }

    let updates_dir = base_dir.join("updates");
    if let Ok(entries) = fs::read_dir(&updates_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name == "apply_update.cmd"
                || (name.starts_with("overmind-updater-") && name.ends_with(".exe"))
                || (name.starts_with("overmind-studio-v") && name.ends_with(".exe"))
            {
                let _ = fs::remove_file(&p);
            }
        }
    }
}

/// Reads and consumes the status of the most recently completed update (shown once on app boot).
pub fn take_last_update_status(base_dir: &Path) -> Option<UpdateResultRecord> {
    let status_path = base_dir.join("updates").join(STATUS_FILENAME);
    if !status_path.exists() {
        return None;
    }
    let raw = fs::read_to_string(&status_path).ok()?;
    let _ = fs::remove_file(&status_path);
    serde_json::from_str::<UpdateResultRecord>(&raw).ok()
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
        .timeout(Duration::from_secs(20))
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
        return Err(
            "الملف المحمّل ليس ملفاً تنفيذياً صالحاً لنظام ويندوز (PE Header غير صالح)".to_string(),
        );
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
            return Err(
                "فشل التحقق من سلامة الملف (SHA-256 غير متطابق). تم إلغاء التحديث لحماية جهازك."
                    .to_string(),
            );
        }
    }
    Ok(())
}

fn is_dir_writable(dir: &Path, pid: u32) -> bool {
    let probe = dir.join(format!(".overmind_write_probe_{pid}.tmp"));
    match File::create(&probe) {
        Ok(f) => {
            drop(f);
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn build_helper_cli_args(args: &HelperArgs) -> Vec<OsString> {
    let mut out = vec![
        OsString::from(APPLY_UPDATE_FLAG),
        OsString::from("--pid"),
        OsString::from(args.pid.to_string()),
        OsString::from("--current"),
        args.current_exe.as_os_str().to_os_string(),
        OsString::from("--new"),
        args.new_exe.as_os_str().to_os_string(),
        OsString::from("--from-version"),
        OsString::from(&args.from_version),
        OsString::from("--to-version"),
        OsString::from(&args.to_version),
    ];
    if let Some(ref staged) = args.staged_exe {
        out.push(OsString::from("--staged"));
        out.push(staged.as_os_str().to_os_string());
    }
    if let Some(ref status) = args.status_path {
        out.push(OsString::from("--status"));
        out.push(status.as_os_str().to_os_string());
    }
    if let Some(ref log) = args.log_path {
        out.push(OsString::from("--log"));
        out.push(log.as_os_str().to_os_string());
    }
    out
}

fn parse_helper_args<I>(iter: I) -> Option<HelperArgs>
where
    I: IntoIterator<Item = OsString>,
{
    let items: Vec<OsString> = iter.into_iter().collect();
    if !items.iter().any(|a| a == APPLY_UPDATE_FLAG) {
        return None;
    }

    let mut pid: Option<u32> = None;
    let mut current_exe: Option<PathBuf> = None;
    let mut new_exe: Option<PathBuf> = None;
    let mut staged_exe: Option<PathBuf> = None;
    let mut status_path: Option<PathBuf> = None;
    let mut log_path: Option<PathBuf> = None;
    let mut from_version = String::new();
    let mut to_version = String::new();

    let mut i = 0;
    while i < items.len() {
        let flag = items[i].to_string_lossy();
        match flag.as_ref() {
            "--pid" => {
                if let Some(v) = items.get(i + 1) {
                    pid = v.to_string_lossy().parse::<u32>().ok();
                    i += 1;
                }
            }
            "--current" => {
                if let Some(v) = items.get(i + 1) {
                    current_exe = Some(PathBuf::from(v));
                    i += 1;
                }
            }
            "--new" => {
                if let Some(v) = items.get(i + 1) {
                    new_exe = Some(PathBuf::from(v));
                    i += 1;
                }
            }
            "--staged" => {
                if let Some(v) = items.get(i + 1) {
                    staged_exe = Some(PathBuf::from(v));
                    i += 1;
                }
            }
            "--status" => {
                if let Some(v) = items.get(i + 1) {
                    status_path = Some(PathBuf::from(v));
                    i += 1;
                }
            }
            "--log" => {
                if let Some(v) = items.get(i + 1) {
                    log_path = Some(PathBuf::from(v));
                    i += 1;
                }
            }
            "--from-version" => {
                if let Some(v) = items.get(i + 1) {
                    from_version = v.to_string_lossy().to_string();
                    i += 1;
                }
            }
            "--to-version" => {
                if let Some(v) = items.get(i + 1) {
                    to_version = v.to_string_lossy().to_string();
                    i += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }

    Some(HelperArgs {
        pid: pid?,
        current_exe: current_exe?,
        new_exe: new_exe?,
        staged_exe,
        status_path,
        log_path,
        from_version,
        to_version,
    })
}

#[cfg(windows)]
fn quote_windows_cmdline_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '\n' | '\x0b' | '"')) {
        return arg.to_string();
    }
    let mut quoted = String::with_capacity(arg.len() + 2);
    quoted.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                quoted.push('\\');
            }
            quoted.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                quoted.push('\\');
            }
            backslashes = 0;
            quoted.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        quoted.push('\\');
    }
    quoted.push('"');
    quoted
}

#[cfg(windows)]
fn to_wide_null(s: &std::ffi::OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn spawn_helper_process(
    helper_exe: &Path,
    cli_args: &[OsString],
    elevated: bool,
) -> Result<(), String> {
    if elevated {
        use std::ptr;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

        let params_str: String = cli_args
            .iter()
            .map(|a| quote_windows_cmdline_arg(&a.to_string_lossy()))
            .collect::<Vec<_>>()
            .join(" ");

        let verb_w = to_wide_null(std::ffi::OsStr::new("runas"));
        let file_w = to_wide_null(helper_exe.as_os_str());
        let params_w = to_wide_null(std::ffi::OsStr::new(&params_str));

        let res = unsafe {
            ShellExecuteW(
                ptr::null_mut(),
                verb_w.as_ptr(),
                file_w.as_ptr(),
                params_w.as_ptr(),
                ptr::null(),
                SW_HIDE,
            )
        };

        if (res as isize) <= 32 {
            return Err(
                "يتطلب التحديث صلاحيات المسؤول للكتابة في مجلد التثبيت، وتم إلغاء طلب الصلاحيات."
                    .to_string(),
            );
        }
        return Ok(());
    }

    // IMPORTANT: Never combine CREATE_NO_WINDOW with DETACHED_PROCESS!
    // Using CREATE_NO_WINDOW alone on a GUI-subsystem binary guarantees zero console windows
    // on Windows 10 & Windows 11 (including when Windows Terminal is the default terminal).
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    Command::new(helper_exe)
        .args(cli_args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("تعذر تشغيل مساعد التحديث الآمن: {e}"))?;

    Ok(())
}

#[cfg(not(windows))]
fn spawn_helper_process(
    helper_exe: &Path,
    cli_args: &[OsString],
    _elevated: bool,
) -> Result<(), String> {
    Command::new(helper_exe)
        .args(cli_args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("تعذر تشغيل مساعد التحديث الآمن: {e}"))?;
    Ok(())
}

#[cfg(windows)]
fn wait_for_process_exit(pid: u32, timeout: Duration) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    if pid == 0 {
        return true;
    }

    unsafe {
        let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if handle.is_null() {
            // Process already exited (or cannot be opened)
            return true;
        }
        let ms = timeout.as_millis().min(u32::MAX as u128) as u32;
        let wait_res = WaitForSingleObject(handle, ms);
        CloseHandle(handle);
        wait_res == WAIT_OBJECT_0
    }
}

#[cfg(not(windows))]
fn wait_for_process_exit(_pid: u32, _timeout: Duration) -> bool {
    thread::sleep(Duration::from_millis(500));
    true
}

fn append_log(log_file: &mut Option<File>, msg: &str) {
    if let Some(f) = log_file.as_mut() {
        let _ = writeln!(f, "[{}] {}", Utc::now().to_rfc3339(), msg);
        let _ = f.flush();
    }
}

fn write_update_status(status_path: Option<&Path>, record: &UpdateResultRecord) {
    let Some(p) = status_path else {
        return;
    };
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(record) {
        let tmp = append_suffix(p, ".tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, p);
        }
    }
}

fn retry_fs_op<F>(attempts: usize, delay: Duration, mut op: F) -> Result<(), std::io::Error>
where
    F: FnMut() -> std::io::Result<()>,
{
    let mut last_err = None;
    for attempt in 0..attempts {
        match op() {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt + 1 < attempts {
                    thread::sleep(delay);
                }
            }
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("unknown fs error")))
}

fn relaunch_app(exe_path: &Path, log_file: &mut Option<File>) {
    let mut cmd = Command::new(exe_path);
    if let Some(parent) = exe_path.parent() {
        cmd.current_dir(parent);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    match cmd.spawn() {
        Ok(child) => append_log(
            log_file,
            &format!("Relaunched '{}' (PID {})", exe_path.display(), child.id()),
        ),
        Err(e) => append_log(
            log_file,
            &format!("Failed to relaunch '{}': {e}", exe_path.display()),
        ),
    }
}

/// Executes the atomic swap inside the detached native Rust helper process.
/// Returns process exit code (`0` on success, `1` on rollback/failure).
fn execute_helper_swap(args: &HelperArgs, relaunch: bool) -> i32 {
    let mut log_file = args.log_path.as_ref().and_then(|p| {
        if let Some(parent) = p.parent() {
            let _ = fs::create_dir_all(parent);
        }
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(p)
            .ok()
    });

    append_log(
        &mut log_file,
        &format!(
            "Updater helper started: pid={}, from={}, to={}, current='{}', new='{}'",
            args.pid,
            args.from_version,
            args.to_version,
            args.current_exe.display(),
            args.new_exe.display()
        ),
    );

    // 1. Wait cleanly for parent process PID to exit via Win32 WaitForSingleObject
    let exited = wait_for_process_exit(args.pid, Duration::from_secs(30));
    append_log(
        &mut log_file,
        &format!("Parent process wait finished (exited_cleanly={exited})"),
    );

    // Brief grace period for Windows kernel / Defender / Explorer to release image handles
    thread::sleep(Duration::from_millis(350));

    let swap_result: Result<(), String> = (|| {
        // 2. Verify new executable exists and has valid PE header
        verify_pe_and_sha256(&args.new_exe, None)?;

        // 3. Stage the new binary in the exact same directory as `current_exe` so the final
        //    swap is a single same-volume atomic NTFS rename (works across drives C: -> H:!).
        let same_dir_new = append_suffix(&args.current_exe, ".new");
        let need_copy = args.new_exe != same_dir_new;
        if need_copy {
            let expected_len = fs::metadata(&args.new_exe)
                .map_err(|e| format!("تعذر قراءة حجم ملف التحديث: {e}"))?
                .len();
            fs::copy(&args.new_exe, &same_dir_new)
                .map_err(|e| format!("فشل تجهيز الملف الجديد في مجلد البرنامج: {e}"))?;
            let copied_len = fs::metadata(&same_dir_new).map(|m| m.len()).unwrap_or(0);
            if copied_len != expected_len {
                let _ = fs::remove_file(&same_dir_new);
                return Err("حجم الملف المنسوخ غير مكتمل، تم إلغاء الاستبدال".to_string());
            }
            verify_pe_and_sha256(&same_dir_new, None)?;
        }
        append_log(
            &mut log_file,
            &format!("Same-directory staged file ready: '{}'", same_dir_new.display()),
        );

        // 4. Remove any stale `.bak` file
        let backup_exe = append_suffix(&args.current_exe, ".bak");
        if backup_exe.exists() {
            retry_fs_op(10, Duration::from_millis(200), || {
                fs::remove_file(&backup_exe)
            })
            .map_err(|e| format!("تعذر إزالة النسخة الاحتياطية القديمة للملف التنفيذي: {e}"))?;
        }

        // 5. Move current executable to `.bak` (retries handle transient AV / OS locks)
        retry_fs_op(40, Duration::from_millis(250), || {
            fs::rename(&args.current_exe, &backup_exe)
        })
        .map_err(|e| {
            let _ = fs::remove_file(&same_dir_new);
            format!("الملف التنفيذي الحالي ما يزال مقفلاً من النظام: {e}")
        })?;
        append_log(&mut log_file, "Moved current executable to .bak");

        // 6. Atomically move `.new` into `current_exe`; rollback immediately on any error
        if let Err(e) = retry_fs_op(15, Duration::from_millis(200), || {
            fs::rename(&same_dir_new, &args.current_exe)
        }) {
            append_log(
                &mut log_file,
                &format!("Swap failed ({e}); rolling back .bak -> current"),
            );
            let _ = retry_fs_op(15, Duration::from_millis(200), || {
                fs::rename(&backup_exe, &args.current_exe)
            });
            return Err(format!("فشل استبدال الملف التنفيذي وتم التراجع تلقائياً: {e}"));
        }

        append_log(&mut log_file, "Atomic swap succeeded!");

        // Clean up staged download in %APPDATA%\updates
        if let Some(ref staged) = args.staged_exe {
            if staged.exists() && staged != &args.current_exe {
                let _ = fs::remove_file(staged);
            }
        }
        Ok(())
    })();

    let exit_code = match swap_result {
        Ok(()) => {
            write_update_status(
                args.status_path.as_deref(),
                &UpdateResultRecord {
                    status: "success".to_string(),
                    from_version: args.from_version.clone(),
                    to_version: args.to_version.clone(),
                    error: None,
                    timestamp: Utc::now().to_rfc3339(),
                },
            );
            0
        }
        Err(err_msg) => {
            append_log(&mut log_file, &format!("Update failed: {err_msg}"));
            write_update_status(
                args.status_path.as_deref(),
                &UpdateResultRecord {
                    status: "failed".to_string(),
                    from_version: args.from_version.clone(),
                    to_version: args.to_version.clone(),
                    error: Some(err_msg),
                    timestamp: Utc::now().to_rfc3339(),
                },
            );
            1
        }
    };

    if relaunch {
        relaunch_app(&args.current_exe, &mut log_file);
    }

    exit_code
}

/// Entrypoint called at the very start of `main()` before initializing Tauri/WebView2.
/// If the process was launched with `--apply-update`, executes the update swap and returns `Some(exit_code)`.
pub fn maybe_run_updater_helper() -> Option<i32> {
    let args = parse_helper_args(std::env::args_os())?;
    Some(execute_helper_swap(&args, true))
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

    // 2. Download or copy executable with throttled live progress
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
            .timeout(Duration::from_secs(300))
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
        let mut last_pct = 0u8;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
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
            if pct != last_pct || last_emit.elapsed() >= Duration::from_millis(90) {
                last_pct = pct;
                last_emit = Instant::now();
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
        }
        out.flush().map_err(|e| format!("خطأ إنهاء الكتابة: {e}"))?;
        drop(out);
    }

    // 3. Verify integrity (PE header + SHA-256 if provided)
    on_progress(UpdateProgressPayload {
        stage: "verifying".to_string(),
        percent: 90,
        downloaded_bytes: info.asset_size_bytes,
        total_bytes: info.asset_size_bytes,
        message: "جاري التحقق من سلامة الملف التنفيذي وبصمة SHA-256...".to_string(),
    });
    if let Err(e) = verify_pe_and_sha256(&staged_exe, info.expected_sha256.as_deref()) {
        let _ = fs::remove_file(&staged_exe);
        return Err(e);
    }

    // 4. Prepare native Rust self-updater helper (no cmd.exe, no terminal window, full Unicode support)
    on_progress(UpdateProgressPayload {
        stage: "installing".to_string(),
        percent: 95,
        downloaded_bytes: info.asset_size_bytes,
        total_bytes: info.asset_size_bytes,
        message: "جاري تجهيز التبديل الآمن وإعادة التشغيل...".to_string(),
    });

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("تعذر تحديد مسار البرنامج الحالي: {e}"))?;
    let current_pid = std::process::id();

    let helper_exe = updates_dir.join(format!("overmind-updater-{current_pid}.exe"));
    fs::copy(&current_exe, &helper_exe)
        .map_err(|e| format!("فشل تجهيز مساعد التحديث الآمن: {e}"))?;

    let target_dir = current_exe
        .parent()
        .ok_or_else(|| "تعذر تحديد مجلد البرنامج الحالي".to_string())?;
    let writable = is_dir_writable(target_dir, current_pid);

    // When target directory is writable, pre-stage the new executable directly alongside `current_exe`
    // BEFORE exiting the app so any cross-drive copy completes early and cleanly.
    let helper_new_exe = if writable {
        let same_dir_new = append_suffix(&current_exe, ".new");
        if same_dir_new.exists() {
            let _ = fs::remove_file(&same_dir_new);
        }
        fs::copy(&staged_exe, &same_dir_new)
            .map_err(|e| format!("فشل تجهيز النسخة الجديدة بجانب البرنامج: {e}"))?;
        verify_pe_and_sha256(&same_dir_new, info.expected_sha256.as_deref()).map_err(|e| {
            let _ = fs::remove_file(&same_dir_new);
            e
        })?;
        same_dir_new
    } else {
        staged_exe.clone()
    };

    let helper_args = HelperArgs {
        pid: current_pid,
        current_exe: current_exe.clone(),
        new_exe: helper_new_exe,
        staged_exe: Some(staged_exe),
        status_path: Some(updates_dir.join(STATUS_FILENAME)),
        log_path: Some(updates_dir.join(LOG_FILENAME)),
        from_version: info.current_version.clone(),
        to_version: info.latest_version.clone(),
    };
    let cli_args = build_helper_cli_args(&helper_args);

    // Launch native helper (auto-elevates via UAC only if installed in a protected folder like Program Files)
    if let Err(e) = spawn_helper_process(&helper_exe, &cli_args, !writable) {
        let _ = fs::remove_file(&helper_exe);
        if writable {
            let _ = fs::remove_file(append_suffix(&current_exe, ".new"));
        }
        return Err(e);
    }

    on_progress(UpdateProgressPayload {
        stage: "installing".to_string(),
        percent: 100,
        downloaded_bytes: info.asset_size_bytes,
        total_bytes: info.asset_size_bytes,
        message: "تم تجهيز التحديث بنجاح — جاري إعادة تشغيل البرنامج الآن...".to_string(),
    });

    Ok(backup_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "overmind_updater_test_{}_{}",
            label,
            &Uuid::new_v4().to_string()[..6]
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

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
        let tmp_dir = make_temp_dir("pe_sha");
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

    #[test]
    fn test_helper_args_roundtrip_with_unicode_and_spaces() {
        let orig = HelperArgs {
            pid: 37356,
            current_exe: PathBuf::from(r"H:\برامج التصميم\Overmind & Studio (v1)\overmind-studio.exe"),
            new_exe: PathBuf::from(r"C:\Users\Test User\AppData\Roaming\updates\overmind-studio-v1.6.0.exe"),
            staged_exe: Some(PathBuf::from(r"C:\Users\Test User\updates\staged.exe")),
            status_path: Some(PathBuf::from(r"C:\Users\Test User\updates\last_update_status.json")),
            log_path: Some(PathBuf::from(r"C:\Users\Test User\updates\last_update.log")),
            from_version: "1.5.1".to_string(),
            to_version: "1.6.0".to_string(),
        };

        let mut argv = vec![OsString::from("overmind-updater.exe")];
        argv.extend(build_helper_cli_args(&orig));
        let parsed = parse_helper_args(argv).expect("Failed to parse helper args");
        assert_eq!(parsed, orig);

        // Normal invocation without --apply-update returns None
        assert!(parse_helper_args(vec![OsString::from("overmind-studio.exe")]).is_none());
    }

    #[test]
    fn test_native_helper_swap_success_and_status_consumption() {
        let root = make_temp_dir("swap_ok");
        let app_dir = root.join("Install Dir (عربي)");
        let data_dir = root.join("AppData");
        let updates_dir = data_dir.join("updates");
        fs::create_dir_all(&app_dir).unwrap();
        fs::create_dir_all(&updates_dir).unwrap();

        let cur_exe = app_dir.join("overmind-studio.exe");
        let staged_exe = updates_dir.join("overmind-studio-v1.6.0.exe");
        let old_bytes = b"MZ\x90\x00OLD_VERSION_1_5_1";
        let new_bytes = b"MZ\x90\x00NEW_VERSION_1_6_0_PAYLOAD";
        fs::write(&cur_exe, old_bytes).unwrap();
        fs::write(&staged_exe, new_bytes).unwrap();

        let args = HelperArgs {
            pid: 0, // already exited
            current_exe: cur_exe.clone(),
            new_exe: staged_exe.clone(),
            staged_exe: Some(staged_exe.clone()),
            status_path: Some(updates_dir.join(STATUS_FILENAME)),
            log_path: Some(updates_dir.join(LOG_FILENAME)),
            from_version: "1.5.1".to_string(),
            to_version: "1.6.0".to_string(),
        };

        let code = execute_helper_swap(&args, false);
        assert_eq!(code, 0);
        assert_eq!(fs::read(&cur_exe).unwrap(), new_bytes);
        assert_eq!(fs::read(append_suffix(&cur_exe, ".bak")).unwrap(), old_bytes);
        assert!(!staged_exe.exists());
        assert!(!append_suffix(&cur_exe, ".new").exists());

        // Status record should be readable once and then consumed
        let status = take_last_update_status(&data_dir).expect("Expected update status record");
        assert_eq!(status.status, "success");
        assert_eq!(status.from_version, "1.5.1");
        assert_eq!(status.to_version, "1.6.0");
        assert!(status.error.is_none());
        assert!(take_last_update_status(&data_dir).is_none());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_native_helper_swap_failure_preserves_original_binary() {
        let root = make_temp_dir("swap_fail");
        let app_dir = root.join("InstallDir");
        let data_dir = root.join("AppData");
        let updates_dir = data_dir.join("updates");
        fs::create_dir_all(&app_dir).unwrap();
        fs::create_dir_all(&updates_dir).unwrap();

        let cur_exe = app_dir.join("overmind-studio.exe");
        let bad_new = updates_dir.join("corrupt.exe");
        let old_bytes = b"MZ\x90\x00ORIGINAL_SAFE_BINARY";
        fs::write(&cur_exe, old_bytes).unwrap();
        fs::write(&bad_new, b"NOT_A_PE_FILE").unwrap();

        let args = HelperArgs {
            pid: 0,
            current_exe: cur_exe.clone(),
            new_exe: bad_new,
            staged_exe: None,
            status_path: Some(updates_dir.join(STATUS_FILENAME)),
            log_path: Some(updates_dir.join(LOG_FILENAME)),
            from_version: "1.5.1".to_string(),
            to_version: "1.6.0".to_string(),
        };

        let code = execute_helper_swap(&args, false);
        assert_eq!(code, 1);
        assert_eq!(fs::read(&cur_exe).unwrap(), old_bytes);

        let status = take_last_update_status(&data_dir).expect("Expected failed status record");
        assert_eq!(status.status, "failed");
        assert!(status.error.is_some());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_cleanup_removes_legacy_cmd_and_helpers() {
        let root = make_temp_dir("cleanup");
        let updates = root.join("updates");
        fs::create_dir_all(&updates).unwrap();
        fs::write(updates.join("apply_update.cmd"), b"@echo off").unwrap();
        fs::write(updates.join("overmind-updater-1234.exe"), b"MZ").unwrap();
        fs::write(updates.join("overmind-studio-v1.5.2.exe"), b"MZ").unwrap();
        fs::write(updates.join(STATUS_FILENAME), b"{}").unwrap();

        cleanup_old_update_artifacts(&root);

        assert!(!updates.join("apply_update.cmd").exists());
        assert!(!updates.join("overmind-updater-1234.exe").exists());
        assert!(!updates.join("overmind-studio-v1.5.2.exe").exists());
        // Status file MUST remain until UI reads and consumes it!
        assert!(updates.join(STATUS_FILENAME).exists());

        let _ = fs::remove_dir_all(&root);
    }
}
