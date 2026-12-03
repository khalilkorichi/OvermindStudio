use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::Local;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageReader, Rgba, RgbaImage};
use lru::LruCache;
use parking_lot::Mutex;
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::process::Command;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub struct ThumbnailCache {
    cache: Mutex<LruCache<String, String>>,
}

const STANDARD_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tiff", "tif"];

#[cfg(windows)]
fn extract_windows_shell_thumbnail(path: &Path, max_size: u32) -> Result<DynamicImage, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_THUMBNAILONLY,
    };

    let wide: Vec<u16> = OsStr::new(path.as_os_str())
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = hr_init.is_ok();

        let result = (|| -> Result<DynamicImage, String> {
            let factory: IShellItemImageFactory =
                SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)
                    .map_err(|e| format!("Shell item error: {e}"))?;

            let sz = SIZE {
                cx: max_size as i32,
                cy: max_size as i32,
            };
            let hbmp: HBITMAP = factory
                .GetImage(sz, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK)
                .map_err(|e| format!("Shell thumbnail unavailable: {e}"))?;

            let mut bm = BITMAP::default();
            let got = GetObjectW(
                hbmp,
                std::mem::size_of::<BITMAP>() as i32,
                Some(&mut bm as *mut _ as *mut _),
            );
            if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
                let _ = DeleteObject(hbmp);
                return Err("Empty shell bitmap".to_string());
            }

            let w = bm.bmWidth as u32;
            let h = bm.bmHeight as u32;
            let mut bi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w as i32,
                    biHeight: -(h as i32), // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut pixels = vec![0u8; (w * h * 4) as usize];
            let hdc = CreateCompatibleDC(None);
            let lines = GetDIBits(
                hdc,
                hbmp,
                0,
                h,
                Some(pixels.as_mut_ptr() as *mut _),
                &mut bi,
                DIB_RGB_COLORS,
            );
            let _ = DeleteDC(hdc);
            let _ = DeleteObject(hbmp);

            if lines == 0 {
                return Err("GetDIBits failed".to_string());
            }

            // Convert BGRA -> RGBA
            for chunk in pixels.chunks_exact_mut(4) {
                chunk.swap(0, 2);
                if chunk[3] == 0 && (chunk[0] != 0 || chunk[1] != 0 || chunk[2] != 0) {
                    chunk[3] = 255;
                }
            }
            // If entire alpha channel is 0 (opaque BMP without alpha), force opaque
            if pixels.chunks_exact(4).all(|c| c[3] == 0) {
                for chunk in pixels.chunks_exact_mut(4) {
                    chunk[3] = 255;
                }
            }

            let rgba = RgbaImage::from_raw(w, h, pixels)
                .ok_or_else(|| "Invalid RGBA buffer".to_string())?;
            Ok(DynamicImage::ImageRgba8(rgba))
        })();

        if should_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(windows))]
