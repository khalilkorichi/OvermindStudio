use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use super::store::AppStore;

#[derive(Debug, Clone, Serialize)]
pub struct NewReviewFileEvent {
    pub filepath: String,
    pub filename: String,
    pub client_name: String,
}

/// Manages a background `notify` filesystem watcher across all registered client roots.
/// Invalidates the Dashboard cache on changes and emits `"new-review-file"` when a file lands in `02_In_Review`.
pub struct WorkspaceWatcher {
    dirty: Arc<AtomicBool>,
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_roots: Mutex<HashSet<PathBuf>>,
    last_emit: Arc<Mutex<Instant>>,
}

impl WorkspaceWatcher {
    pub fn new() -> Self {
        Self {
            dirty: Arc::new(AtomicBool::new(true)),
            watcher: Mutex::new(None),
            watched_roots: Mutex::new(HashSet::new()),
            last_emit: Arc::new(Mutex::new(Instant::now() - Duration::from_secs(10))),
        }
    }

    pub fn mark_dirty(&self) {
        self.dirty.store(true, Ordering::SeqCst);
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty.load(Ordering::SeqCst)
    }

    pub fn clear_dirty(&self) {
        self.dirty.store(false, Ordering::SeqCst);
    }

    pub fn start(&self, app: AppHandle, store: Arc<AppStore>) {
        let dirty = self.dirty.clone();
        let store_cb = store.clone();
        let last_emit = self.last_emit.clone();

        let watcher_res = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
            let Ok(event) = res else {
                return;
            };
            dirty.store(true, Ordering::SeqCst);

            if matches!(event.kind, EventKind::Create(_)) {
                for path in event.paths {
                    if !path.is_file() {
                        continue;
                    }
                    let in_review = path.ancestors().any(|a| {
                        a.file_name()
                            .and_then(|n| n.to_str())
                            .map(|n| n.eq_ignore_ascii_case("02_In_Review"))
                            .unwrap_or(false)
                    });
                    if !in_review {
                        continue;
                    }
                    let filename = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_string();
                    if filename.is_empty()
                        || filename.starts_with('.')
                        || filename.eq_ignore_ascii_case("thumbs.db")
                    {
                        continue;
                    }

                    // Rate-limit notifications to avoid bursts
                    {
                        let mut guard = last_emit.lock();
                        if guard.elapsed() < Duration::from_millis(800) {
                            continue;
                        }
                        *guard = Instant::now();
                    }

                    let path_str = path.to_string_lossy().to_string();
                    let lower = path_str.to_lowercase();
                    let client_name = store_cb
                        .list_clients()
                        .into_iter()
                        .find(|c| lower.starts_with(&c.root_path.to_lowercase()))
                        .map(|c| c.name)
                        .unwrap_or_else(|| "عميل".to_string());

                    let _ = app.emit(
                        "new-review-file",
                        NewReviewFileEvent {
                            filepath: path_str,
                            filename,
                            client_name,
                        },
                    );
                }
            }
        });

        if let Ok(w) = watcher_res {
            *self.watcher.lock() = Some(w);
            self.sync_client_roots(&store);
        }
    }

    pub fn sync_client_roots(&self, store: &AppStore) {
        let mut guard = self.watcher.lock();
        let Some(ref mut w) = *guard else {
            return;
        };
        let mut watched = self.watched_roots.lock();
        let desired: HashSet<PathBuf> = store
            .list_clients()
            .into_iter()
            .map(|c| PathBuf::from(c.root_path))
            .filter(|p| p.exists() && p.is_dir())
            .collect();

        for old in watched.difference(&desired).cloned().collect::<Vec<_>>() {
            let _ = w.unwatch(&old);
            watched.remove(&old);
        }
        for new_root in desired.difference(&watched).cloned().collect::<Vec<_>>() {
            if w.watch(&new_root, RecursiveMode::Recursive).is_ok() {
                watched.insert(new_root);
            }
        }
    }
}
