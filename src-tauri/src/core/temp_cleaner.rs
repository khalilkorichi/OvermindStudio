use rayon::prelude::*;
use serde::Serialize;
use std::fs;
use std::path::Path;
use walkdir::WalkDir;

use super::media::format_bytes;
use super::store::{AppStore, ClientRecord};

#[derive(Debug, Clone, Serialize)]
pub struct TempFolderItem {
    pub client_id: String,
    pub client_name: String,
    pub folder_path: String,
    pub relative_path: String,
    pub file_count: usize,
    pub size_bytes: u64,
    pub size_human: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CleanResult {
    pub deleted_entries: usize,
    pub failed_entries: usize,
    pub freed_bytes: u64,
    pub errors: Vec<String>,
}

fn dir_stats(dir: &Path) -> (usize, u64) {
    let mut files = 0usize;
    let mut size = 0u64;
    for entry in WalkDir::new(dir).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            files += 1;
            size += entry.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
    (files, size)
}

fn scan_client_temps(client: &ClientRecord) -> Vec<TempFolderItem> {
    let root = Path::new(&client.root_path);
    if !root.exists() {
        return Vec::new();
    }
    let mut found = Vec::new();

    let mut it = WalkDir::new(root).follow_links(false).into_iter();
    while let Some(Ok(entry)) = it.next() {
        if !entry.file_type().is_dir() || entry.depth() == 0 {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_uppercase();
        if name.starts_with("_TEMP") {
            let path = entry.path();
            let (file_count, size_bytes) = dir_stats(path);
            let rel = path
                .strip_prefix(root)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| name.clone());

            found.push(TempFolderItem {
                client_id: client.id.clone(),
                client_name: client.name.clone(),
                folder_path: path.to_string_lossy().to_string(),
                relative_path: rel,
                file_count,
                size_bytes,
                size_human: format_bytes(size_bytes),
            });
            it.skip_current_dir();
        }
    }
    found
}

pub fn scan_all_temp_folders(store: &AppStore) -> Vec<TempFolderItem> {
    let clients = store.list_clients();
    let mut items: Vec<TempFolderItem> = clients
        .par_iter()
        .flat_map(scan_client_temps)
        .collect();
    items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    items
}

pub fn clean_temp_folder(folder_path: &str, use_recycle_bin: bool) -> CleanResult {
    let dir = Path::new(folder_path);
    let mut deleted = 0usize;
    let mut failed = 0usize;
    let mut freed = 0u64;
    let mut errors = Vec::new();

    let Ok(entries) = fs::read_dir(dir) else {
        return CleanResult {
            deleted_entries: 0,
            failed_entries: 1,
            freed_bytes: 0,
            errors: vec![format!("تعذر قراءة المجلد: {folder_path}")],
        };
    };

    for entry in entries.flatten() {
        let p = entry.path();
        let entry_size = if p.is_dir() {
            dir_stats(&p).1
        } else {
            p.metadata().map(|m| m.len()).unwrap_or(0)
        };

        let res = if use_recycle_bin {
            trash::delete(&p).map_err(|e| e.to_string())
        } else if p.is_dir() {
            fs::remove_dir_all(&p).map_err(|e| e.to_string())
        } else {
            fs::remove_file(&p).map_err(|e| e.to_string())
        };

        match res {
            Ok(_) => {
                deleted += 1;
                freed += entry_size;
            }
            Err(e) => {
                failed += 1;
                errors.push(format!("{}: {e}", p.display()));
            }
        }
    }

    CleanResult {
        deleted_entries: deleted,
        failed_entries: failed,
        freed_bytes: freed,
        errors,
    }
}
