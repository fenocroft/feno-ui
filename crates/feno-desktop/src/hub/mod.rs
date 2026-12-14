mod http;
mod https;
mod ssh;
mod stream;
mod unix;

use crate::{
    HubError,
    profiles::{self, Credentials, Profile, Secret, Settings, Transport},
};
use reqwest::{Client, Method, Url};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{Mutex as AsyncMutex, broadcast},
    task::JoinHandle,
};
use tokio_util::sync::CancellationToken;

const REPLAY_CAPACITY: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Connected,
    Reconnecting,
    AuthRequired,
    Offline,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub label: String,
    pub kind: &'static str,
    pub enabled: bool,
    pub status: Status,
    pub pending_approvals: u64,
    pub active_runs: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagnostic: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
pub enum Frame {
    Event {
        daemon_id: String,
        seq: u64,
        event: Arc<Value>,
    },
    Status {
        daemon_id: String,
        status: Status,
    },
}

#[derive(Clone)]
pub enum DesktopEvent {
    SummaryChanged,
    Notification {
        daemon_id: String,
        label: String,
        event: Arc<Value>,
    },
}

#[derive(Clone)]
pub struct Hub(Arc<Inner>);

struct Inner {
    state: Mutex<HubState>,
    mutation: AsyncMutex<()>,
    credentials: Arc<dyn Credentials>,
    path: PathBuf,
    ssh_program: PathBuf,
    desktop: broadcast::Sender<DesktopEvent>,
    cancel: CancellationToken,
}

impl Drop for Inner {
    fn drop(&mut self) {
        self.cancel.cancel();
    }
}

struct HubState {
    settings: Settings,
    entries: HashMap<String, Arc<Entry>>,
}

struct Entry {
    profile: Profile,
    state: Mutex<EntryState>,
    frames: broadcast::Sender<Frame>,
    desktop: broadcast::Sender<DesktopEvent>,
    cancel: CancellationToken,
    task: Mutex<Option<JoinHandle<()>>>,
}

struct EntryState {
    summary: Summary,
    connection: Option<Connection>,
    replay: VecDeque<Frame>,
    seq: Option<u64>,
}

struct Online {
    connection: Connection,
    tunnel: Option<ssh::Tunnel>,
}

#[derive(Clone)]
struct Connection {
    client: Client,
    origin: Url,
    token: Option<Arc<Secret>>,
    kind: &'static str,
    rejected: CancellationToken,
}

pub struct Reauthentication(Arc<Entry>);

impl Reauthentication {
    pub fn label(&self) -> &str {
        &self.0.profile.label
    }
}

pub struct Subscription {
    entry: Arc<Entry>,
    queue: VecDeque<Frame>,
    receiver: broadcast::Receiver<Frame>,
}

impl Subscription {
    pub async fn recv(&mut self) -> Option<Frame> {
        if self.entry.cancel.is_cancelled() {
            return None;
        }
        if let Some(frame) = self.queue.pop_front() {
            return Some(frame);
        }
        tokio::select! {
            biased;
            _ = self.entry.cancel.cancelled() => None,
            frame = self.receiver.recv() => match frame {
                Ok(frame) => Some(frame),
                Err(broadcast::error::RecvError::Closed) => None,
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    let state = self.entry.state.lock().expect("entry state");
                    self.receiver = self.entry.frames.subscribe();
                    self.queue.push_back(self.entry.status_frame(state.summary.status));
                    Some(self.entry.resync_frame(state.seq.unwrap_or(0)))
                }
            }
        }
    }
}

impl Hub {
    pub fn open(path: PathBuf, credentials: Arc<dyn Credentials>) -> Result<Self, HubError> {
        Self::open_with_ssh(path, credentials, "ssh".into())
    }

    /// The executable override is for integration tests/embedding and is
    /// never exposed to IPC or loaded from a connection profile.
    pub fn open_with_ssh(
        path: PathBuf,
        credentials: Arc<dyn Credentials>,
        ssh_program: PathBuf,
    ) -> Result<Self, HubError> {
        let settings = profiles::load(&path)?;
        let (desktop, _) = broadcast::channel(64);
        let hub = Self(Arc::new(Inner {
            state: Mutex::new(HubState {
                settings: settings.clone(),
                entries: HashMap::new(),
            }),
            mutation: AsyncMutex::new(()),
            credentials,
            path,
            ssh_program,
            desktop,
            cancel: CancellationToken::new(),
        }));
        for profile in settings.daemons {
            hub.insert(profile, None, None);
        }
        Ok(hub)
    }

