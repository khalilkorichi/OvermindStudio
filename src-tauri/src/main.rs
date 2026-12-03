#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(exit_code) = overmind_studio_lib::maybe_run_updater_helper() {
        std::process::exit(exit_code);
    }
    overmind_studio_lib::run();
}
