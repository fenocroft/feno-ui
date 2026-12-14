//! Standalone Axum WP23 control-plane fixtures. The desktop workspace does
//! not need a sibling checkout or a daemon binary to test the wire.

use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{
        Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{get, post},
};
use feno_desktop::{
    HubError,
    hub::{Frame, Hub, Status, Subscription, Summary},
    profiles::{Credentials, Profile, Secret, Transport},
};
use futures_util::stream;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    convert::Infallible,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    net::UnixListener,
    sync::{broadcast, watch},
    task::JoinHandle,
    time::{Instant, sleep, timeout},
};

const TOKEN: &str = "feno_pat_01J_SECRETXYZ";

type Row = (u64, &'static str, Value);

#[derive(Clone)]
struct Daemon {
    name: &'static str,
    hash: Arc<Mutex<Option<String>>>,
    state: Arc<Mutex<DaemonState>>,
    events: broadcast::Sender<Row>,
    stream_version: watch::Sender<u64>,
}

#[derive(Default)]
struct DaemonState {
    pending: bool,
    history: Vec<Row>,
    cursors: Vec<Option<u64>>,
}

impl Daemon {
    fn new(name: &'static str, token: Option<&str>) -> Self {
        let daemon = Self {
            name,
            hash: Arc::default(),
            state: Arc::default(),
            events: broadcast::channel(16).0,
            stream_version: watch::channel(0).0,
        };
        if let Some(token) = token {
            daemon.set_token(token);
        }
        daemon
    }

    fn set_token(&self, token: &str) {
        let salt = SaltString::encode_b64(b"wp25-fixture-salt").unwrap();
        let hash = Argon2::default()
            .hash_password(token.as_bytes(), &salt)
            .unwrap()
            .to_string();
        *self.hash.lock().unwrap() = Some(hash);
    }

    fn router(&self) -> Router {
        Router::new()
            .route("/v1/daemon/info", get(info))
            .route("/v1/events/stream", get(events))
            .route("/v1/approvals/gate-1/decide", post(decide))
            .route("/v1/auth/tokens", post(|| async { Json(json!({"token":TOKEN})) }))
            .route("/v1/echo", get(|headers: axum::http::HeaderMap| async move {
                Json(json!({"echo": headers.get(header::AUTHORIZATION).and_then(|header| header.to_str().ok())}))
            }))
            .layer(middleware::from_fn_with_state(self.clone(), authorize))
            .with_state(self.clone())
    }

    fn gate(&self, pending: bool) {
        let mut state = self.state.lock().unwrap();
        state.pending = pending;
        let seq = state.history.len() as u64 + 1;
        let kind = if pending {
            "approval.created"
        } else {
            "approval.decided"
        };
        let decision = if pending { "PENDING" } else { "APPROVED" };
        let row = (
            seq,
            kind,
            json!({
                "run_id": "run-1", "agent_id": "agent-1",
                "approval": {"id":"gate-1", "run_id":"run-1", "decision":decision,"tool_name":"tools.fixture"}
            }),
        );
        state.history.push(row.clone());
        let _ = self.events.send(row);
    }

    fn disconnect_streams(&self) {
        self.stream_version.send_modify(|version| *version += 1);
    }
}

async fn authorize(
    State(daemon): State<Daemon>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let hash = daemon.hash.lock().unwrap().clone();
    if let Some(phc) = hash {
        let token = request
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|header| header.to_str().ok())
            .and_then(|header| header.strip_prefix("Bearer "))
            .ok_or(StatusCode::UNAUTHORIZED)?
            .to_owned();
        let valid = tokio::task::spawn_blocking(move || {
            Argon2::default()
                .verify_password(token.as_bytes(), &PasswordHash::new(&phc).unwrap())
                .is_ok()
        })
        .await
        .unwrap();
        if !valid {
            return Err(StatusCode::UNAUTHORIZED);
        }
    }
    Ok(next.run(request).await)
}

