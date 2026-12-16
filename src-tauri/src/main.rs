// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if vault_app_lib::run_helper() {
        return;
    }
    vault_app_lib::run()
}