    pub fn list(&self) -> Vec<Summary> {
        let state = self.0.state.lock().expect("hub state");
        state
            .settings
            .daemons
            .iter()
            .filter_map(|profile| state.entries.get(&profile.id))
            .map(|entry| entry.summary())
            .collect()
    }

    pub fn keep_in_tray(&self) -> bool {
        self.0
            .state
            .lock()
            .expect("hub state")
            .settings
            .keep_in_tray
    }

    pub async fn set_keep_in_tray(&self, enabled: bool) -> Result<(), HubError> {
        let _mutation = self.0.mutation.lock().await;
        self.ensure_running()?;
        let mut state = self.0.state.lock().expect("hub state");
        let mut settings = state.settings.clone();
        settings.keep_in_tray = enabled;
        profiles::save(&self.0.path, &settings)?;
        state.settings = settings;
        Ok(())
    }

    pub fn desktop_events(&self) -> broadcast::Receiver<DesktopEvent> {
        self.0.desktop.subscribe()
    }

    pub fn validate_new(&self, profile: &Profile) -> Result<(), HubError> {
        self.ensure_running()?;
        profile.validate()?;
        if let Transport::Ssh {
            destination,
            port,
            remote_socket_path,
        } = &profile.transport
        {
            ssh::Target::parse(destination, *port, remote_socket_path.as_deref())?;
        }
        if self
            .0
            .state
            .lock()
            .expect("hub state")
            .entries
            .contains_key(&profile.id)
        {
            return Err(HubError::new(
                "duplicate_profile",
                "A daemon with this ID already exists",
            ));
        }
        Ok(())
    }

    pub async fn add(&self, profile: Profile, token: Option<Secret>) -> Result<Summary, HubError> {
        self.validate_new(&profile)?;
        let token = match (&profile.transport, token) {
            (Transport::Https { .. }, Some(token)) if valid_token(&token) => Some(Arc::new(token)),
            (Transport::Https { .. }, _) => {
                return Err(HubError::new(
                    "auth_required",
                    "Enter a valid bearer token in the native dialog",
                ));
            }
            (_, Some(_)) => {
                return Err(HubError::new(
                    "invalid_profile",
                    "Only HTTPS profiles take a bearer token",
                ));
            }
            (_, None) => None,
        };
        let (online, info) = tokio::select! {
            _ = self.0.cancel.cancelled() => return Err(shutdown_error()),
            result = Online::probe(&profile, token.clone(), &self.0.ssh_program) => result?,
        };

        let _mutation = self.0.mutation.lock().await;
        self.validate_new(&profile)?;
        let mut settings = self.0.state.lock().expect("hub state").settings.clone();
        settings.daemons.push(profile.clone());
        if let Some(token) = token {
            let id = profile.id.clone();
            credential_op(self.0.credentials.clone(), move |store| {
                store.put(&id, &token)
            })
            .await?;
        }
        if let Err(error) = profiles::save(&self.0.path, &settings) {
            if matches!(profile.transport, Transport::Https { .. }) {
                let id = profile.id.clone();
                credential_op(self.0.credentials.clone(), move |store| store.remove(&id)).await?;
            }
            return Err(error);
        }
        Ok(self
            .insert(profile, Some((online, info)), Some(settings))
            .summary())
    }

    pub async fn remove(&self, id: &str) -> Result<(), HubError> {
        let _mutation = self.0.mutation.lock().await;
        let entry = self.entry(id)?;
        let previous = self.0.state.lock().expect("hub state").settings.clone();
        let mut settings = previous.clone();
        settings.daemons.retain(|profile| profile.id != id);
        profiles::save(&self.0.path, &settings)?;
        if matches!(entry.profile.transport, Transport::Https { .. }) {
            let id = id.to_owned();
            if let Err(error) =
                credential_op(self.0.credentials.clone(), move |store| store.remove(&id)).await
            {
                profiles::save(&self.0.path, &previous)?;
                return Err(error);
            }
        }
        {
            let mut state = self.0.state.lock().expect("hub state");
            state.settings = settings;
            state.entries.remove(id);
        }
        entry.stop().await;
        let _ = self.0.desktop.send(DesktopEvent::SummaryChanged);
        Ok(())
    }

    pub fn begin_reauthentication(&self, id: &str) -> Result<Reauthentication, HubError> {
        self.ensure_running()?;
        let entry = self.entry(id)?;
        if !matches!(entry.profile.transport, Transport::Https { .. }) {
            return Err(HubError::new(
                "invalid_profile",
                "Only HTTPS profiles use access tokens",
            ));
        }
        Ok(Reauthentication(entry))
    }

