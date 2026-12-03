use parking_lot::Mutex;
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

use crate::core::backup::{
    create_backup, delete_backup, list_backups, restore_backup, BackupManifest,
};
use crate::core::chronological_renamer::{
    execute_chronological_renames, recompute_statuses, scan_and_plan_renames,
    RenameExecutionResult, RenamerItem, RenamerOptions,
};
use crate::core::client_manager::{
    auto_generate_code, create_brand_assets, create_month_structure, create_project_structure,
    delete_path_safe, inspect_client_details, list_client_years_months, sanitize_windows_name,
    ClientDetails, ClientYearMonth,
};
use crate::core::media::{
    export_delivery_zip, generate_social_variants, open_in_windows_shell, reveal_in_explorer,
    DeliveryZipResult, SocialExportResult, ThumbnailCache,
};
use crate::core::organizer::{
    analyze_plan_with_gemini, build_heuristic_plan_with_rules, delete_verified_empty_folders,
    detect_duplicate_files, estimate_ai_plan_cost, execute_migration_plan_with_undo,
    get_latest_undo_session_for_root, post_migration_action, scan_leftover_empty_folders,
    scan_organizer_directory, test_gemini_connection, undo_migration_session, AiCostEstimate,
    DuplicateGroup, LeftoverCleanupResult, LeftoverFolderCandidate, MigrationExecutionResult,
    MigrationPlan, PlannedFileMove, ScannedClientFolder, UndoExecutionResult, UndoSessionSummary,
    AVAILABLE_GEMINI_MODELS,
};
use crate::core::review_pipeline::{
    approve_batch, approve_design_file, scan_all_reviews, undo_approve_design_file,
    ApproveBatchResult, ReviewDesignItem,
};
use crate::core::store::{
    AppStore, ClientRecord, DataStats, FavoriteRecord, OrganizerRule, PublicSettings, RecentRecord,
    ReviewMeta, SettingsPatch, TaskRecord, TimeEntryRecord,
};
use crate::core::temp_cleaner::{
    clean_temp_folder, scan_all_temp_folders, CleanResult, TempFolderItem,
};
use crate::core::template_engine::{
    apply_template, list_templates, preview_template, save_custom_template, TemplateInfo,
    TemplatePreview,
};
use crate::core::updater::{
    check_for_updates, download_and_prepare_update, take_last_update_status as consume_update_status,
    UpdateCheckResult, UpdateResultRecord,
};
use crate::core::watcher::WorkspaceWatcher;

pub struct DashboardCacheEntry {
    pub summary: DashboardSummary,
    pub updated_at: Instant,
}

pub struct AppState {
    pub store: Arc<AppStore>,
    pub thumbs: Arc<ThumbnailCache>,
    pub watcher: Arc<WorkspaceWatcher>,
    pub dashboard_cache: Arc<Mutex<Option<DashboardCacheEntry>>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DashboardSummary {
    pub clients_count: usize,
    pub pending_reviews_count: usize,
    pub favorites_count: usize,
    pub temp_total_bytes: u64,
    pub temp_folders_count: usize,
    pub pending_reviews: Vec<ReviewDesignItem>,
    pub recents: Vec<RecentRecord>,
}

// ─── Dashboard ─────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_dashboard_summary(
    state: State<'_, AppState>,
    force_refresh: Option<bool>,
) -> Result<DashboardSummary, String> {
    let force = force_refresh.unwrap_or(false);
    if !force && !state.watcher.is_dirty() {
        let guard = state.dashboard_cache.lock();
        if let Some(entry) = guard.as_ref() {
            if entry.updated_at.elapsed() < Duration::from_secs(60) {
                return Ok(entry.summary.clone());
            }
        }
    }

    let store = state.store.clone();
    let watcher = state.watcher.clone();
    let cache = state.dashboard_cache.clone();

    tokio::task::spawn_blocking(move || {
        let clients = store.list_clients();
        let favorites = store.list_favorites();
        let recents = store.list_recents();
        let reviews = scan_all_reviews(&store);
        let temps = scan_all_temp_folders(&store);
        let temp_total_bytes: u64 = temps.iter().map(|t| t.size_bytes).sum();

        let summary = DashboardSummary {
            clients_count: clients.len(),
            pending_reviews_count: reviews.len(),
            favorites_count: favorites.len(),
            temp_total_bytes,
            temp_folders_count: temps.len(),
            pending_reviews: reviews.into_iter().take(6).collect(),
            recents: recents.into_iter().take(8).collect(),
        };
        *cache.lock() = Some(DashboardCacheEntry {
            summary: summary.clone(),
            updated_at: Instant::now(),
        });
        watcher.clear_dirty();
        summary
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))
}

