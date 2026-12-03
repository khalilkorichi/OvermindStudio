mod commands;
mod core;

use std::sync::Arc;
use tauri::Manager;

use commands::AppState;
use core::media::ThumbnailCache;
use core::store::AppStore;
use core::template_engine::seed_builtin_templates;

pub fn maybe_run_updater_helper() -> Option<i32> {
    core::updater::maybe_run_updater_helper()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = Arc::new(AppStore::new().expect("Failed to initialize AppStore"));
    let thumbs = Arc::new(ThumbnailCache::new(250));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup({
            let store_clone = store.clone();
            move |app| {
                let resource_dir = app
                    .path()
                    .resource_dir()
                    .ok()
                    .map(|p| p.join("resources").join("templates"));

                let dev_templates = std::path::PathBuf::from("resources").join("templates");
                let src = resource_dir
                    .filter(|p| p.exists())
                    .or_else(|| dev_templates.exists().then_some(dev_templates));

                seed_builtin_templates(src.as_deref(), store_clone.templates_dir());
                let base_dir = store_clone.base_dir().to_path_buf();
                core::updater::cleanup_old_update_artifacts(&base_dir);
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    core::updater::cleanup_old_update_artifacts(&base_dir);
                });
                Ok(())
            }
        })
        .manage(AppState { store, thumbs })
        .invoke_handler(tauri::generate_handler![
            commands::get_dashboard_summary,
            commands::list_clients,
            commands::create_client,
            commands::register_existing_client_folder,
            commands::delete_client,
            commands::create_client_month,
            commands::create_client_project,
            commands::ensure_client_brand_assets,
            commands::get_client_years_months,
            commands::open_client_folder,
            commands::list_favorites,
            commands::add_favorite_path,
            commands::delete_favorite,
            commands::list_recents,
            commands::clear_recents,
            commands::scan_reviews,
            commands::approve_review_file,
            commands::approve_review_batch,
            commands::set_review_tag,
            commands::scan_temp_folders,
            commands::clean_single_temp,
            commands::clean_all_temps,
            commands::get_templates,
            commands::get_template_preview,
            commands::generate_from_template,
            commands::create_custom_template,
            commands::plan_chronological_renames,
            commands::validate_renamer_items,
            commands::run_chronological_renames,
            commands::get_gemini_models,
            commands::scan_organizer_path,
            commands::build_organizer_plan,
            commands::analyze_organizer_with_ai,
            commands::execute_organizer_plan,
            commands::get_latest_undo_session,
            commands::undo_organizer_migration,
            commands::scan_organizer_leftovers,
            commands::delete_organizer_leftovers,
            commands::run_post_migration_action,
            commands::test_gemini_api,
            commands::get_settings,
            commands::save_settings,
            commands::get_data_stats,
            commands::get_backups,
            commands::create_backup_now,
            commands::restore_backup_by_id,
            commands::delete_backup_by_id,
            commands::check_app_updates,
            commands::install_app_update,
            commands::take_last_update_status,
            commands::open_path,
            commands::reveal_path,
            commands::get_thumbnail,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Overmind Studio");
}
