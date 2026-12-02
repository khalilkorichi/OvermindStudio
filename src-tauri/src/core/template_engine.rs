use serde::Serialize;
use serde_yaml::Value;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
pub struct TemplateInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub folder_count: usize,
    pub is_builtin: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct TemplatePreview {
    pub name: String,
    pub folders: Vec<String>,
    pub ascii_tree: String,
}

pub fn seed_builtin_templates(resource_templates_dir: Option<&Path>, user_templates_dir: &Path) {
    let _ = fs::create_dir_all(user_templates_dir);
    let Some(src_dir) = resource_templates_dir else {
        return;
    };
    let Ok(entries) = fs::read_dir(src_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let src = entry.path();
        if src.is_file() {
            if let Some(ext) = src.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("yaml") || ext.eq_ignore_ascii_case("yml") {
                    if let Some(fname) = src.file_name() {
                        let dst = user_templates_dir.join(fname);
                        if !dst.exists() {
                            let _ = fs::copy(&src, &dst);
                        }
                    }
                }
            }
        }
    }
}

fn collect_yaml_paths(value: &Value, prefix: &Path, out: &mut Vec<String>) {
    match value {
        Value::Sequence(seq) => {
            for item in seq {
                collect_yaml_paths(item, prefix, out);
            }
        }
        Value::Mapping(map) => {
            for (k, v) in map {
                if let Some(key_str) = k.as_str() {
                    let next = prefix.join(key_str);
                    out.push(next.to_string_lossy().replace('/', "\\"));
                    collect_yaml_paths(v, &next, out);
                }
            }
        }
        Value::String(s) => {
            let next = prefix.join(s);
            out.push(next.to_string_lossy().replace('/', "\\"));
        }
        _ => {}
    }
}

fn build_ascii_tree(value: &Value, indent: &str, lines: &mut Vec<String>) {
    match value {
        Value::Sequence(seq) => {
            let len = seq.len();
            for (idx, item) in seq.iter().enumerate() {
                let is_last = idx + 1 == len;
                let branch = if is_last { "└── " } else { "├── " };
                let child_indent = if is_last {
                    format!("{indent}    ")
                } else {
                    format!("{indent}│   ")
                };
                match item {
                    Value::String(s) => {
                        lines.push(format!("{indent}{branch}📁 {s}"));
                    }
                    Value::Mapping(map) => {
                        for (k, v) in map {
                            if let Some(key_str) = k.as_str() {
                                lines.push(format!("{indent}{branch}📁 {key_str}"));
                                build_ascii_tree(v, &child_indent, lines);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        Value::Mapping(map) => {
            let len = map.len();
            for (idx, (k, v)) in map.iter().enumerate() {
                let is_last = idx + 1 == len;
                let branch = if is_last { "└── " } else { "├── " };
                let child_indent = if is_last {
                    format!("{indent}    ")
                } else {
                    format!("{indent}│   ")
                };
                if let Some(key_str) = k.as_str() {
                    lines.push(format!("{indent}{branch}📁 {key_str}"));
                    build_ascii_tree(v, &child_indent, lines);
                }
            }
        }
        _ => {}
    }
}

pub fn list_templates(templates_dir: &Path) -> Vec<TemplateInfo> {
    let mut templates = Vec::new();
    let Ok(entries) = fs::read_dir(templates_dir) else {
        return templates;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        if ext != "yaml" && ext != "yml" {
            continue;
        }
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("template")
            .to_string();

        let count = fs::read_to_string(&path)
            .ok()
            .and_then(|c| serde_yaml::from_str::<Value>(&c).ok())
            .map(|val| {
                let mut paths = Vec::new();
                collect_yaml_paths(&val, Path::new(""), &mut paths);
                paths.len()
            })
            .unwrap_or(0);

        templates.push(TemplateInfo {
            id: stem.clone(),
            name: stem,
            path: path.to_string_lossy().to_string(),
            folder_count: count,
            is_builtin: true,
        });
    }
    templates.sort_by(|a, b| a.name.cmp(&b.name));
    templates
}

pub fn preview_template(template_path: &str) -> Result<TemplatePreview, String> {
    let path = PathBuf::from(template_path);
    let content = fs::read_to_string(&path).map_err(|e| format!("فشل قراءة القالب: {e}"))?;
    let val: Value =
        serde_yaml::from_str(&content).map_err(|e| format!("تنسيق YAML غير صالح: {e}"))?;

    let mut folders = Vec::new();
    collect_yaml_paths(&val, Path::new(""), &mut folders);

    let name = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Template")
        .to_string();
    let mut lines = vec![format!("📂 {name}")];
    build_ascii_tree(&val, "", &mut lines);

    Ok(TemplatePreview {
        name,
        folders,
        ascii_tree: lines.join("\n"),
    })
}

pub fn apply_template(template_path: &str, target_dir: &str) -> Result<usize, String> {
    let target = Path::new(target_dir);
    if target_dir.trim().is_empty() {
        return Err("يرجى اختيار مجلد الوجهة أولاً".to_string());
    }
    let preview = preview_template(template_path)?;
    fs::create_dir_all(target).map_err(|e| format!("فشل إنشاء المجلد الهدف: {e}"))?;

    let mut created = 0usize;
    for rel in &preview.folders {
        let full = target.join(rel);
        if !full.exists() {
            fs::create_dir_all(&full)
                .map_err(|e| format!("فشل إنشاء المجلد {rel}: {e}"))?;
            created += 1;
        }
    }
    Ok(created)
}

pub fn save_custom_template(
    templates_dir: &Path,
    name: &str,
    yaml_content: &str,
) -> Result<TemplateInfo, String> {
    let val: Value = serde_yaml::from_str(yaml_content)
        .map_err(|e| format!("تنسيق YAML غير صالح: {e}"))?;
    let mut paths = Vec::new();
    collect_yaml_paths(&val, Path::new(""), &mut paths);
    if paths.is_empty() {
        return Err("القالب لا يحتوي على أي مجلدات".to_string());
    }
    let safe = super::client_manager::sanitize_windows_name(name);
    if safe.is_empty() {
        return Err("اسم القالب غير صالح".to_string());
    }
    let file_path = templates_dir.join(format!("{safe}.yaml"));
    fs::write(&file_path, yaml_content).map_err(|e| format!("فشل حفظ القالب: {e}"))?;

    Ok(TemplateInfo {
        id: safe.clone(),
        name: safe,
        path: file_path.to_string_lossy().to_string(),
        folder_count: paths.len(),
        is_builtin: false,
    })
}