async fn info(State(daemon): State<Daemon>) -> Json<Value> {
    let pending = u64::from(daemon.state.lock().unwrap().pending);
    Json(json!({
        "instance_id": daemon.name, "hostname": daemon.name, "version": "fixture",
        "os": "linux", "arch": "fixture", "uptime_ms": 1,
        "caller_role": if daemon.hash.lock().unwrap().is_some() { "approver" } else { "admin" },
        "active_runs_count": pending, "pending_approvals_count": pending,
        "token_budgets_per_agent": {},
    }))
}

async fn events(
    State(daemon): State<Daemon>,
    headers: axum::http::HeaderMap,
) -> Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>> {
    let after = headers
        .get("last-event-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    let (receiver, replay) = {
        let mut state = daemon.state.lock().unwrap();
        state.cursors.push(after);
        let replay = after
            .map(|seq| {
                state
                    .history
                    .iter()
                    .filter(|row| row.0 > seq)
                    .cloned()
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        (daemon.events.subscribe(), replay.into_iter())
    };
    let next = stream::unfold(
        (receiver, replay, daemon.stream_version.subscribe()),
        |(mut receiver, mut replay, mut reset)| async move {
            let row = if let Some(row) = replay.next() {
                row
            } else {
                tokio::select! {
                    _ = reset.changed() => return None,
                    event = receiver.recv() => event.ok()?,
                }
            };
            let event = Event::default()
                .id(row.0.to_string())
                .event(row.1)
                .json_data(row.2)
                .unwrap();
            Some((Ok(event), (receiver, replay, reset)))
        },
    );
    Sse::new(next).keep_alive(KeepAlive::new().interval(Duration::from_millis(150)))
}

async fn decide(
    State(daemon): State<Daemon>,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    if payload.get("approved") != Some(&Value::Bool(true)) {
        return Err(StatusCode::BAD_REQUEST);
    }
    daemon.gate(false);
    Ok(Json(json!({"decision":"APPROVED"})))
}

#[derive(Default)]
struct TestKeyring(Mutex<HashMap<String, Secret>>);

impl Credentials for TestKeyring {
    fn get(&self, id: &str) -> Result<Secret, HubError> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| HubError::new("auth_required", "Missing credential"))
    }

    fn put(&self, id: &str, token: &Secret) -> Result<(), HubError> {
        self.0.lock().unwrap().insert(id.into(), token.clone());
        Ok(())
    }

    fn remove(&self, id: &str) -> Result<(), HubError> {
        self.0.lock().unwrap().remove(id);
        Ok(())
    }
}

struct Server(JoinHandle<()>);

impl Drop for Server {
    fn drop(&mut self) {
        self.0.abort();
    }
}

fn serve_unix(daemon: &Daemon, socket: &Path) -> Server {
    let listener = UnixListener::bind(socket).unwrap();
    let router = daemon.router();
    Server(tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap()
    }))
}

fn serve_tls(daemon: &Daemon, ca: &Path) -> (Server, String) {
    // Match the app's reqwest/rustls provider without installing a process-global provider.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let rcgen::CertifiedKey { cert, signing_key } =
        rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
    fs::write(ca, cert.pem()).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port();
    let private_key = rustls::pki_types::PrivatePkcs8KeyDer::from(signing_key.serialize_der());
    let tls = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert.der().clone()], private_key.into())
        .unwrap();
    let tls = axum_server::tls_rustls::RustlsConfig::from_config(Arc::new(tls));
    let router = daemon.router();
    let server = tokio::spawn(async move {
        axum_server::from_tcp_rustls(listener, tls)
            .unwrap()
            .serve(router.into_make_service())
            .await
            .unwrap();
    });
    (Server(server), format!("https://localhost:{port}"))
}

fn profile(id: &str, transport: Transport) -> Profile {
    Profile {
        id: id.into(),
        label: id.into(),
        enabled: true,
        transport,
    }
}