    pub async fn reauthenticate(
        &self,
        target: Reauthentication,
        token: Secret,
    ) -> Result<Summary, HubError> {
        let entry = target.0;
        if !valid_token(&token) {
            return Err(HubError::new(
                "auth_required",
                "Enter a valid bearer token in the native dialog",
            ));
        }
        let token = Arc::new(token);
        let (online, info) = tokio::select! {
            biased;
            _ = entry.cancel.cancelled() => return Err(HubError::new("offline", "Daemon disconnected")),
            result = Online::probe(&entry.profile, Some(token.clone()), &self.0.ssh_program) => result?,
        };

        let _mutation = self.0.mutation.lock().await;
        self.ensure_running()?;
        let id = entry.profile.id.clone();
        // A prompt may outlive a profile that was removed and recreated with
        // the same ID. Never apply its credential to the replacement profile.
        if !Arc::ptr_eq(&entry, &self.entry(&id)?) {
            return Err(HubError::new(
                "unknown_daemon",
                "The daemon profile changed while entering its token",
            ));
        }
        // Set the same keyring item directly. No delete, profile write, or
        // stream restart is needed unless the replacement was accepted.
        credential_op(self.0.credentials.clone(), move |store| {
            store.put(&id, &token)
        })
        .await?;
        if entry.profile.enabled {
            entry.stop_worker().await;
            {
                let mut state = entry.state.lock().expect("entry state");
                state.connection = Some(online.connection.clone());
                entry.status(&mut state, Status::Reconnecting, None);
            }
            self.start_worker(&entry, Some((online, info)), true);
        }
        Ok(entry.summary())
    }