// ─── Clients ───────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_clients(state: State<'_, AppState>) -> Vec<ClientRecord> {
    state.store.list_clients()
}

#[tauri::command]
pub fn create_client(
    state: State<'_, AppState>,
    base_dir: String,
    name: String,
    code: String,
    logo_path: String,
    create_brand: bool,
) -> Result<ClientRecord, String> {
    let safe_name = sanitize_windows_name(&name);
    if safe_name.is_empty() {
        return Err("يرجى إدخال اسم عميل صالح".to_string());
    }
    let root = Path::new(&base_dir).join(&safe_name);
    std::fs::create_dir_all(&root).map_err(|e| format!("فشل إنشاء مجلد العميل: {e}"))?;
    let root_str = root.to_string_lossy().to_string();

    if create_brand {
        create_brand_assets(&root_str)?;
    }
    let final_code = if code.trim().is_empty() {
        auto_generate_code(&safe_name)
    } else {
        code
    };
    let res = state
        .store
        .add_client(safe_name, final_code, root_str, logo_path);
    if res.is_ok() {
        state.watcher.sync_client_roots(&state.store);
        state.watcher.mark_dirty();
    }
    res
}

#[tauri::command]
pub fn register_existing_client_folder(
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<ClientRecord, String> {
    let p = Path::new(&folder_path);
    if !p.exists() || !p.is_dir() {
        return Err("المسار المسحوب ليس مجلداً صالحاً".to_string());
    }
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Client")
        .to_string();
    let code = auto_generate_code(&name);
    let res = state
        .store
        .add_client(name, code, folder_path, String::new());
    if res.is_ok() {
        state.watcher.sync_client_roots(&state.store);
        state.watcher.mark_dirty();
    }
    res
}

#[tauri::command]
pub fn delete_client(
    state: State<'_, AppState>,
    client_id: String,
    delete_from_disk: bool,
    permanent: bool,
) -> Result<(), String> {
    if let Some(client) = state.store.remove_client(&client_id)? {
        if delete_from_disk {
            delete_path_safe(&client.root_path, permanent)?;
        }
        state.watcher.sync_client_roots(&state.store);
        state.watcher.mark_dirty();
    }
    Ok(())
}

#[tauri::command]
pub fn create_client_month(
    state: State<'_, AppState>,
    client_id: String,
    client_root: String,
    client_name: String,
    year: u32,
    month: u32,
) -> Result<String, String> {
    let path = create_month_structure(&client_root, year, month)?;
    state.store.touch_client(&client_id);
    let _ = state
        .store
        .add_recent("month", &format!("{client_name} - {year}/{month:02}"), &path);
    Ok(path)
}

#[tauri::command]
pub fn create_client_project(
    state: State<'_, AppState>,
    client_id: String,
    client_root: String,
    client_name: String,
    year: u32,
    month: u32,
    project_name: String,
) -> Result<String, String> {
    let path = create_project_structure(&client_root, year, month, &project_name)?;
    state.store.touch_client(&client_id);
    let _ = state
        .store
        .add_recent("project", &format!("{client_name} / {project_name}"), &path);
    Ok(path)
}

#[tauri::command]
pub fn ensure_client_brand_assets(
    state: State<'_, AppState>,
    client_id: String,
    client_root: String,
) -> Result<String, String> {
    let path = create_brand_assets(&client_root)?;
    state.store.touch_client(&client_id);
    open_in_windows_shell(&path)?;
    Ok(path)
}

#[tauri::command]
pub fn get_client_years_months(client_root: String) -> Vec<ClientYearMonth> {
    list_client_years_months(&client_root)
}

#[tauri::command]
pub fn open_client_folder(
    state: State<'_, AppState>,
    client_id: String,
    client_name: String,
    client_root: String,
) -> Result<(), String> {
    open_in_windows_shell(&client_root)?;
    state.store.touch_client(&client_id);
    let _ = state.store.add_recent("client", &client_name, &client_root);
    Ok(())
}

// ─── Favorites & Recents ───────────────────────────────────────────────────

#[tauri::command]
pub fn list_favorites(state: State<'_, AppState>) -> Vec<FavoriteRecord> {
    state.store.list_favorites()
}

#[tauri::command]
pub fn add_favorite_path(
    state: State<'_, AppState>,
    path: String,
    client_name: Option<String>,
) -> Result<FavoriteRecord, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err("المسار غير موجود".to_string());
    }
    let title = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&path)
        .to_string();
    let item_type = if p.is_dir() { "folder" } else { "file" }.to_string();
    state
        .store
        .add_favorite(title, path, item_type, client_name.unwrap_or_default())
}