fn extract_windows_shell_thumbnail(_path: &Path, _max_size: u32) -> Result<DynamicImage, String> {
    Err("Shell thumbnails supported on Windows only".to_string())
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

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        let img = if STANDARD_IMAGE_EXTS.contains(&ext.as_str()) {
            ImageReader::open(path)
                .map_err(|e| format!("تعذر فتح الصورة: {e}"))?
                .with_guessed_format()
                .map_err(|e| format!("تعذر قراءة صيغة الصورة: {e}"))?
                .decode()
                .map_err(|e| format!("تعذر فك تشفير الصورة: {e}"))?
        } else {
            // Use Windows Shell IShellItemImageFactory for PSD, AI, PDF, Video, SVG, etc.
            extract_windows_shell_thumbnail(path, max_size)?
        };

        let thumb = img.resize(max_size, max_size, FilterType::Triangle);
        let mut buf = Cursor::new(Vec::new());
        let mime = if thumb.write_to(&mut buf, image::ImageFormat::WebP).is_ok() {
            "image/webp"
        } else {
            buf.get_mut().clear();
            buf.set_position(0);
            thumb
                .write_to(&mut buf, image::ImageFormat::Png)
                .map_err(|e| format!("تعذر ضغط المصغرة: {e}"))?;
            "image/png"
        };

        let final_url = format!("data:{mime};base64,{}", STANDARD.encode(buf.into_inner()));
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

#[derive(Debug, Clone, Serialize)]
pub struct SocialExportResult {
    pub output_dir: String,
    pub generated_files: Vec<String>,
}

fn apply_subtle_watermark_badge(img: &mut RgbaImage, watermark_opacity: u8) {
    let (w, h) = img.dimensions();
    let bar_h = (h / 28).clamp(24, 54);
    let bar_w = (w / 4).clamp(140, 320);
    let pad = 20u32;
    let x0 = w.saturating_sub(bar_w + pad);
    let y0 = h.saturating_sub(bar_h + pad);

    for y in y0..(y0 + bar_h).min(h) {
        for x in x0..(x0 + bar_w).min(w) {
            let p = img.get_pixel_mut(x, y);
            let alpha = watermark_opacity as f32 / 255.0;
            let inv = 1.0 - alpha;
            // Subtle dark translucent badge + thin white top accent line
            let (br, bg, bb) = if y == y0 || y == y0 + 1 {
                (255.0, 255.0, 255.0)
            } else {
                (15.0, 20.0, 35.0)
            };
            p[0] = (p[0] as f32 * inv + br * alpha) as u8;
            p[1] = (p[1] as f32 * inv + bg * alpha) as u8;
            p[2] = (p[2] as f32 * inv + bb * alpha) as u8;
            p[3] = 255;
        }
    }
    // Simple geometric studio monogram square inside the badge
    let sq = (bar_h / 2).max(10);
    let sx0 = x0 + 12;
    let sy0 = y0 + (bar_h - sq) / 2;
    for y in sy0..(sy0 + sq).min(h) {
        for x in sx0..(sx0 + sq).min(w) {
            let border = x == sx0 || x + 1 == sx0 + sq || y == sy0 || y + 1 == sy0 + sq;
            if border {
                img.put_pixel(x, y, Rgba([255, 255, 255, 220]));
            }
        }
    }
}

/// Generates 1:1 (1080x1080), 4:5 (1080x1350), and 9:16 (1080x1920) center-cropped social variants.
pub fn generate_social_variants(
    filepath: &str,
    ratios: &[String],
    add_watermark: bool,
) -> Result<SocialExportResult, String> {
    let src = Path::new(filepath);
    if !src.exists() {
        return Err("الملف غير موجود".to_string());
    }
    let img = ImageReader::open(src)
        .map_err(|e| format!("تعذر فتح الصورة: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("تعذر قراءة الصيغة: {e}"))?
        .decode()
        .map_err(|e| format!("تعذر فك تشفير الصورة: {e}"))?;

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("design");
    let parent = src.parent().unwrap_or_else(|| Path::new("."));
    let out_dir = parent.join(format!("{stem}_Social_Exports"));
    fs::create_dir_all(&out_dir).map_err(|e| format!("فشل إنشاء مجلد التصدير: {e}"))?;

    let targets: Vec<(&str, u32, u32)> = ratios
        .iter()
        .filter_map(|r| match r.as_str() {
            "1:1" => Some(("1x1_Square", 1080, 1080)),
            "4:5" => Some(("4x5_Portrait", 1080, 1350)),
            "9:16" => Some(("9x16_Story", 1080, 1920)),
            "16:9" => Some(("16x9_Landscape", 1920, 1080)),
            _ => None,
        })
        .collect();

    if targets.is_empty() {
        return Err("يرجى اختيار مقاس واحد على الأقل".to_string());
    }

    let (orig_w, orig_h) = img.dimensions();
    let mut generated_files = Vec::new();

    for (label, tw, th) in targets {
        // Center crop to target aspect ratio then resize with Lanczos3
        let target_ratio = tw as f64 / th as f64;
        let orig_ratio = orig_w as f64 / orig_h.max(1) as f64;
        let (crop_w, crop_h) = if orig_ratio > target_ratio {
            let cw = (orig_h as f64 * target_ratio).round() as u32;
            (cw.min(orig_w), orig_h)
        } else {
            let ch = (orig_w as f64 / target_ratio).round() as u32;
            (orig_w, ch.min(orig_h))
        };
        let cx = (orig_w.saturating_sub(crop_w)) / 2;
        let cy = (orig_h.saturating_sub(crop_h)) / 2;

        let cropped = img.crop_imm(cx, cy, crop_w.max(1), crop_h.max(1));
        let mut resized = cropped.resize_exact(tw, th, FilterType::Lanczos3).to_rgba8();

        if add_watermark {
            apply_subtle_watermark_badge(&mut resized, 150);
        }

        let out_path = out_dir.join(format!("{stem}_{label}.png"));
        DynamicImage::ImageRgba8(resized)
            .save(&out_path)
            .map_err(|e| format!("فشل حفظ المقاس {label}: {e}"))?;
        generated_files.push(out_path.to_string_lossy().to_string());
    }

    Ok(SocialExportResult {
        output_dir: out_dir.to_string_lossy().to_string(),
        generated_files,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct DeliveryZipResult {
    pub zip_path: String,
    pub files_count: usize,
    pub size_bytes: u64,
    pub size_human: String,
}

/// Packages all files inside `03_Approved` folders of a client into a clean standardized ZIP delivery package.
pub fn export_delivery_zip(
    client_root: &str,
    client_code: &str,
    client_name: &str,
    output_dir: Option<&str>,
) -> Result<DeliveryZipResult, String> {
    let root = Path::new(client_root);
    if !root.exists() {
        return Err("مجلد العميل غير موجود".to_string());
    }

    let mut approved_files: Vec<PathBuf> = Vec::new();
    for entry in WalkDir::new(root).follow_links(false).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        let in_approved = p.ancestors().any(|a| {
            a.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case("03_Approved"))
                .unwrap_or(false)
        });
        if !in_approved {
            continue;
        }
        let fname = entry.file_name().to_string_lossy();
        if fname.starts_with('.') || fname.eq_ignore_ascii_case("thumbs.db") {
            continue;
        }
        approved_files.push(p.to_path_buf());
    }

    if approved_files.is_empty() {
        return Err("لا توجد ملفات معتمدة داخل مجلدات 03_Approved لهذا العميل".to_string());
    }

    approved_files.sort();

    let date_tag = Local::now().format("%Y%m%d").to_string();
    let safe_code = if client_code.trim().is_empty() {
        super::client_manager::sanitize_windows_name(client_name)
    } else {
        super::client_manager::sanitize_windows_name(client_code)
    };
    let dest_dir = output_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| root.to_path_buf());
    fs::create_dir_all(&dest_dir).map_err(|e| format!("فشل إنشاء مجلد التصدير: {e}"))?;

    let zip_path = dest_dir.join(format!("{safe_code}_Delivery_{date_tag}.zip"));
    let file = File::create(&zip_path).map_err(|e| format!("فشل إنشاء ملف ZIP: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    let mut buf = Vec::new();
    for (idx, fpath) in approved_files.iter().enumerate() {
        let orig_name = fpath
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("design");
        let standardized = format!("{safe_code}_{date_tag}_{:02}_{orig_name}", idx + 1);
        zip.start_file(&standardized, options)
            .map_err(|e| format!("خطأ ZIP: {e}"))?;
        buf.clear();
        let mut f = File::open(fpath).map_err(|e| format!("تعذر قراءة {}: {e}", fpath.display()))?;
        f.read_to_end(&mut buf)
            .map_err(|e| format!("تعذر قراءة {}: {e}", fpath.display()))?;
        zip.write_all(&buf)
            .map_err(|e| format!("فشل ضغط {}: {e}", fpath.display()))?;
    }

    zip.finish().map_err(|e| format!("فشل إنهاء ملف ZIP: {e}"))?;
    let size_bytes = fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);

    Ok(DeliveryZipResult {
        zip_path: zip_path.to_string_lossy().to_string(),
        files_count: approved_files.len(),
        size_bytes,
        size_human: format_bytes(size_bytes),
    })
}