    pub async fn request(
        &self,
        id: &str,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, HubError> {
        let method = match method {
            "GET" => Method::GET,
            "POST" => Method::POST,
            "PUT" => Method::PUT,
            "PATCH" => Method::PATCH,
            "DELETE" => Method::DELETE,
            _ => {
                return Err(HubError::new(
                    "invalid_request",
                    "Unsupported daemon API method",
                ));
            }
        };
        let entry = self.entry(id)?;
        let connection = {
            let state = entry.state.lock().expect("entry state");
            state.connection.clone().ok_or_else(|| {
                if state.summary.status == Status::AuthRequired {
                    HubError {
                        code: "auth_required",
                        message: "Daemon authentication required".into(),
                        status: Some(401),
                    }
                } else {
                    HubError::new("offline", "Daemon is offline or reconnecting")
                }
            })?
        };
        let result = tokio::select! {
            biased;
            _ = entry.cancel.cancelled() => Err(HubError::new("offline", "Daemon disconnected")),
            result = connection.json(method, path, body) => result,
        };
        if connection.token.is_some()
            && result
                .as_ref()
                .is_err_and(|error| error.status == Some(401))
        {
            connection.rejected.cancel();
        }
        result
    }

    pub fn subscribe(&self, id: &str, last_seq: Option<u64>) -> Result<Subscription, HubError> {
        let entry = self.entry(id)?;
        let (receiver, queue) = {
            let state = entry.state.lock().expect("entry state");
            let receiver = entry.frames.subscribe();
            let mut queue = VecDeque::from([entry.status_frame(state.summary.status)]);
            if let Some(after) = last_seq {
                let oldest = state.replay.front().and_then(frame_seq);
                let tip = state.seq.unwrap_or(0);
                if after > tip
                    || oldest.map_or(after < tip, |oldest| after.saturating_add(1) < oldest)
                {
                    queue.push_back(entry.resync_frame(tip));
                } else {
                    queue.extend(
                        state
                            .replay
                            .iter()
                            .filter(|frame| frame_seq(frame).is_some_and(|seq| seq > after))
                            .cloned(),
                    );
                }
            }
            (receiver, queue)
        };
        Ok(Subscription {
            entry,
            queue,
            receiver,
        })
    }

    pub async fn reconnect_local_unix(&self) {
        let entries: Vec<Arc<Entry>> = {
            let state = self.0.state.lock().expect("hub state");
            state
                .entries
                .values()
                .filter(|entry| {
                    entry.profile.enabled
                        && matches!(entry.profile.transport, Transport::Unix { .. })
                        && entry.summary().status != Status::Connected
                })
                .cloned()
                .collect()
        };
        for entry in entries {
            entry.stop_worker().await;
            self.start_worker(&entry, None, false);
        }
    }

    pub async fn shutdown(&self) {
        self.0.cancel.cancel();
        let _mutation = self.0.mutation.lock().await;
        let entries: Vec<_> = self
            .0
            .state
            .lock()
            .expect("hub state")
            .entries
            .values()
            .cloned()
            .collect();
        for entry in entries {
            entry.stop().await;
        }
    }

    fn ensure_running(&self) -> Result<(), HubError> {
        if self.0.cancel.is_cancelled() {
            Err(shutdown_error())
        } else {
            Ok(())
        }
    }

    fn entry(&self, id: &str) -> Result<Arc<Entry>, HubError> {
        self.0
            .state
            .lock()
            .expect("hub state")
            .entries
            .get(id)
            .cloned()
            .ok_or_else(|| HubError::new("unknown_daemon", "Unknown daemon profile"))
    }

    fn insert(
        &self,
        profile: Profile,
        initial: Option<(Online, Value)>,
        settings: Option<Settings>,
    ) -> Arc<Entry> {
        let (frames, _) = broadcast::channel(REPLAY_CAPACITY);
        let entry = Arc::new(Entry {
            state: Mutex::new(EntryState {
                summary: Summary {
                    id: profile.id.clone(),
                    label: profile.label.clone(),
                    kind: profile.transport.kind(),
                    enabled: profile.enabled,
                    status: if profile.enabled {
                        Status::Reconnecting
                    } else {
                        Status::Offline
                    },
                    pending_approvals: 0,
                    active_runs: 0,
                    info: None,
                    diagnostic: None,
                },
                connection: None,
                replay: VecDeque::new(),
                seq: None,
            }),
            cancel: self.0.cancel.child_token(),
            frames,
            desktop: self.0.desktop.clone(),
            task: Mutex::new(None),
            profile,
        });
        if let Some((online, info)) = &initial {
            entry.update_info(info.clone());
            if entry.profile.enabled {
                // Requests can use the verified connection immediately, but
                // subscribers see Connected only once the SSE stream is open.
                entry.state.lock().expect("entry state").connection =
                    Some(online.connection.clone());
            }
        }
        {
            let mut state = self.0.state.lock().expect("hub state");
            state
                .entries
                .insert(entry.profile.id.clone(), entry.clone());
            if let Some(settings) = settings {
                state.settings = settings;
            }
        }
        if entry.profile.enabled {
            self.start_worker(&entry, initial, false);
        }
        let _ = self.0.desktop.send(DesktopEvent::SummaryChanged);
        entry
    }

    fn start_worker(&self, entry: &Arc<Entry>, initial: Option<(Online, Value)>, reconnect: bool) {
        let worker = entry.clone();
        let credentials = self.0.credentials.clone();
        let ssh = self.0.ssh_program.clone();
        *entry.task.lock().expect("entry task") = Some(tokio::spawn(async move {
            tokio::select! {
                biased;
                _ = worker.cancel.cancelled() => {}
                _ = stream::worker(&worker, credentials, &ssh, initial, reconnect) => {}
            }
            worker.disconnected(Status::Offline, None);
        }));
    }
}

impl Entry {
    fn summary(&self) -> Summary {
        self.state.lock().expect("entry state").summary.clone()
    }

    fn update_info(&self, info: Value) {
        let mut state = self.state.lock().expect("entry state");
        let previous = (state.summary.pending_approvals, state.summary.active_runs);
        set_info(&mut state.summary, info);
        if previous != (state.summary.pending_approvals, state.summary.active_runs) {
            let _ = self.desktop.send(DesktopEvent::SummaryChanged);
        }
    }

    fn connected(&self, connection: &Connection, info: Value) {
        let mut state = self.state.lock().expect("entry state");
        set_info(&mut state.summary, info);
        state.connection = Some(connection.clone());
        self.status(&mut state, Status::Connected, None);
    }

    fn disconnected(&self, status: Status, error: Option<HubError>) {
        let mut state = self.state.lock().expect("entry state");
        state.connection = None;
        self.status(&mut state, status, error.map(|error| error.message));
    }

    fn status(&self, state: &mut EntryState, status: Status, diagnostic: Option<String>) {
        if state.summary.status != status {
            state.summary.status = status;
            let _ = self.frames.send(self.status_frame(status));
        }
        state.summary.diagnostic = diagnostic;
        let _ = self.desktop.send(DesktopEvent::SummaryChanged);
    }

    fn status_frame(&self, status: Status) -> Frame {
        Frame::Status {
            daemon_id: self.profile.id.clone(),
            status,
        }
    }

    fn resync_frame(&self, seq: u64) -> Frame {
        self.event_frame(seq, Arc::new(json!({"type":"resync_required","data":{}})))
    }

