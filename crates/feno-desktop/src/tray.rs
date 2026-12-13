use crate::{WINDOW, native, navigate, show};
use feno_desktop::hub::{DesktopEvent, Hub, Status, Summary};
use notify_rust::Notification;
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use tauri::{
    App, AppHandle, Manager, Wry,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

pub const TRAY: &str = "feno";
const OPEN: &str = "desktop-open";
const APPROVALS: &str = "desktop-approvals";
const CONSOLE: &str = "desktop-console";
const QUIT: &str = "desktop-quit";
const ICON: &[u8] = include_bytes!("../icons/icon.png");

pub fn setup(app: &App, hub: Hub) -> tauri::Result<()> {
    let handle = app.handle();
    let subscriptions = hub.desktop_events();
    let quit = MenuItem::with_id(handle, QUIT, "Quit", true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(handle, "Feno Desktop", true, &[&quit])?;
    app.set_menu(Menu::with_items(handle, &[&app_menu])?)?;
    if let Err(error) = setup_icon(app, &hub.list()) {
        eprintln!("Feno Desktop could not initialize the system tray: {error}");
    }
    let handle = handle.clone();
    tauri::async_runtime::spawn(async move { watch(handle, hub, subscriptions).await });
    Ok(())
}

fn setup_icon(app: &App, statuses: &[Summary]) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    if !appindicator_available() {
        // Tauri's tray backend panics if none of its AppIndicator libraries
        // can load. The GNOME Flatpak runtime does not provide one.
        eprintln!("Feno Desktop system tray unavailable: AppIndicator library not installed");
        return Ok(());
    }
    let _tray = TrayIconBuilder::with_id(TRAY)
        .icon(badge(approval_count(statuses))?)
        .tooltip("Feno Desktop")
        .menu(&tray_menu(app.handle(), statuses)?)
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    native::watch_tray(app.handle());
    Ok(())
}

#[cfg(target_os = "linux")]
fn appindicator_available() -> bool {
    // Match libappindicator-sys's runtime library names. Check loadability,
    // rather than file presence, so missing dependencies also skip the tray.
    [
        c"libayatana-appindicator3.so.1",
        c"libappindicator3.so.1",
        c"libayatana-appindicator3.so",
        c"libappindicator3.so",
    ]
    .iter()
    .any(|name| {
        // SAFETY: The names are static, NUL-terminated library names. A
        // successful dlopen is immediately paired with dlclose.
        unsafe {
            let library = libc::dlopen(name.as_ptr(), libc::RTLD_LAZY | libc::RTLD_LOCAL);
            if library.is_null() {
                return false;
            }
            libc::dlclose(library);
        }
        true
    })
}

pub fn handle_menu(app: &AppHandle, id: &str) {
    match id {
        OPEN => show(app),
        APPROVALS => navigate(app, "/approvals?daemon=all".into()),
        CONSOLE => navigate(app, "/console".into()),
        QUIT => app.exit(0),
        _ => {}
    }
}

fn approval_count(statuses: &[Summary]) -> u64 {
    statuses
        .iter()
        .filter(|status| status.enabled)
        .fold(0_u64, |sum, status| {
            sum.saturating_add(status.pending_approvals)
        })
}

fn tray_menu(app: &AppHandle, statuses: &[Summary]) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(
        app,
        OPEN,
        "Open Feno Desktop",
        true,
        None::<&str>,
    )?)?;
    menu.append(&MenuItem::with_id(
        app,
        APPROVALS,
        format!("Open Approval Inbox ({})", approval_count(statuses)),
        true,
        None::<&str>,
    )?)?;
    menu.append(&MenuItem::with_id(
        app,
        CONSOLE,
        "New Agent Session",
        true,
        None::<&str>,
    )?)?;
    if !statuses.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        for daemon in statuses {
            let status = match daemon.status {
                Status::Connected => "Connected",
                Status::Reconnecting => "Reconnecting",
                Status::AuthRequired => "Authentication required",
                Status::Offline if !daemon.enabled => "Disabled",
                Status::Offline => "Offline",
            };
            menu.append(&MenuItem::new(
                app,
                format!("{} — {status}", daemon.label),
                false,
                None::<&str>,
            )?)?;
        }
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, QUIT, "Quit", true, None::<&str>)?)?;
    Ok(menu)
}

fn badge(count: u64) -> tauri::Result<Image<'static>> {
    let icon = Image::from_bytes(ICON)?;
    if count == 0 {
        return Ok(icon.to_owned());
    }
    let mut rgba = icon.rgba().to_vec();
    let width = icon.width();
    let height = icon.height();
    let radius = width.min(height) / 4;
    let center_x = width - radius - 1;
    let center_y = height - radius - 1;
    for y in center_y - radius..=center_y + radius {
        for x in center_x - radius..=center_x + radius {
            let dx = x.abs_diff(center_x);
            let dy = y.abs_diff(center_y);
            if dx * dx + dy * dy <= radius * radius {
                let start = ((y * width + x) * 4) as usize;
                rgba[start..start + 4].copy_from_slice(&[245, 167, 52, 255]);
            }
        }
    }
    // The tray menu carries the exact count; a high-contrast mark remains
    // legible when the desktop scales the icon down to 16px.
    let mark = (radius / 7).max(1);
    for y in center_y - 3 * mark..=center_y + 3 * mark {
        if y == center_y + mark {
            continue;
        }
        for x in center_x - mark..=center_x + mark {
            let start = ((y * width + x) * 4) as usize;
            rgba[start..start + 4].copy_from_slice(&[38, 28, 15, 255]);
        }
    }
    Ok(Image::new_owned(rgba, width, height))
}