#[tauri::command]
pub fn delete_favorite(
    state: State<'_, AppState>,
    fav_id: String,
    delete_from_disk: bool,
    permanent: bool,
) -> Result<(), String> {
    if let Some(fav) = state.store.remove_favorite(&fav_id)? {
        if delete_from_disk {
            delete_path_safe(&fav.path, permanent)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_recents(state: State<'_, AppState>) -> Vec<RecentRecord> {
    state.store.list_recents()
}

#[tauri::command]
pub fn clear_recents(state: State<'_, AppState>) -> Result<(), String> {
    state.store.clear_recents()
}

// ─── Review Board ──────────────────────────────────────────────────────────

#[tauri::command]
pub async fn scan_reviews(state: State<'_, AppState>) -> Result<Vec<ReviewDesignItem>, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || scan_all_reviews(&store))
        .await
        .map_err(|e| format!("Scan error: {e}"))
}

#[tauri::command]
pub async fn approve_review_file(
    state: State<'_, AppState>,
    filepath: String,
) -> Result<String, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || approve_design_file(&store, &filepath))
        .await
        .map_err(|e| format!("Approve error: {e}"))?
}

#[tauri::command]
pub async fn approve_review_batch(
    state: State<'_, AppState>,
    filepaths: Vec<String>,
) -> Result<ApproveBatchResult, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || approve_batch(&store, &filepaths))
        .await
        .map_err(|e| format!("Batch approve error: {e}"))
}

#[tauri::command]
pub fn set_review_tag(
    state: State<'_, AppState>,
    filepath: String,
    tag: Option<String>,
) -> Result<(), String> {
    state.store.set_design_tag(&filepath, tag)
}

// ─── Temp Cleaner ──────────────────────────────────────────────────────────

#[tauri::command]
pub async fn scan_temp_folders(state: State<'_, AppState>) -> Result<Vec<TempFolderItem>, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || scan_all_temp_folders(&store))
        .await
        .map_err(|e| format!("Temp scan error: {e}"))
}

#[tauri::command]
pub async fn clean_single_temp(
    folder_path: String,
    use_recycle_bin: bool,
) -> Result<CleanResult, String> {
    tokio::task::spawn_blocking(move || clean_temp_folder(&folder_path, use_recycle_bin))
        .await
        .map_err(|e| format!("Temp clean error: {e}"))
}

#[tauri::command]
pub async fn clean_all_temps(
    folder_paths: Vec<String>,
    use_recycle_bin: bool,
) -> Result<CleanResult, String> {
    tokio::task::spawn_blocking(move || {
        let mut total = CleanResult {
            deleted_entries: 0,
            failed_entries: 0,
            freed_bytes: 0,
            errors: Vec::new(),
        };
        for p in folder_paths {
            let r = clean_temp_folder(&p, use_recycle_bin);
            total.deleted_entries += r.deleted_entries;
            total.failed_entries += r.failed_entries;
            total.freed_bytes += r.freed_bytes;
            total.errors.extend(r.errors);
        }
        total
    })
    .await
    .map_err(|e| format!("Clean all error: {e}"))
}

// ─── Templates ─────────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_templates(state: State<'_, AppState>) -> Vec<TemplateInfo> {
    list_templates(state.store.templates_dir())
}

#[tauri::command]
pub fn get_template_preview(template_path: String) -> Result<TemplatePreview, String> {
    preview_template(&template_path)
}

