mod native;
mod tray;

use feno_desktop::{
    HubError,
    hub::{Frame, Hub, Summary},
    profiles::{
        Keyring, LocalDaemonStatus, NewProfile, Profile, Transport, default_profiles_path,
        local_daemon_status, start_local_daemon,
    },
};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, ipc::Channel};
use tauri_plugin_deep_link::DeepLinkExt;
use tokio_util::sync::CancellationToken;
use url::Url;

const WINDOW: &str = "main";

#[derive(Clone, Default)]
struct Subscriptions(Arc<Mutex<HashMap<String, CancellationToken>>>);

#[derive(Default)]
struct Navigation(Mutex<Option<String>>);

#[tauri::command]
fn hub_list_daemons(hub: State<'_, Hub>) -> Vec<Summary> {
    hub.list()
}

#[tauri::command]
async fn hub_add_daemon(
    spec: NewProfile,
    window: WebviewWindow,
    hub: State<'_, Hub>,
) -> Result<Summary, HubError> {
    let profile = Profile::from(spec);
    hub.validate_new(&profile)?;
    let token = if matches!(profile.transport, Transport::Https { .. }) {
        Some(native::prompt_token(window, profile.label.clone()).await?)
    } else {
        None
    };
    hub.add(profile, token).await
}

#[tauri::command]
async fn hub_reauthenticate_daemon(
    daemon_id: String,
    window: WebviewWindow,
    hub: State<'_, Hub>,
) -> Result<Summary, HubError> {
    let target = hub.begin_reauthentication(&daemon_id)?;
    let token = native::prompt_token(window, target.label().to_owned()).await?;
    hub.reauthenticate(target, token).await
}

#[tauri::command]
async fn hub_remove_daemon(daemon_id: String, hub: State<'_, Hub>) -> Result<(), HubError> {
    hub.remove(&daemon_id).await
}

#[tauri::command]
async fn hub_request(
    daemon_id: String,
    method: String,
    path: String,
    body: Option<Value>,
    hub: State<'_, Hub>,
) -> Result<Value, HubError> {
    hub.request(&daemon_id, &method, &path, body).await
}

#[tauri::command]
fn hub_subscribe(
    daemon_id: String,
    last_seq: Option<u64>,
    channel: Channel<Frame>,
    hub: State<'_, Hub>,
    subscriptions: State<'_, Subscriptions>,
) -> Result<String, HubError> {
    let mut sub = hub.subscribe(&daemon_id, last_seq)?;
    let id = uuid::Uuid::new_v4().to_string();
    let task_id = id.clone();
    let cancel = CancellationToken::new();
    let subscriptions = subscriptions.inner().0.clone();
    subscriptions
        .lock()
        .expect("subscriptions")
        .insert(id.clone(), cancel.clone());
    tauri::async_runtime::spawn(async move {
        loop {
            let frame = tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                frame = sub.recv() => frame,
            };
            let Some(frame) = frame else { break };
            if channel.send(frame).is_err() {
                break;
            }
        }
        subscriptions
            .lock()
            .expect("subscriptions")
            .remove(&task_id);
    });
    Ok(id)
}

#[tauri::command]
fn hub_unsubscribe(subscription_id: String, subscriptions: State<'_, Subscriptions>) {
    if let Some(cancel) = subscriptions
        .0
        .lock()
        .expect("subscriptions")
        .remove(&subscription_id)
    {
        cancel.cancel();
    }
}

#[tauri::command]
async fn hub_set_keep_in_tray(enabled: bool, hub: State<'_, Hub>) -> Result<(), HubError> {
    hub.set_keep_in_tray(enabled).await
}

#[tauri::command]
fn hub_get_keep_in_tray(hub: State<'_, Hub>) -> bool {
    hub.keep_in_tray()
}

#[tauri::command]
fn hub_take_navigation(navigation: State<'_, Navigation>) -> Option<String> {
    navigation.0.lock().expect("navigation").take()
}

#[tauri::command]
fn hub_local_daemon_status() -> LocalDaemonStatus {
    local_daemon_status()
}