    fn event_frame(&self, seq: u64, event: Arc<Value>) -> Frame {
        Frame::Event {
            daemon_id: self.profile.id.clone(),
            seq,
            event,
        }
    }

    fn resync(&self, cursor: Option<u64>) {
        let mut state = self.state.lock().expect("entry state");
        state.replay.clear();
        state.seq = cursor;
        let _ = self.frames.send(self.resync_frame(cursor.unwrap_or(0)));
    }

    fn event(&self, seq: u64, kind: &str, data: Value) -> bool {
        let mut state = self.state.lock().expect("entry state");
        if state.seq.is_some_and(|previous| seq <= previous) {
            return false;
        }
        state.seq = Some(seq);
        let event = Arc::new(json!({ "type": kind, "data": data }));
        let frame = self.event_frame(seq, event.clone());
        if state.replay.len() == REPLAY_CAPACITY {
            state.replay.pop_front();
        }
        state.replay.push_back(frame.clone());
        let _ = self.frames.send(frame);
        if kind == "approval.created" || kind == "run.finished" {
            let _ = self.desktop.send(DesktopEvent::Notification {
                daemon_id: self.profile.id.clone(),
                label: self.profile.label.clone(),
                event,
            });
        }
        true
    }

    async fn stop(&self) {
        self.cancel.cancel();
        let task = self.task.lock().expect("entry task").take();
        if let Some(task) = task {
            let _ = task.await;
        }
    }

    async fn stop_worker(&self) {
        let task = self.task.lock().expect("entry task").take();
        if let Some(task) = task {
            task.abort();
            let _ = task.await;
        }
    }
}

impl Online {
    async fn probe(
        profile: &Profile,
        token: Option<Arc<Secret>>,
        ssh_program: &Path,
    ) -> Result<(Self, Value), HubError> {
        let online = Self::open(profile, token, ssh_program).await?;
        let info = online.connection.info().await?;
        Ok((online, info))
    }

    async fn open(
        profile: &Profile,
        token: Option<Arc<Secret>>,
        ssh_program: &Path,
    ) -> Result<Self, HubError> {
        let mut tunnel = None;
        let (client, origin) = match &profile.transport {
            Transport::Unix { socket_path } => {
                unix::connect(socket_path.clone().unwrap_or_else(profiles::default_socket))?
            }
            Transport::Ssh {
                destination,
                port,
                remote_socket_path,
            } => {
                let target = ssh::Target::parse(destination, *port, remote_socket_path.as_deref())?;
                let (child, socket) = ssh::Tunnel::open(target, ssh_program).await?;
                tunnel = Some(child);
                unix::connect(socket)?
            }
            Transport::Https { base_url, ca_path } => {
                https::connect(base_url, ca_path.as_deref()).await?
            }
        };
        Ok(Self {
            connection: Connection {
                client,
                origin,
                token,
                kind: profile.transport.kind(),
                rejected: CancellationToken::new(),
            },
            tunnel,
        })
    }
}

impl Connection {
    async fn info(&self) -> Result<Value, HubError> {
        let info = self.json(Method::GET, "/v1/daemon/info", None).await?;
        if info.get("instance_id").and_then(Value::as_str).is_none() {
            return Err(HubError::new(
                "invalid_response",
                "This endpoint did not return WP23 daemon information",
            ));
        }
        Ok(info)
    }
}

fn client_builder() -> reqwest::ClientBuilder {
    Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(55))
        .pool_idle_timeout(Duration::from_secs(20))
        .http1_only()
}

fn set_info(summary: &mut Summary, info: Value) {
    summary.pending_approvals = info
        .get("pending_approvals_count")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    summary.active_runs = info
        .get("active_runs_count")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    summary.info = Some(info);
}

fn frame_seq(frame: &Frame) -> Option<u64> {
    match frame {
        Frame::Event { seq, .. } => Some(*seq),
        Frame::Status { .. } => None,
    }
}

fn valid_token(token: &Secret) -> bool {
    !token.is_empty() && token.len() <= 8192 && token.bytes().all(|b| b.is_ascii_graphic())
}

fn shutdown_error() -> HubError {
    HubError::new("offline", "The desktop hub is shutting down")
}

async fn credential_op<T: Send + 'static>(
    credentials: Arc<dyn Credentials>,
    operation: impl FnOnce(&dyn Credentials) -> Result<T, HubError> + Send + 'static,
) -> Result<T, HubError> {
    tokio::task::spawn_blocking(move || operation(credentials.as_ref()))
        .await
        .map_err(|_| HubError::new("keyring", "The OS keyring operation did not complete"))?
}