#[tauri::command]
pub fn generate_from_template(
    state: State<'_, AppState>,
    template_path: String,
    target_dir: String,
) -> Result<usize, String> {
    let created = apply_template(&template_path, &target_dir)?;
    let _ = state
        .store
        .add_recent("folder", &format!("قالب: {target_dir}"), &target_dir);
    Ok(created)
}

#[tauri::command]
pub fn create_custom_template(
    state: State<'_, AppState>,
    name: String,
    yaml_content: String,
) -> Result<TemplateInfo, String> {
    save_custom_template(state.store.templates_dir(), &name, &yaml_content)
}

// ─── Chronological Renamer ─────────────────────────────────────────────────

#[tauri::command]
pub async fn plan_chronological_renames(opts: RenamerOptions) -> Result<Vec<RenamerItem>, String> {
    tokio::task::spawn_blocking(move || scan_and_plan_renames(&opts))
        .await
        .map_err(|e| format!("Renamer scan error: {e}"))?
}

#[tauri::command]
pub fn validate_renamer_items(mut items: Vec<RenamerItem>) -> Vec<RenamerItem> {
    recompute_statuses(&mut items);
    items
}

#[tauri::command]
pub async fn run_chronological_renames(
    state: State<'_, AppState>,
    items: Vec<RenamerItem>,
) -> Result<RenameExecutionResult, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || execute_chronological_renames(&store, items))
        .await
        .map_err(|e| format!("Renamer execute error: {e}"))?
}

// ─── AI Smart Organizer ────────────────────────────────────────────────────

#[tauri::command]
pub fn get_gemini_models() -> Vec<String> {
    AVAILABLE_GEMINI_MODELS.iter().map(|s| s.to_string()).collect()
}

#[tauri::command]
pub async fn scan_organizer_path(
    state: State<'_, AppState>,
    dir_path: String,
    mode: String,
) -> Result<Vec<ScannedClientFolder>, String> {
    if mode.eq_ignore_ascii_case("MASTER") {
        let _ = state.store.apply_settings_patch(SettingsPatch {
            master_clients_path: Some(dir_path.clone()),
            ..Default::default()
        });
    }
    tokio::task::spawn_blocking(move || scan_organizer_directory(&dir_path, &mode))
        .await
        .map_err(|e| format!("Organizer scan error: {e}"))?
}

#[tauri::command]
pub fn build_organizer_plan(
    state: State<'_, AppState>,
    client: ScannedClientFolder,
    global_mode: String,
) -> MigrationPlan {
    let rules = state.store.list_custom_rules();
    build_heuristic_plan_with_rules(&client, &global_mode, &rules)
}

#[tauri::command]
pub async fn detect_organizer_duplicates(
    items: Vec<PlannedFileMove>,
) -> Result<Vec<DuplicateGroup>, String> {
    tokio::task::spawn_blocking(move || detect_duplicate_files(&items))
        .await
        .map_err(|e| format!("Duplicate scan error: {e}"))
}

#[tauri::command]
pub fn estimate_organizer_ai_cost(
    state: State<'_, AppState>,
    plan: MigrationPlan,
) -> AiCostEstimate {
    let (_, model) = state.store.get_gemini_credentials();
    estimate_ai_plan_cost(&plan, &model)
}

#[tauri::command]
pub fn list_organizer_rules(state: State<'_, AppState>) -> Vec<OrganizerRule> {
    state.store.list_custom_rules()
}

#[tauri::command]
pub fn save_organizer_rules(
    state: State<'_, AppState>,
    rules: Vec<OrganizerRule>,
) -> Result<Vec<OrganizerRule>, String> {
    state.store.save_custom_rules(rules)
}

#[tauri::command]
pub async fn analyze_organizer_with_ai(
    state: State<'_, AppState>,
    plan: MigrationPlan,
) -> Result<MigrationPlan, String> {
    let (api_key, model) = state.store.get_gemini_credentials();
    analyze_plan_with_gemini(&api_key, &model, plan).await
}

#[tauri::command]
pub async fn execute_organizer_plan(
    app: AppHandle,
    state: State<'_, AppState>,
    plan: MigrationPlan,
) -> Result<MigrationExecutionResult, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || {
        execute_migration_plan_with_undo(
            store.undo_sessions_dir(),
            Some(&store),
            &plan,
            |progress| {
                let _ = app.emit("migration-progress", progress);
            },
        )
    })
    .await
    .map_err(|e| format!("Migration execution error: {e}"))?
}

