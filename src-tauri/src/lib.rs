mod commands;
mod core;

use parking_lot::Mutex;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

use commands::AppState;
use core::media::ThumbnailCache;
use core::store::AppStore;
use core::template_engine::seed_builtin_templates;
use core::watcher::WorkspaceWatcher;

pub fn maybe_run_updater_helper() -> Option<i32> {
    core::updater::maybe_run_updater_helper()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = Arc::new(AppStore::new().expect("Failed to initialize AppStore"));
    let thumbs = Arc::new(ThumbnailCache::new(300));
    let watcher = Arc::new(WorkspaceWatcher::new());
    let dashboard_cache = Arc::new(Mutex::new(None));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .setup({
            let store_clone = store.clone();
            let watcher_clone = watcher.clone();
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
                let base_dir_delayed = base_dir.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    core::updater::cleanup_old_update_artifacts(&base_dir_delayed);
                });

                // Start filesystem watcher for Dashboard cache invalidation & 02_In_Review alerts
                watcher_clone.start(app.handle().clone(), store_clone.clone());

                // Scheduled backup runner on boot + hourly background check
                let store_backup = store_clone.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    loop {
                        core::backup::run_scheduled_backup_if_due(&store_backup);
                        std::thread::sleep(std::time::Duration::from_secs(3600));
                    }
                });

                // System Tray icon with Show / Hide / Quit actions
                if let (Ok(show_i), Ok(hide_i), Ok(quit_i)) = (
                    MenuItem::with_id(app, "tray_show", "إظهار Overmind Studio", true, None::<&str>),
                    MenuItem::with_id(app, "tray_hide", "تصغير إلى شريط النظام", true, None::<&str>),
                    MenuItem::with_id(app, "tray_quit", "إغلاق البرنامج", true, None::<&str>),
                ) {
                    if let Ok(menu) = Menu::with_items(app, &[&show_i, &hide_i, &quit_i]) {
                        let mut builder = TrayIconBuilder::with_id("main-tray")
                            .tooltip("Overmind Studio")
                            .menu(&menu)
                            .show_menu_on_left_click(false)
                            .on_menu_event(|app, event| match event.id.as_ref() {
                                "tray_show" => {
                                    if let Some(w) = app.get_webview_window("main") {
                                        let _ = w.unminimize();
                                        let _ = w.show();
                                        let _ = w.set_focus();
                                    }
                                }
                                "tray_hide" => {
                                    if let Some(w) = app.get_webview_window("main") {
                                        let _ = w.hide();
                                    }
                                }
                                "tray_quit" => {
                                    app.exit(0);
                                }
                                _ => {}
                            })
                            .on_tray_icon_event(|tray, event| {
                                if let TrayIconEvent::Click {
                                    button: MouseButton::Left,
                                    button_state: MouseButtonState::Up,
                                    ..
                                } = event
                                {
                                    if let Some(w) = tray.app_handle().get_webview_window("main") {
                                        let _ = w.unminimize();
                                        let _ = w.show();
                                        let _ = w.set_focus();
                                    }
                                }
                            });
                        if let Some(icon) = app.default_window_icon().cloned() {
                            builder = builder.icon(icon);
                        }
                        let _ = builder.build(app);
                    }
                }

                Ok(())
            }
        })
        .manage(AppState {
            store,
            thumbs,
            watcher,
            dashboard_cache,
        })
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
            commands::get_client_details,
            commands::open_client_folder,
            commands::list_favorites,
            commands::add_favorite_path,
            commands::delete_favorite,
            commands::list_recents,
            commands::clear_recents,
            commands::scan_reviews,
            commands::approve_review_file,
            commands::approve_review_batch,
            commands::undo_approve_review_file,
            commands::update_review_status,
            commands::set_review_tag,
            commands::export_client_delivery_zip,
            commands::export_social_variants,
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
            commands::detect_organizer_duplicates,
            commands::estimate_organizer_ai_cost,
            commands::list_organizer_rules,
            commands::save_organizer_rules,
            commands::analyze_organizer_with_ai,
            commands::execute_organizer_plan,
            commands::get_latest_undo_session,
            commands::undo_organizer_migration,
            commands::scan_organizer_leftovers,
            commands::delete_organizer_leftovers,
            commands::run_post_migration_action,
            commands::test_gemini_api,
            commands::list_tasks,
            commands::upsert_task,
            commands::delete_task,
            commands::list_time_entries,
            commands::add_time_entry,
            commands::delete_time_entry,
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
