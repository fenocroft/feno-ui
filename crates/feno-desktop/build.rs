fn main() {
    #[cfg(feature = "desktop")]
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "hub_list_daemons",
            "hub_add_daemon",
            "hub_reauthenticate_daemon",
            "hub_remove_daemon",
            "hub_request",
            "hub_subscribe",
            "hub_unsubscribe",
            "hub_set_keep_in_tray",
            "hub_get_keep_in_tray",
            "hub_take_navigation",
            "hub_local_daemon_status",
            "hub_start_local_daemon",
        ]),
    ))
    .expect("build Tauri command permissions");
}