#[tauri::command]
pub fn get_latest_undo_session(
    state: State<'_, AppState>,
    source_root: String,
) -> Option<UndoSessionSummary> {
    get_latest_undo_session_for_root(state.store.undo_sessions_dir(), &source_root)
}

#[tauri::command]
pub async fn undo_organizer_migration(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<UndoExecutionResult, String> {
    let store = state.store.clone();
    tokio::task::spawn_blocking(move || {
        undo_migration_session(store.undo_sessions_dir(), Some(&store), &session_id)
    })
    .await
    .map_err(|e| format!("Undo execution error: {e}"))?
}

#[tauri::command]
pub async fn scan_organizer_leftovers(
    state: State<'_, AppState>,
    source_root: String,
    session_id: Option<String>,
) -> Result<Vec<LeftoverFolderCandidate>, String> {
    let undo_dir = state.store.undo_sessions_dir().to_path_buf();
    tokio::task::spawn_blocking(move || {
        scan_leftover_empty_folders(&undo_dir, &source_root, session_id.as_deref())
    })
    .await
    .map_err(|e| format!("Leftover scan error: {e}"))?
}

#[tauri::command]
pub async fn delete_organizer_leftovers(
    state: State<'_, AppState>,
    source_root: String,
    folder_paths: Vec<String>,
    use_recycle_bin: bool,
    session_id: Option<String>,
) -> Result<LeftoverCleanupResult, String> {
    let undo_dir = state.store.undo_sessions_dir().to_path_buf();
    tokio::task::spawn_blocking(move || {
        delete_verified_empty_folders(
            &undo_dir,
            &source_root,
            &folder_paths,
            use_recycle_bin,
            session_id.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Leftover delete error: {e}"))?
}

#[tauri::command]
pub async fn run_post_migration_action(
    source_root: String,
    action: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || post_migration_action(&source_root, &action))
        .await
        .map_err(|e| format!("Post migration error: {e}"))?
}

#[tauri::command]
pub async fn test_gemini_api(
    state: State<'_, AppState>,
    api_key_override: Option<String>,
    model_override: Option<String>,
) -> Result<String, String> {
    let (saved_key, saved_model) = state.store.get_gemini_credentials();
    let key = api_key_override
        .filter(|k| !k.trim().is_empty())
        .unwrap_or(saved_key);
    let model = model_override
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(saved_model);
    test_gemini_connection(&key, &model).await
}

// ─── Settings, Backups & Auto-Updater ──────────────────────────────────────

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> PublicSettings {
    state.store.get_public_settings()
}

#[tauri::command]
pub fn save_settings(
    state: State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<PublicSettings, String> {
    state.store.apply_settings_patch(patch)
}

#[tauri::command]
pub fn get_data_stats(state: State<'_, AppState>) -> DataStats {
    state.store.get_stats()
}

#[tauri::command]
pub fn get_backups(state: State<'_, AppState>) -> Vec<BackupManifest> {
    list_backups(&state.store)
}

#[tauri::command]
pub fn create_backup_now(
    state: State<'_, AppState>,
    reason: Option<String>,
) -> Result<BackupManifest, String> {
    create_backup(
        &state.store,
        reason.as_deref().unwrap_or("نسخة احتياطية يدوية"),
    )
}

#[tauri::command]
pub fn restore_backup_by_id(
    state: State<'_, AppState>,
    backup_id: String,
) -> Result<String, String> {
    restore_backup(&state.store, &backup_id)
}

#[tauri::command]
pub fn delete_backup_by_id(state: State<'_, AppState>, backup_id: String) -> Result<(), String> {
    delete_backup(&state.store, &backup_id)
}

#[tauri::command]
pub async fn check_app_updates(
    state: State<'_, AppState>,
    repo_override: Option<String>,
) -> Result<UpdateCheckResult, String> {
    check_for_updates(&state.store, repo_override).await
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
    info: UpdateCheckResult,
) -> Result<String, String> {
    let app_clone = app.clone();
    let backup_id = download_and_prepare_update(&state.store, &info, move |progress| {
        let _ = app_clone.emit("update-progress", progress);
    })
    .await?;

    // Give the UI 450ms to render 100% status, then cleanly exit so the native Rust helper swaps & relaunches
    let app_exit = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(450)).await;
        app_exit.exit(0);
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        std::process::exit(0);
    });

    Ok(backup_id)
}

#[tauri::command]
pub fn take_last_update_status(state: State<'_, AppState>) -> Option<UpdateResultRecord> {
    consume_update_status(state.store.base_dir())
}

// ─── Shell & Media ─────────────────────────────────────────────────────────

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    open_in_windows_shell(&path)
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    reveal_in_explorer(&path)
}

