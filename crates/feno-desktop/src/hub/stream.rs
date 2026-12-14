use super::{
    Connection, Credentials, Entry, HubError, Online, Status, Transport, credential_op, valid_token,
};
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use reqwest::{Method, header};
use serde_json::Value;
use std::{path::Path, sync::Arc, time::Duration};
use tokio::{
    sync::Notify,
    time::{Instant, sleep, timeout},
};

const EVENT_NAMES: &[&str] = &[
    "run.created",
    "run.updated",
    "run.finished",
    "run.step_started",
    "run.step_delta",
    "run.step_completed",
    "approval.created",
    "approval.decided",
    "routine.updated",
    "routine.batch_staged",
    "plugin.health_changed",
    "memory.quarantined",
    "config.updated",
];

pub(super) async fn worker(
    entry: &Entry,
    credentials: Arc<dyn Credentials>,
    ssh: &Path,
    mut prepared: Option<(Online, Value)>,
    reconnect: bool,
) {
    let mut delay = 1;
    let mut attempted = reconnect;
    loop {
        let started = Instant::now();
        let error = match prepared.take() {
            Some((online, info)) => session(entry, online, info, attempted).await,
            None => match connect(entry, credentials.clone(), ssh).await {
                Ok((online, info)) => session(entry, online, info, attempted).await,
                Err(error) => error,
            },
        };
        attempted = true;
        let status = if error.code == "auth_required" || error.code == "keyring" {
            Status::AuthRequired
        } else {
            Status::Reconnecting
        };
        entry.disconnected(status, Some(error));
        if started.elapsed() >= Duration::from_secs(60) {
            delay = 1;
        }
        let jitter = rand::random_range(0.8_f64..=1.2);
        sleep(Duration::from_secs_f64(
            (f64::from(delay) * jitter).clamp(1.0, 30.0),
        ))
        .await;
        delay = (delay * 2).min(30);
    }
}

async fn connect(
    entry: &Entry,
    credentials: Arc<dyn Credentials>,
    ssh: &Path,
) -> Result<(Online, Value), HubError> {
    let token = if matches!(entry.profile.transport, Transport::Https { .. }) {
        let id = entry.profile.id.clone();
        let token = credential_op(credentials, move |store| store.get(&id)).await?;
        if !valid_token(&token) {
            return Err(HubError::new(
                "auth_required",
                "The token in the OS keyring is invalid",
            ));
        }
        Some(Arc::new(token))
    } else {
        None
    };
    Online::probe(&entry.profile, token, ssh).await
}

async fn session(entry: &Entry, mut online: Online, info: Value, reconnect: bool) -> HubError {
    let run = stream(entry, &online.connection, info, reconnect);
    tokio::select! {
        biased;
        _ = online.connection.rejected.cancelled() => {
            HubError::new("auth_required", "The daemon rejected its access token")
        }
        error = async {
            match online.tunnel.as_mut() {
                Some(tunnel) => tokio::select! {
                    result = run => result,
                    _ = tunnel.exited() => super::ssh::connection_error(),
                },
                None => run.await,
            }
        } => error,
    }
}

async fn stream(entry: &Entry, connection: &Connection, info: Value, reconnect: bool) -> HubError {
    let reset = {
        let state = entry.state.lock().expect("entry state");
        state
            .summary
            .info
            .as_ref()
            .and_then(|old| old.get("instance_id"))
            .is_some_and(|old| Some(old) != info.get("instance_id"))
    };
    if reset {
        entry.resync(None);
    }
    let seq = entry.state.lock().expect("entry state").seq;
    let url = connection
        .origin
        .join("/v1/events/stream")
        .expect("constant stream route");
    let mut request = connection
        .builder(Method::GET, url)
        .header(header::ACCEPT, "text/event-stream");
    if let Some(seq) = seq {
        request = request.header("Last-Event-ID", seq.to_string());
    }
    let response = match timeout(Duration::from_secs(15), request.send()).await {
        Ok(Ok(response)) => response,
        _ => return connection.connection_error(),
    };
    if !response.status().is_success() {
        let status = response.status();
        return HubError {
            code: if status.as_u16() == 401 {
                "auth_required"
            } else {
                "daemon_http"
            },
            status: Some(status.as_u16()),
            message: format!("Daemon event stream returned HTTP {status}"),
        };
    }
    if !response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("text/event-stream"))
    {
        return HubError::new(
            "invalid_response",
            "The daemon did not open a WP23 event stream",
        );
    }
    entry.connected(connection, info);
    if reconnect && seq.is_none() && !reset {
        entry.resync(None);
    }

    // Keep reading events while a separate request reconciles counters. A
    // resync or burst of events needs only one daemon/info refresh.
    let refresh = Notify::new();
    let reconcile = async {
        loop {
            let info = connection.info().await?;
            entry.update_info(info);
            let _ = timeout(Duration::from_secs(30), refresh.notified()).await;
            sleep(Duration::from_millis(150)).await;
        }
    };
    let receive = async {
        let events = response.bytes_stream().eventsource();
        tokio::pin!(events);
        while let Some(Ok(message)) = events.next().await {
            if message.event == "resync_required" {
                entry.resync(message.id.parse().ok());
                refresh.notify_one();
                continue;
            }
            if !EVENT_NAMES.contains(&message.event.as_str()) {
                continue;
            }
            let Ok(seq) = message.id.parse::<u64>() else {
                continue;
            };
            let Ok(mut data) = serde_json::from_str(&message.data) else {
                entry.resync(Some(seq));
                refresh.notify_one();
                continue;
            };
            connection.redact(&mut data);
            if entry.event(seq, &message.event, data)
                && (message.event.starts_with("approval.")
                    || matches!(
                        message.event.as_str(),
                        "run.created" | "run.updated" | "run.finished"
                    ))
            {
                refresh.notify_one();
            }
        }
        Err(connection.connection_error())
    };
    let result: Result<(), HubError> = tokio::select! {
        result = reconcile => result,
        result = receive => result,
    };
    result.expect_err("stream loops only terminate with an error")
}
