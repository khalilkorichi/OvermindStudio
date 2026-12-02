use base64::{engine::general_purpose::STANDARD, Engine};
use image::imageops::FilterType;
use image::ImageReader;
use lru::LruCache;
use parking_lot::Mutex;
use std::io::Cursor;
use std::num::NonZeroUsize;
use std::path::Path;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub struct ThumbnailCache {
    cache: Mutex<LruCache<String, String>>,
}

impl ThumbnailCache {
    pub fn new(capacity: usize) -> Self {
        let cap = NonZeroUsize::new(capacity.max(32)).unwrap();
        Self {
            cache: Mutex::new(LruCache::new(cap)),
        }
    }

    pub fn get_or_generate(&self, filepath: &str, max_size: u32) -> Result<String, String> {
        let key = format!("{}@{}", filepath.to_lowercase(), max_size);
        {
            let mut guard = self.cache.lock();
            if let Some(hit) = guard.get(&key) {
                return Ok(hit.clone());
            }
        }

        let path = Path::new(filepath);
        if !path.exists() {
            return Err("الملف غير موجود".to_string());
        }

        let img = ImageReader::open(path)
            .map_err(|e| format!("تعذر فتح الصورة: {e}"))?
            .with_guessed_format()
            .map_err(|e| format!("تعذر قراءة صيغة الصورة: {e}"))?
            .decode()
            .map_err(|e| format!("تعذر فك تشفير الصورة: {e}"))?;

        let thumb = img.resize(max_size, max_size, FilterType::Triangle);
        let mut buf = Cursor::new(Vec::new());
        thumb
            .write_to(&mut buf, image::ImageFormat::WebP)
            .or_else(|_| {
                buf.get_mut().clear();
                buf.set_position(0);
                thumb.write_to(&mut buf, image::ImageFormat::Png)
            })
            .map_err(|e| format!("تعذر ضغط المصغرة: {e}"))?;

        let data_url = format!("data:image/png;base64,{}", STANDARD.encode(buf.into_inner()));
        // Re-check format header: RIFF....WEBP vs PNG
        let bytes = STANDARD
            .decode(data_url.split(',').nth(1).unwrap_or(""))
            .unwrap_or_default();
        let mime = if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            "image/webp"
        } else {
            "image/png"
        };
        let final_url = format!("data:{mime};base64,{}", STANDARD.encode(bytes));

        self.cache.lock().put(key, final_url.clone());
        Ok(final_url)
    }
}

pub fn fast_image_dimensions(path: &Path) -> Option<(u32, u32)> {
    ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()
}

pub fn open_in_windows_shell(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("المسار غير موجود: {path}"));
    }

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if p.is_dir() {
            Command::new("explorer.exe")
                .arg(p)
                .spawn()
                .map_err(|e| format!("تعذر فتح المجلد: {e}"))?;
        } else {
            Command::new("cmd")
                .args(["/C", "start", "", &p.to_string_lossy()])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("تعذر فتح الملف: {e}"))?;
        }
        return Ok(());
    }

    #[cfg(not(windows))]
    {
        Err("الفتح التلقائي مدعوم على نظام ويندوز فقط".to_string())
    }
}

pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("المسار غير موجود: {path}"));
    }
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", p.to_string_lossy()))
            .spawn()
            .map_err(|e| format!("تعذر إظهار الملف: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("غير مدعوم".to_string())
    }
}

pub fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}