#[tauri::command]
pub async fn get_thumbnail(
    state: State<'_, AppState>,
    filepath: String,
    max_size: Option<u32>,
) -> Result<String, String> {
    let thumbs = state.thumbs.clone();
    let size = max_size.unwrap_or(144);
    tokio::task::spawn_blocking(move || thumbs.get_or_generate(&filepath, size))
        .await
        .map_err(|e| format!("Thumb error: {e}"))?
}

// ─── Client Details, Review Notes/Undo, Delivery ZIP, Social Variants ──────

#[tauri::command]
pub async fn get_client_details(
    state: State<'_, AppState>,
    client_id: String,
) -> Result<ClientDetails, String> {
    let client = state
        .store
        .list_clients()
        .into_iter()
        .find(|c| c.id == client_id)
        .ok_or_else(|| "العميل غير موجود".to_string())?;
    tokio::task::spawn_blocking(move || inspect_client_details(&client))
        .await
        .map_err(|e| format!("Details error: {e}"))
}

#[tauri::command]
pub fn update_review_status(
    state: State<'_, AppState>,
    filepath: String,
    status: String,
    note: String,
) -> Result<ReviewMeta, String> {
    state.watcher.mark_dirty();
    state.store.set_review_meta(&filepath, status, note)
}

#[tauri::command]
pub async fn undo_approve_review_file(
    state: State<'_, AppState>,
    approved_path: String,
    original_path: String,
) -> Result<String, String> {
    let store = state.store.clone();
    state.watcher.mark_dirty();
    tokio::task::spawn_blocking(move || undo_approve_design_file(&store, &approved_path, &original_path))
        .await
        .map_err(|e| format!("Undo approve error: {e}"))?
}

#[tauri::command]
pub async fn export_client_delivery_zip(
    client_root: String,
    client_code: String,
    client_name: String,
    output_dir: Option<String>,
) -> Result<DeliveryZipResult, String> {
    tokio::task::spawn_blocking(move || {
        export_delivery_zip(&client_root, &client_code, &client_name, output_dir.as_deref())
    })
    .await
    .map_err(|e| format!("ZIP export error: {e}"))?
}

#[tauri::command]
pub async fn export_social_variants(
    filepath: String,
    ratios: Vec<String>,
    add_watermark: bool,
) -> Result<SocialExportResult, String> {
    tokio::task::spawn_blocking(move || generate_social_variants(&filepath, &ratios, add_watermark))
        .await
        .map_err(|e| format!("Social export error: {e}"))?
}

// ─── Tasks & Time Tracker ──────────────────────────────────────────────────

#[tauri::command]
pub fn list_tasks(state: State<'_, AppState>) -> Vec<TaskRecord> {
    state.store.list_tasks()
}

#[tauri::command]
pub fn upsert_task(state: State<'_, AppState>, task: TaskRecord) -> Result<TaskRecord, String> {
    state.store.upsert_task(task)
}

#[tauri::command]
pub fn delete_task(state: State<'_, AppState>, task_id: String) -> Result<(), String> {
    state.store.delete_task(&task_id)
}

#[tauri::command]
pub fn list_time_entries(state: State<'_, AppState>) -> Vec<TimeEntryRecord> {
    state.store.list_time_entries()
}

#[tauri::command]
pub fn add_time_entry(
    state: State<'_, AppState>,
    entry: TimeEntryRecord,
) -> Result<TimeEntryRecord, String> {
    state.store.add_time_entry(entry)
}

#[tauri::command]
pub fn delete_time_entry(state: State<'_, AppState>, entry_id: String) -> Result<(), String> {
    state.store.delete_time_entry(&entry_id)
}
