use chrono::{DateTime, Local};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use uuid::Uuid;

use super::client_manager::sanitize_windows_name;
use super::store::AppStore;

#[derive(Debug, Clone, Deserialize)]
pub struct RenamerOptions {
    pub master_dir: String,
    pub strip_prefix: bool,
    pub separator: String,    // "-", "_", ". ", " "
    pub padding: String,      // "auto" | "2" | "3"
    pub sort_order: String,   // "oldest" | "newest"
    pub start_number: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenamerItem {
    pub id: String,
    pub original_name: String,
    pub original_path: String,
    pub earliest_timestamp: i64,
    pub earliest_date_str: String,
    pub proposed_name: String,
    pub proposed_path: String,
    pub status: String, // "pending" | "same" | "conflict"
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RenameExecutionResult {
    pub renamed_count: usize,
    pub synced_records: usize,
    pub errors: Vec<String>,
}

fn earliest_time_for_dir(dir: &Path) -> SystemTime {
    let mut earliest = SystemTime::now();
    if let Ok(meta) = fs::metadata(dir) {
        if let Ok(c) = meta.created() {
            if c < earliest {
                earliest = c;
            }
        }
        if let Ok(m) = meta.modified() {
            if m < earliest {
                earliest = m;
            }
        }
    }

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten().take(30) {
            if let Ok(meta) = entry.metadata() {
                if let Ok(c) = meta.created() {
                    if c < earliest {
                        earliest = c;
                    }
                }
                if let Ok(m) = meta.modified() {
                    if m < earliest {
                        earliest = m;
                    }
                }
            }
        }
    }
    earliest
}

pub fn scan_and_plan_renames(opts: &RenamerOptions) -> Result<Vec<RenamerItem>, String> {
    let master = Path::new(&opts.master_dir);
    if !master.exists() || !master.is_dir() {
        return Err("المجلد المحدد غير موجود".to_string());
    }

    let prefix_re = Regex::new(r"^\d+[\s_\-\.]+").unwrap();

    let mut raw: Vec<(String, PathBuf, SystemTime)> = Vec::new();
    let entries = fs::read_dir(master).map_err(|e| format!("فشل قراءة المجلد: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let earliest = earliest_time_for_dir(&p);
        raw.push((name, p, earliest));
    }

    if opts.sort_order == "newest" {
        raw.sort_by(|a, b| b.2.cmp(&a.2));
    } else {
        raw.sort_by(|a, b| a.2.cmp(&b.2));
    }

    let total = raw.len();
    let pad_width = match opts.padding.as_str() {
        "2" => 2,
        "3" => 3,
        _ => {
            let max_num = opts.start_number + total.saturating_sub(1);
            max_num.to_string().len().max(2)
        }
    };

    let mut items: Vec<RenamerItem> = raw
        .into_iter()
        .enumerate()
        .map(|(idx, (orig_name, orig_path, earliest))| {
            let num = opts.start_number + idx;
            let base = if opts.strip_prefix {
                let stripped = prefix_re.replace(&orig_name, "").trim().to_string();
                if stripped.is_empty() {
                    orig_name.clone()
                } else {
                    stripped
                }
            } else {
                orig_name.clone()
            };

            let proposed_name = format!("{:0width$}{}{}", num, opts.separator, base, width = pad_width);
            let proposed_path = master.join(&proposed_name);

            let dt: DateTime<Local> = earliest.into();
            let ts = dt.timestamp();
            let date_str = dt.format("%Y-%m-%d").to_string();

            RenamerItem {
                id: Uuid::new_v4().to_string()[..8].to_string(),
                original_name: orig_name,
                original_path: orig_path.to_string_lossy().to_string(),
                earliest_timestamp: ts,
                earliest_date_str: date_str,
                proposed_name,
                proposed_path: proposed_path.to_string_lossy().to_string(),
                status: "pending".to_string(),
                selected: true,
            }
        })
        .collect();

    recompute_statuses(&mut items);
    Ok(items)
}

pub fn recompute_statuses(items: &mut [RenamerItem]) {
    let mut target_counts = std::collections::HashMap::<String, usize>::new();
    let existing_originals: HashSet<String> = items
        .iter()
        .map(|it| it.original_name.to_lowercase())
        .collect();

    for it in items.iter_mut() {
        let safe = sanitize_windows_name(&it.proposed_name);
        it.proposed_name = safe;
        if let Some(parent) = Path::new(&it.original_path).parent() {
            it.proposed_path = parent.join(&it.proposed_name).to_string_lossy().to_string();
        }
        if it.selected {
            *target_counts.entry(it.proposed_name.to_lowercase()).or_insert(0) += 1;
        }
    }

    for it in items.iter_mut() {
        if it.proposed_name.is_empty() {
            it.status = "conflict".to_string();
            continue;
        }
        if it.proposed_name == it.original_name {
            it.status = "same".to_string();
            continue;
        }
        let lower_target = it.proposed_name.to_lowercase();
        let dup = target_counts.get(&lower_target).copied().unwrap_or(0) > 1;
        let collides_unmanaged = Path::new(&it.proposed_path).exists()
            && !existing_originals.contains(&lower_target);

        if dup || collides_unmanaged {
            it.status = "conflict".to_string();
        } else {
            it.status = "pending".to_string();
        }
    }
}

/// Safe two-phase atomic rename with automatic rollback on failure
pub fn execute_chronological_renames(
    store: &AppStore,
    mut items: Vec<RenamerItem>,
) -> Result<RenameExecutionResult, String> {
    recompute_statuses(&mut items);

    let to_rename: Vec<RenamerItem> = items
        .into_iter()
        .filter(|it| it.selected && it.status == "pending")
        .collect();

    if to_rename.is_empty() {
        return Ok(RenameExecutionResult {
            renamed_count: 0,
            synced_records: 0,
            errors: Vec::new(),
        });
    }

    let token = &Uuid::new_v4().to_string()[..8];
    let mut phase1_done: Vec<(PathBuf, PathBuf, RenamerItem)> = Vec::new();
    let mut errors = Vec::new();

    // Phase 1: move each folder to a unique temporary sibling name
    for (idx, item) in to_rename.into_iter().enumerate() {
        let orig = PathBuf::from(&item.original_path);
        let Some(parent) = orig.parent() else {
            errors.push(format!("مسار غير صالح: {}", item.original_path));
            continue;
        };
        let temp_path = parent.join(format!("._temp_ren_{token}_{idx}"));
        match fs::rename(&orig, &temp_path) {
            Ok(_) => phase1_done.push((orig, temp_path, item)),
            Err(e) => {
                // Rollback phase 1
                for (r_orig, r_temp, _) in phase1_done.into_iter().rev() {
                    let _ = fs::rename(r_temp, r_orig);
                }
                return Err(format!(
                    "توقفت العملية وتم التراجع تلقائياً بسبب فشل إعادة تسمية '{}': {e}",
                    item.original_name
                ));
            }
        }
    }

    // Phase 2: move from temporary name to final name
    let mut renamed_count = 0usize;
    let mut synced_records = 0usize;
    for (orig, temp_path, item) in phase1_done {
        let target = PathBuf::from(&item.proposed_path);
        match fs::rename(&temp_path, &target) {
            Ok(_) => {
                renamed_count += 1;
                if let Ok(synced) = store.sync_renamed_path(
                    &item.original_path,
                    &item.proposed_path,
                    &item.proposed_name,
                ) {
                    synced_records += synced;
                }
            }
            Err(e) => {
                // Attempt to restore original name for this entry
                let _ = fs::rename(&temp_path, &orig);
                errors.push(format!("فشل تسمية '{}': {e}", item.original_name));
            }
        }
    }

    Ok(RenameExecutionResult {
        renamed_count,
        synced_records,
        errors,
    })
}