async fn summary_when(hub: &Hub, id: &str, condition: impl Fn(&Summary) -> bool) -> Summary {
    timeout(Duration::from_secs(15), async {
        loop {
            if let Some(summary) = hub
                .list()
                .into_iter()
                .find(|summary| summary.id == id && condition(summary))
            {
                return summary;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out waiting for {id}: {:?}", hub.list()))
}

async fn read_event(
    subscription: &mut Subscription,
    daemon: &str,
    kind: &str,
) -> (u64, Arc<Value>) {
    timeout(Duration::from_secs(15), async {
        loop {
            if let Frame::Event {
                daemon_id,
                seq,
                event,
            } = subscription.recv().await.unwrap()
                && event["type"] == kind
            {
                assert_eq!(daemon_id, daemon);
                return (seq, event);
            }
        }
    })
    .await
    .expect("timed out reading SSE")
}

async fn open_stream(daemon: &Daemon) {
    timeout(Duration::from_secs(15), async {
        while daemon.state.lock().unwrap().cursors.is_empty() {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("SSE endpoint was never opened");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn hub_multi_daemon_unix_and_https_test() {
    let tmp = tempfile::tempdir().unwrap();
    let socket = tmp.path().join("control.sock");
    let ca = tmp.path().join("daemon-ca.pem");
    let unix = Daemon::new("workstation", None);
    let remote = Daemon::new("homelab", Some(TOKEN));
    let _unix_server = serve_unix(&unix, &socket);
    let (_tls_server, origin) = serve_tls(&remote, &ca);
    let hub = Hub::open(
        tmp.path().join("profiles.toml"),
        Arc::new(TestKeyring::default()),
    )
    .unwrap();
    let local = profile(
        "unix",
        Transport::Unix {
            socket_path: Some(socket),
        },
    );
    let remote_profile = profile(
        "https",
        Transport::Https {
            base_url: origin,
            ca_path: Some(ca),
        },
    );
    let (local_result, remote_result) = tokio::join!(
        hub.add(local, None),
        hub.add(remote_profile, Some(Secret::new(TOKEN.into()))),
    );
    assert_eq!(local_result.unwrap().info.unwrap()["caller_role"], "admin");
    assert_eq!(
        remote_result.unwrap().info.unwrap()["caller_role"],
        "approver"
    );

    let mut local_stream = hub.subscribe("unix", None).unwrap();
    let mut remote_stream = hub.subscribe("https", None).unwrap();
    tokio::join!(open_stream(&unix), open_stream(&remote));
    unix.gate(true);
    remote.gate(true);
    let (local, remote_event) = tokio::join!(
        read_event(&mut local_stream, "unix", "approval.created"),
        read_event(&mut remote_stream, "https", "approval.created"),
    );
    assert_eq!((local.0, remote_event.0), (1, 1));
    assert_eq!(
        serde_json::to_value(Frame::Event {
            daemon_id: "unix".into(),
            seq: local.0,
            event: local.1.clone()
        })
        .unwrap(),
        json!({"daemonId":"unix", "seq":1, "event":local.1}),
    );
    tokio::join!(
        summary_when(&hub, "unix", |summary| summary.pending_approvals == 1
            && summary.active_runs == 1),
        summary_when(&hub, "https", |summary| summary.pending_approvals == 1
            && summary.active_runs == 1),
    );
    for id in ["unix", "https"] {
        let result = hub
            .request(
                id,
                "POST",
                "/v1/approvals/gate-1/decide",
                Some(json!({"approved":true})),
            )
            .await
            .unwrap();
        assert_eq!(result["decision"], "APPROVED");
    }
    let mut replay = hub.subscribe("unix", Some(1)).unwrap();
    assert_eq!(
        read_event(&mut replay, "unix", "approval.decided").await.0,
        2
    );
    assert_eq!(
        read_event(&mut remote_stream, "https", "approval.decided")
            .await
            .0,
        2
    );
    tokio::join!(
        summary_when(&hub, "unix", |summary| summary.pending_approvals == 0),
        summary_when(&hub, "https", |summary| summary.pending_approvals == 0),
    );

    remote.disconnect_streams();
    summary_when(&hub, "https", |summary| {
        summary.status == Status::Reconnecting
    })
    .await;
    remote.gate(true);
    assert_eq!(
        read_event(&mut remote_stream, "https", "approval.created")
            .await
            .0,
        3
    );
    assert!(remote.state.lock().unwrap().cursors.contains(&Some(2)));
    hub.shutdown().await;
}

#[tokio::test]
async fn profiles_exclude_secrets_from_ipc_test() {
    let tmp = tempfile::tempdir().unwrap();
    let ca = tmp.path().join("daemon-ca.pem");
    let daemon = Daemon::new("secure-daemon", Some(TOKEN));
    let (_server, base_url) = serve_tls(&daemon, &ca);
    let store = Arc::new(TestKeyring::default());
    let path = tmp.path().join("profiles.toml");
    let hub = Hub::open(path.clone(), store.clone()).unwrap();
    let untrusted = profile(
        "untrusted",
        Transport::Https {
            base_url: base_url.clone(),
            ca_path: None,
        },
    );
    assert_eq!(
        hub.add(untrusted, Some(Secret::new(TOKEN.into())))
            .await
            .unwrap_err()
            .code,
        "connection",
    );
    assert!(store.get("untrusted").is_err());
    let spec = profile(
        "https",
        Transport::Https {
            base_url,
            ca_path: Some(ca),
        },
    );
    assert_eq!(
        hub.add(spec.clone(), Some(Secret::new("incorrect".into())))
            .await
            .unwrap_err()
            .status,
        Some(401),
    );
    assert!(store.get("https").is_err());
    hub.add(spec, Some(Secret::new(TOKEN.into())))
        .await
        .unwrap();
    assert_eq!(store.get("https").unwrap().as_str(), TOKEN);
    assert!(
        !serde_json::to_string(&hub.list())
            .unwrap()
            .contains("SECRETXYZ")
    );
    assert!(!fs::read_to_string(&path).unwrap().contains("SECRETXYZ"));
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(
        hub.request("https", "GET", "/v1/echo", None).await.unwrap()["echo"],
        "Bearer [redacted]"
    );
    for target in [
        "/v1/auth/tokens",
        "/v1/auth/%74okens",
        "/v1/auth/../auth/tokens",
        "/v1/../v1/auth/tokens",
        "/v1/%61uth/tokens",
        "/v1/auth/session",
        "/v1/auth%2ftokens",
        "//another-origin/v1/auth/tokens",
    ] {
        assert_eq!(
            hub.request("https", "POST", target, None)
                .await
                .unwrap_err()
                .code,
            "invalid_request"
        );
    }
    hub.set_keep_in_tray(false).await.unwrap();
    hub.shutdown().await;
    let hub = Hub::open(path.clone(), store.clone()).unwrap();
    assert!(!hub.keep_in_tray());
    summary_when(&hub, "https", |summary| summary.status == Status::Connected).await;
    hub.remove("https").await.unwrap();
    assert!(store.get("https").is_err());
    assert!(!fs::read_to_string(path).unwrap().contains("secure-daemon"));
    hub.shutdown().await;
}

#[tokio::test]
async fn reauthenticate_after_401_keeps_profile_and_resumes_existing_subscription() {
    const REPLACEMENT: &str = "feno_pat_01J_ROTATED";
    let tmp = tempfile::tempdir().unwrap();
    let ca = tmp.path().join("daemon-ca.pem");
    let daemon = Daemon::new("rotate-token-daemon", Some(TOKEN));
    let (_server, base_url) = serve_tls(&daemon, &ca);
    let store = Arc::new(TestKeyring::default());
    let path = tmp.path().join("profiles.toml");
    let hub = Hub::open(path.clone(), store.clone()).unwrap();
    let spec = profile(
        "remote",
        Transport::Https {
            base_url,
            ca_path: Some(ca),
        },
    );
    hub.add(spec, Some(Secret::new(TOKEN.into())))
        .await
        .unwrap();
    let original_config = fs::read_to_string(&path).unwrap();
    let mut sub = hub.subscribe("remote", None).unwrap();
    summary_when(&hub, "remote", |summary| {
        summary.status == Status::Connected
    })
    .await;
    daemon.gate(true);
    assert_eq!(
        read_event(&mut sub, "remote", "approval.created").await.0,
        1
    );

    let target = hub.begin_reauthentication("remote").unwrap();
    let error = hub
        .reauthenticate(target, Secret::new("incorrect".into()))
        .await
        .unwrap_err();
    assert_eq!(error.status, Some(401));
    assert_eq!(store.get("remote").unwrap().as_str(), TOKEN);
    assert!(
        hub.request("remote", "GET", "/v1/daemon/info", None)
            .await
            .is_ok()
    );

    daemon.set_token(REPLACEMENT);
    let error = hub
        .request("remote", "GET", "/v1/daemon/info", None)
        .await
        .unwrap_err();
    assert_eq!(error.status, Some(401));
    summary_when(&hub, "remote", |summary| {
        summary.status == Status::AuthRequired
    })
    .await;
    daemon.gate(false);

    let target = hub.begin_reauthentication("remote").unwrap();
    assert_eq!(target.label(), "remote");
    let updated = hub
        .reauthenticate(target, Secret::new(REPLACEMENT.into()))
        .await
        .unwrap();
    assert_eq!(updated.id, "remote");
    assert_eq!(store.get("remote").unwrap().as_str(), REPLACEMENT);
    assert_eq!(fs::read_to_string(&path).unwrap(), original_config);
    assert_eq!(
        read_event(&mut sub, "remote", "approval.decided").await.0,
        2
    );
    assert!(daemon.state.lock().unwrap().cursors.contains(&Some(1)));
    let echo = hub
        .request("remote", "GET", "/v1/echo", None)
        .await
        .unwrap();
    assert_eq!(echo["echo"], "Bearer [redacted]");
    assert!(
        !serde_json::to_string(&hub.list())
            .unwrap()
            .contains(REPLACEMENT)
    );
    hub.shutdown().await;
}

#[tokio::test]
async fn reauthenticate_recovers_an_existing_profile_with_no_keyring_entry() {
    let tmp = tempfile::tempdir().unwrap();
    let ca = tmp.path().join("daemon-ca.pem");
    let daemon = Daemon::new("missing-token-daemon", Some(TOKEN));
    let (_server, base_url) = serve_tls(&daemon, &ca);
    let store = Arc::new(TestKeyring::default());
    let path = tmp.path().join("profiles.toml");
    let hub = Hub::open(path.clone(), store.clone()).unwrap();
    hub.add(
        profile(
            "remote",
            Transport::Https {
                base_url,
                ca_path: Some(ca),
            },
        ),
        Some(Secret::new(TOKEN.into())),
    )
    .await
    .unwrap();
    hub.shutdown().await;
    store.remove("remote").unwrap();

    let hub = Hub::open(path, store.clone()).unwrap();
    let summary = summary_when(&hub, "remote", |summary| {
        summary.status == Status::AuthRequired
    })
    .await;
    assert_eq!(summary.diagnostic.as_deref(), Some("Missing credential"));
    let target = hub.begin_reauthentication("remote").unwrap();
    let updated = hub
        .reauthenticate(target, Secret::new(TOKEN.into()))
        .await
        .unwrap();
    assert_eq!(updated.id, "remote");
    summary_when(&hub, "remote", |summary| {
        summary.status == Status::Connected
    })
    .await;
    assert_eq!(store.get("remote").unwrap().as_str(), TOKEN);
    hub.shutdown().await;
}

#[tokio::test]
async fn ssh_tunnel_forward_and_drop_cleanup_test() {
    let tmp = tempfile::tempdir().unwrap();
    let remote_socket = tmp.path().join("control.sock");
    let daemon = Daemon::new("remote-tunnel", None);
    let _server = serve_unix(&daemon, &remote_socket);
    let ssh = create_mock_ssh(tmp.path(), &remote_socket);
    let hub = Hub::open_with_ssh(
        tmp.path().join("profiles.toml"),
        Arc::new(TestKeyring::default()),
        ssh,
    )
    .unwrap();
    let transport = Transport::Ssh {
        destination: "ssh://tester@localhost:2022".into(),
        port: None,
        remote_socket_path: None,
    };
    hub.add(profile("ssh", transport), None).await.unwrap();
    let info = hub
        .request("ssh", "GET", "/v1/daemon/info", None)
        .await
        .unwrap();
    assert_eq!(info["instance_id"], "remote-tunnel");
    open_stream(&daemon).await;
    let mut sub = hub.subscribe("ssh", None).unwrap();
    daemon.gate(true);
    assert_eq!(read_event(&mut sub, "ssh", "approval.created").await.0, 1);
    let state = fs::read_to_string(tmp.path().join("mock-ssh.state")).unwrap();
    let (pid, socket) = state.split_once('\n').unwrap();
    let pid = pid.parse::<libc::pid_t>().unwrap();
    assert!(Path::new(socket).exists());
    assert_eq!(unsafe { libc::kill(pid, 0) }, 0);
    let started = Instant::now();
    hub.remove("ssh").await.unwrap();
    assert!(!Path::new(socket).exists());
    while started.elapsed() < Duration::from_millis(500) && unsafe { libc::kill(pid, 0) } == 0 {
        sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(unsafe { libc::kill(pid, 0) }, -1, "SSH child still present");
    hub.shutdown().await;
}

fn create_mock_ssh(dir: &Path, socket: &Path) -> PathBuf {
    let executable = dir.join("mock-ssh");
    let state = dir.join("mock-ssh.state");
    let script = r#"#!/usr/bin/env python3
import asyncio
import json
import os
import pathlib
import sys

socket, state = {paths}
if "-L" not in sys.argv:
    assert "feno paths --socket-json" in sys.argv[-1]
    assert sys.argv[sys.argv.index("-p") + 1] == "2022"
    assert "BatchMode=yes" in sys.argv
    print(json.dumps({"socket": socket}))
    sys.exit(0)

async def copy(reader, writer):
    try:
        while data := await reader.read(8192):
            writer.write(data)
            await writer.drain()
    finally:
        writer.close()

async def forward(reader, writer):
    remote_reader, remote_writer = await asyncio.open_unix_connection(socket)
    await asyncio.gather(copy(reader, remote_writer), copy(remote_reader, writer))

async def serve():
    assert "ExitOnForwardFailure=yes" in sys.argv
    assert "ControlMaster=no" in sys.argv
    local, remote = sys.argv[sys.argv.index("-L") + 1].split(":", 1)
    assert remote == socket
    pathlib.Path(state).write_text(f"{os.getpid()}\n{local}")
    server = await asyncio.start_unix_server(forward, path=local)
    await server.serve_forever()

asyncio.run(serve())
"#;
    let script = script.replace("{paths}", &json!([socket, state]).to_string());
    fs::write(&executable, script).unwrap();
    fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
    executable
}

#[test]
fn tauri_commands_have_manifest_and_capability_permissions() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let main_rs = fs::read_to_string(manifest_dir.join("src/main.rs")).unwrap();
    let build_rs = fs::read_to_string(manifest_dir.join("build.rs")).unwrap();
    let capability_raw =
        fs::read_to_string(manifest_dir.join("capabilities/default.json")).unwrap();
    let capability: Value = serde_json::from_str(&capability_raw).unwrap();
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();

    let handler_start = main_rs
        .find("tauri::generate_handler![")
        .expect("generate_handler! in main.rs");
    let handler_rest = &main_rs[handler_start + "tauri::generate_handler![".len()..];
    let handler_end = handler_rest.find("])").expect("closing ])");
    let commands: Vec<&str> = handler_rest[..handler_end]
        .split(',')
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .collect();
    assert!(!commands.is_empty());

    for cmd in commands {
        assert!(
            build_rs.contains(&format!("\"{cmd}\"")),
            "command `{cmd}` missing from build.rs AppManifest::commands"
        );
        let perm = format!("allow-{}", cmd.replace('_', "-"));
        assert!(
            permissions.contains(&perm.as_str()),
            "permission `{perm}` for command `{cmd}` missing from capabilities/default.json"
        );
    }
}