#[tauri::command]
async fn hub_start_local_daemon(hub: State<'_, Hub>) -> Result<String, HubError> {
    let msg = start_local_daemon().await?;
    hub.reconnect_local_unix().await;
    Ok(msg)
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn navigate(app: &AppHandle, route: String) {
    show(app);
    if let Some(navigation) = app.try_state::<Navigation>() {
        *navigation.0.lock().expect("navigation") = Some(route.clone());
        let _ = app.emit_to(WINDOW, "feno:navigate", route);
    }
}

fn route_url(url: &Url) -> Option<String> {
    if url.scheme() != "feno"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let route = match (url.host_str(), url.path()) {
        (Some("approvals"), "" | "/") | (None, "/approvals") => "/approvals",
        (Some("console"), "" | "/") | (None, "/console") => "/console",
        _ => return None,
    };
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(url.query_pairs().filter(|(key, value)| {
            matches!(key.as_ref(), "daemon" | "id") && !value.is_empty() && value.len() <= 256
        }))
        .finish();
    Some(if query.is_empty() {
        route.into()
    } else {
        format!("{route}?{query}")
    })
}

fn handle_deep_link(app: &AppHandle, urls: impl IntoIterator<Item = Url>) {
    if let Some(route) = urls.into_iter().find_map(|url| route_url(&url)) {
        navigate(app, route);
    }
}

fn navigation_allowed(url: &Url, config: &tauri::Config) -> bool {
    let bundled = matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost")))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"));
    let dev = !cfg!(feature = "custom-protocol")
        && config
            .build
            .dev_url
            .as_ref()
            .is_some_and(|dev| dev.origin() == url.origin());
    bundled || dev
}

fn main() {
    native::configure_rendering();
    native::configure_desktop_identity();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            show(app);
            handle_deep_link(
                app,
                args.into_iter()
                    .skip(1)
                    .filter_map(|arg| Url::parse(&arg).ok()),
            );
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .manage(Navigation::default())
        .manage(Subscriptions::default())
        .on_menu_event(|app, event| tray::handle_menu(app, event.id.as_ref()))
        .invoke_handler(tauri::generate_handler![
            hub_list_daemons,
            hub_add_daemon,
            hub_reauthenticate_daemon,
            hub_remove_daemon,
            hub_request,
            hub_subscribe,
            hub_unsubscribe,
            hub_set_keep_in_tray,
            hub_get_keep_in_tray,
            hub_take_navigation,
            hub_local_daemon_status,
            hub_start_local_daemon,
        ])
        .setup(|app| {
            let hub = tauri::async_runtime::block_on(async {
                Hub::open(default_profiles_path(), Arc::new(Keyring))
            })?;
            app.manage(hub.clone());
            let config = app.config().clone();
            native::configure_desktop_identity();
            let mut builder = tauri::WebviewWindowBuilder::from_config(app, &config.app.windows[0])?
                .on_navigation(move |url| navigation_allowed(url, &config))
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            if let Some(icon) = app.default_window_icon().cloned() {
                builder = builder.icon(icon)?;
            }
            let window = builder.build()?;
            native::apply_window_identity(&window);
            if let Err(error) = tray::setup(app, hub) {
                eprintln!("Feno Desktop could not initialize the system tray: {error}");
            }

            let app_handle = app.handle().clone();
            #[cfg(target_os = "macos")]
            app.deep_link()
                .on_open_url(move |event| handle_deep_link(&app_handle, event.urls()));
            #[cfg(target_os = "linux")]
            {
                // The plugin reads the initial launch arguments. The
                // single-instance callback handles subsequent invocations.
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    handle_deep_link(&app_handle, urls);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == WINDOW
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
            {
                let hub = window.state::<Hub>();
                if hub.keep_in_tray()
                    && native::tray_available(window.app_handle())
                    && hub.list().iter().any(|profile| profile.enabled)
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("initialize Feno Desktop");
    app.run(|app, event| {
        if let tauri::RunEvent::Exit = event {
            let hub = app.state::<Hub>();
            tauri::async_runtime::block_on(hub.shutdown());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deep_links_only_route_to_known_local_pages() {
        let route = |input| route_url(&Url::parse(input).unwrap());
        assert_eq!(
            route("feno://approvals?daemon=test&id=gate%3F1&token=hidden").as_deref(),
            Some("/approvals?daemon=test&id=gate%3F1"),
        );
        assert_eq!(route("feno:///console").as_deref(), Some("/console"));
        for invalid in [
            "https://approvals",
            "feno://operator@approvals",
            "feno://approvals/redirect",
            "feno://settings",
        ] {
            assert_eq!(route(invalid), None);
        }
    }
}