async fn watch(
    app: AppHandle,
    hub: Hub,
    mut events: tokio::sync::broadcast::Receiver<DesktopEvent>,
) {
    use tokio::sync::broadcast::error::RecvError;
    let concurrent_notifications = Arc::new(tokio::sync::Semaphore::new(16));
    loop {
        match events.recv().await {
            Ok(DesktopEvent::SummaryChanged) | Err(RecvError::Lagged(_)) => {
                let summaries = hub.list();
                let app = app.clone();
                let on_main = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Some(tray) = on_main.tray_by_id(TRAY) {
                        let count = approval_count(&summaries);
                        let _ = tray.set_icon(badge(count).ok());
                        let _ = tray
                            .set_tooltip(Some(format!("Feno Desktop — {count} pending approvals")));
                        if let Ok(menu) = tray_menu(&on_main, &summaries) {
                            let _ = tray.set_menu(Some(menu));
                        }
                    }
                });
            }
            Ok(DesktopEvent::Notification {
                daemon_id,
                label,
                event,
            }) => {
                let Some(toast) = Toast::from_event(&daemon_id, &label, &event) else {
                    continue;
                };
                let Ok(permit) = concurrent_notifications.clone().try_acquire_owned() else {
                    continue;
                };
                let app = app.clone();
                let on_main = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if on_main.get_webview_window(WINDOW).is_some_and(|window| {
                        window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false)
                    }) {
                        return;
                    }
                    tauri::async_runtime::spawn(async move {
                        toast.show(on_main).await;
                        drop(permit);
                    });
                });
            }
            Err(RecvError::Closed) => break,
        }
    }
}

struct Toast {
    title: String,
    body: String,
    route: String,
}

impl Toast {
    fn from_event(daemon_id: &str, label: &str, event: &Value) -> Option<Self> {
        let data = event.get("data")?;
        let text = |field: &str| data.get(field).and_then(Value::as_str);
        let with_query = |route: &str, id: Option<&str>| {
            let mut query = url::form_urlencoded::Serializer::new(String::new());
            query.append_pair("daemon", daemon_id);
            if let Some(id) = id {
                query.append_pair("id", id);
            }
            format!("{route}?{}", query.finish())
        };
        match event.get("type").and_then(Value::as_str)? {
            "approval.created" => {
                let approval = data.get("approval").unwrap_or(data);
                let id = approval
                    .get("id")
                    .and_then(Value::as_str)
                    .or_else(|| text("approval_id"));
                let agent =
                    text("agent_id").or_else(|| approval.get("agent_id").and_then(Value::as_str));
                let tool = approval
                    .get("tool_name")
                    .or_else(|| approval.get("tool"))
                    .and_then(Value::as_str);
                let repo = approval
                    .get("repo_id")
                    .and_then(Value::as_str)
                    .or_else(|| {
                        approval
                            .pointer("/tool_args/repo_id")
                            .and_then(Value::as_str)
                    })
                    .or_else(|| {
                        approval
                            .pointer("/tool_args/repository")
                            .and_then(Value::as_str)
                    })
                    .or_else(|| text("repo_id"));
                let title = agent.map_or_else(
                    || format!("[{label}] Approval Requested"),
                    |agent| format!("[{label}] Approval Requested — {agent}"),
                );
                let body = match (tool, repo) {
                    (Some(tool), Some(repo)) => format!("{tool} on {repo}"),
                    (Some(tool), None) => tool.to_owned(),
                    _ => "Open the approval inbox to review.".into(),
                };
                Some(Self {
                    title,
                    body,
                    route: with_query("/approvals", id),
                })
            }
            "run.finished"
                if text("state").is_some_and(|state| state.eq_ignore_ascii_case("failed")) =>
            {
                let run_id = text("run_id")?;
                let encoded =
                    url::form_urlencoded::byte_serialize(run_id.as_bytes()).collect::<String>();
                Some(Self {
                    title: format!("[{label}] Run Failed"),
                    body: format!("Run {run_id}"),
                    route: with_query(&format!("/runs/{encoded}"), None),
                })
            }
            _ => None,
        }
    }

    async fn show(self, app: AppHandle) {
        let mut notification = Notification::new();
        notification.appname("Feno Desktop").summary(&self.title);
        #[cfg(target_os = "linux")]
        {
            use notify_rust::{Hint, NotificationResponse};
            let body = gtk::glib::markup_escape_text(&self.body);
            notification
                .body(&body)
                .hint(Hint::DesktopEntry("dev.fenocroft.FenoDesktop".into()))
                .action("default", "Open Feno Desktop")
                .action("open", "Open");
            if let Ok(handle) = notification.show_async().await {
                let action = handle.wait_for_action_async(|response| {
                    if matches!(response, NotificationResponse::Default)
                        || matches!(response, NotificationResponse::Action(action) if action == "open")
                    {
                        on_action(app, self.route);
                    }
                });
                let _ = tokio::time::timeout(Duration::from_secs(300), action).await;
            }
        }
        #[cfg(target_os = "macos")]
        {
            notification.body(&self.body).action("open", "Open");
            let _ = tokio::task::spawn_blocking(move || {
                if let Ok(handle) = notification.show() {
                    handle.wait_for_action(|action| {
                        if matches!(action, "open" | "default") {
                            on_action(app, self.route);
                        }
                    });
                }
            })
            .await;
        }
    }
}

fn on_action(app: AppHandle, route: String) {
    let on_main = app.clone();
    let _ = app.run_on_main_thread(move || navigate(&on_main, route));
}
