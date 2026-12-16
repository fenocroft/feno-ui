use feno_desktop::{HubError, profiles::Secret};
use tauri::{AppHandle, Manager, WebviewWindow};

pub const DESKTOP_APP_ID: &str = "dev.fenocroft.FenoDesktop";

pub fn configure_desktop_identity() {
    #[cfg(target_os = "linux")]
    {
        // GTK3's Wayland backend derives `xdg_toplevel.app_id` from
        // `g_get_prgname()` whenever `GtkApplication` has no explicit
        // application_id (which is how Tauri/tao constructs it). Setting
        // prgname to our reverse-DNS desktop entry ID lets KWin and GNOME
        // match `dev.fenocroft.FenoDesktop.desktop` and its hicolor icon.
        gtk::glib::set_prgname(Some(DESKTOP_APP_ID));
        gtk::glib::set_application_name("FenoCroft");
    }
}

pub fn apply_window_identity(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::GtkWindowExt;
        gtk::glib::set_prgname(Some(DESKTOP_APP_ID));
        gtk::gdk::set_program_class(DESKTOP_APP_ID);
        gtk::Window::set_default_icon_name(DESKTOP_APP_ID);
        if let Ok(gtk_window) = window.gtk_window() {
            gtk_window.set_icon_name(Some(DESKTOP_APP_ID));
        }
    }
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

pub fn configure_rendering() {
    #[cfg(target_os = "linux")]
    {
        let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").is_ok_and(|value| value == "wayland");
        let affected_gpu = || {
            std::fs::read_dir("/sys/class/drm").is_ok_and(|mut devices| {
                devices.any(|device| {
                    device.ok().is_some_and(|device| {
                        let name = device.file_name();
                        !name.to_string_lossy().contains('-')
                            && std::fs::read_to_string(device.path().join("device/vendor"))
                                .is_ok_and(|vendor| matches!(vendor.trim(), "0x10de" | "0x1002"))
                    })
                })
            })
        };
        let safe = match std::env::var("FENO_DESKTOP_SAFE_RENDER").as_deref() {
            Ok("1") => true,
            Ok("0") => false,
            _ => wayland && affected_gpu(),
        };
        if safe {
            // Called from main before GTK, Tauri, or the async runtime
            // starts any threads.
            unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
        }
    }
}

#[cfg(target_os = "linux")]
#[derive(Default)]
struct TrayWatcher(std::sync::atomic::AtomicBool);

pub fn watch_tray(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    {
        use gtk::gio;
        use std::sync::atomic::Ordering;
        app.manage(TrayWatcher::default());
        let appeared = app.clone();
        let vanished = app.clone();
        gio::bus_watch_name(
            gio::BusType::Session,
            "org.kde.StatusNotifierWatcher",
            gio::BusNameWatcherFlags::NONE,
            move |_, _, _| {
                appeared
                    .state::<TrayWatcher>()
                    .0
                    .store(true, Ordering::Relaxed);
            },
            move |_, _| {
                let was_present = vanished
                    .state::<TrayWatcher>()
                    .0
                    .swap(false, Ordering::Relaxed);
                if was_present
                    && let Some(window) = vanished.get_webview_window(crate::WINDOW)
                    && window.is_visible().is_ok_and(|visible| !visible)
                {
                    crate::show(&vanished);
                }
            },
        );
    }
    #[cfg(target_os = "macos")]
    let _ = app;
}

pub fn tray_available(app: &AppHandle) -> bool {
    #[cfg(target_os = "linux")]
    {
        app.tray_by_id(crate::tray::TRAY).is_some()
            && app
                .try_state::<TrayWatcher>()
                .is_some_and(|state| state.0.load(std::sync::atomic::Ordering::Relaxed))
    }
    #[cfg(target_os = "macos")]
    {
        app.tray_by_id(crate::tray::TRAY).is_some()
    }
}

fn prompt_error() -> HubError {
    HubError::new("native_prompt", "Could not open the native password dialog")
}

fn cancelled() -> HubError {
    HubError::new("cancelled", "Token entry cancelled")
}

#[cfg(target_os = "linux")]
pub async fn prompt_token(window: WebviewWindow, label: String) -> Result<Secret, HubError> {
    use gtk::prelude::*;
    let (send, receive) = tokio::sync::oneshot::channel();
    let parent_window = window.clone();
    window
        .run_on_main_thread(move || {
            let Ok(parent) = parent_window.gtk_window() else {
                let _ = send.send(Err(prompt_error()));
                return;
            };
            let dialog = gtk::Dialog::with_buttons(
                Some("Daemon access token"),
                Some(&parent),
                gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
                &[
                    ("Cancel", gtk::ResponseType::Cancel),
                    ("Connect", gtk::ResponseType::Accept),
                ],
            );
            let entry = gtk::Entry::new();
            entry.set_visibility(false);
            entry.set_input_purpose(gtk::InputPurpose::Password);
            entry.set_activates_default(true);
            entry.set_width_chars(42);
            entry.set_max_length(8192);
            let label = gtk::Label::new(Some(&format!("Bearer token for {label}")));
            label.set_line_wrap(true);
            label.set_mnemonic_widget(Some(&entry));
            let content = dialog.content_area();
            content.set_spacing(8);
            content.set_border_width(12);
            content.add(&label);
            content.add(&entry);
            dialog.set_default_response(gtk::ResponseType::Accept);
            dialog.show_all();
            entry.grab_focus();
            gtk::glib::MainContext::default().spawn_local(async move {
                let response = dialog.run_future().await;
                let token = if response == gtk::ResponseType::Accept {
                    Ok(Secret::new(entry.text().to_string()))
                } else {
                    Err(cancelled())
                };
                entry.set_text("");
                dialog.close();
                let _ = send.send(token);
            });
        })
        .map_err(|_| prompt_error())?;
    receive.await.map_err(|_| prompt_error())?
}

#[cfg(target_os = "macos")]
pub async fn prompt_token(_window: WebviewWindow, label: String) -> Result<Secret, HubError> {
    use std::process::Stdio;
    use zeroize::Zeroizing;

    // Standard Additions produces a native secure text field. Only the
    // non-secret label is passed as an argument; stdout is a private pipe.
    const SCRIPT: &str = r#"on run argv
tell current application to activate
return text returned of (display dialog ("Bearer token for " & item 1 of argv) default answer "" with hidden answer buttons {"Cancel", "Connect"} default button "Connect" cancel button "Cancel" with title "Daemon access token")
end run"#;
    let output = tokio::process::Command::new("/usr/bin/osascript")
        .args(["-e", SCRIPT, "--", &label])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|_| prompt_error())?;
    let bytes = Zeroizing::new(output.stdout);
    if !output.status.success() {
        return Err(cancelled());
    }
    let token = std::str::from_utf8(&bytes).map_err(|_| prompt_error())?;
    Ok(Secret::new(token.trim_end_matches('\n').to_owned()))
}
