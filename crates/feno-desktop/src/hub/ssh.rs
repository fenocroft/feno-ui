use crate::HubError;
use serde_json::Value;
use std::{io, os::unix::fs::FileTypeExt, path::Path, process::Stdio, time::Duration};
use tempfile::TempDir;
use tokio::{
    io::AsyncReadExt,
    process::{Child, Command},
    time::{Instant, sleep, timeout},
};
use url::Url;

const SSH_HELP: &str = "SSH connection failed. Check the host and socket path, load your key with ssh-add, or connect once in a terminal to verify the host key.";

pub(super) struct Target {
    destination: String,
    port: Option<u16>,
    path: Option<String>,
}

impl Target {
    pub(super) fn parse(
        destination: &str,
        port: Option<u16>,
        path: Option<&str>,
    ) -> Result<Self, HubError> {
        let invalid = || {
            HubError::new(
                "invalid_profile",
                "Enter an SSH destination ([user@]host), a valid port, and an absolute remote socket path",
            )
        };
        let mut destination = destination.to_string();
        let mut url_port = None;
        let mut url_path = None;
        if destination.starts_with("ssh://") {
            let url = Url::parse(&destination).map_err(|_| invalid())?;
            if url.password().is_some()
                || url.fragment().is_some()
                || !matches!(url.path(), "" | "/")
            {
                return Err(invalid());
            }
            let host = url.host_str().ok_or_else(invalid)?;
            let host = host.trim_start_matches('[').trim_end_matches(']');
            destination = if url.username().is_empty() {
                host.into()
            } else {
                format!("{}@{host}", url.username())
            };
            url_port = url.port();
            for (key, value) in url.query_pairs() {
                if key != "socket" || url_path.is_some() {
                    return Err(invalid());
                }
                url_path = Some(value.into_owned());
            }
        }
        let valid_name = |name: &str| {
            !name.is_empty()
                && !name.starts_with('-')
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        };
        let (user, host) = destination
            .rsplit_once('@')
            .map_or((None, destination.as_str()), |(u, h)| (Some(u), h));
        let host = host.trim_start_matches('[').trim_end_matches(']');
        if user.is_some_and(|u| !valid_name(u))
            || (!valid_name(host) && host.parse::<std::net::Ipv6Addr>().is_err())
            || port.or(url_port) == Some(0)
        {
            return Err(invalid());
        }
        let path = path.map(str::to_owned).or(url_path);
        if path.as_deref().is_some_and(|p| !valid_socket(p)) {
            return Err(invalid());
        }
        Ok(Self {
            destination: user.map_or_else(|| host.to_string(), |user| format!("{user}@{host}")),
            port: port.or(url_port),
            path,
        })
    }

    fn command(&self, ssh: &Path) -> Command {
        let mut cmd = Command::new(ssh);
        cmd.args([
            "-T",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=8",
            "-o",
            "ControlMaster=no",
            "-o",
            "ControlPath=none",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=3",
        ])
        .kill_on_drop(true)
        .process_group(0)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
        if let Some(port) = self.port {
            cmd.args(["-p", &port.to_string()]);
        }
        cmd
    }

    async fn discover_socket(&self, ssh: &Path) -> Result<String, HubError> {
        if let Some(path) = &self.path {
            return Ok(path.clone());
        }

        // The CLI discovery interface is preferred. Older installations can
        // still use the conventional runtime socket and explicit overrides.
        const DISCOVER: &str = r#"feno paths --socket-json 2>/dev/null || {
  if [ -n "$FENO_SOCKET" ]; then
    printf '%s\n' "$FENO_SOCKET"
  elif [ -n "$FENO_SOCKET_DIR" ]; then
    printf '%s/control.sock\n' "$FENO_SOCKET_DIR"
  else
    uid=$(id -u)
    dir="/tmp/feno-$uid"
    if [ "$(uname -s)" = Darwin ]; then
      candidate="${TMPDIR%/}/feno-$uid"
      [ -n "$TMPDIR" ] || candidate=""
    else
      candidate="${XDG_RUNTIME_DIR%/}/feno"
      [ -n "$XDG_RUNTIME_DIR" ] || candidate=""
    fi
    case "$candidate" in
      /*) [ "$(printf %s "$candidate/e-000000000000/rpc.sock" | wc -c)" -ge 100 ] || dir="$candidate" ;;
    esac
    printf '%s/control.sock\n' "$dir"
  fi
}"#;
        let mut process = SshChild(
            self.command(ssh)
                .args([
                    "-o",
                    "ClearAllForwardings=yes",
                    "--",
                    &self.destination,
                    DISCOVER,
                ])
                .stdout(Stdio::piped())
                .spawn()
                .map_err(spawn_error)?,
        );
        let mut output = String::new();
        timeout(Duration::from_secs(12), async {
            if let Some(pipe) = process.0.stdout.take() {
                pipe.take(4096).read_to_string(&mut output).await?;
            }
            process.0.wait().await
        })
        .await
        .ok()
        .and_then(Result::ok)
        .filter(|status| status.success())
        .ok_or_else(connection_error)?;

        let output = output.trim();
        let parsed = serde_json::from_str::<Value>(output).ok();
        let socket = match &parsed {
            Some(Value::String(path)) => path,
            Some(value) => [
                "socket",
                "socket_path",
                "control_socket",
                "control_unix_socket",
            ]
            .iter()
            .find_map(|key| value.get(key).and_then(Value::as_str))
            .ok_or_else(connection_error)?,
            None => output,
        };
        valid_socket(socket)
            .then(|| socket.to_owned())
            .ok_or_else(connection_error)
    }
}

pub(super) struct Tunnel {
    child: SshChild,
    _directory: TempDir,
}

impl Tunnel {
    pub(super) async fn open(
        target: Target,
        ssh: &Path,
    ) -> Result<(Self, std::path::PathBuf), HubError> {
        let remote = target.discover_socket(ssh).await?;
        let runtime = std::env::var_os("XDG_RUNTIME_DIR")
            .map(std::path::PathBuf::from)
            .filter(|path| {
                path.is_absolute()
                    && path.is_dir()
                    && path.as_os_str().as_encoded_bytes().len() < 65
                    && !path.to_string_lossy().contains(':')
            })
            .unwrap_or_else(|| std::path::PathBuf::from("/tmp"));
        // mkdtemp creates a distinct private (0700) path. There is no stale
        // listener to unlink or name for another instance to race.
        let directory = tempfile::Builder::new()
            .prefix("feno-ssh-")
            .tempdir_in(runtime)
            .map_err(|_| HubError::new("ssh", "Could not create a private SSH socket directory"))?;
        let socket = directory.path().join("control.sock");
        let child = target
            .command(ssh)
            .args([
                "-N",
                "-o",
                "ExitOnForwardFailure=yes",
                "-o",
                "ClearAllForwardings=no",
                "-L",
            ])
            .arg(format!("{}:{remote}", socket.display()))
            .args(["--", &target.destination])
            .stdout(Stdio::null())
            .spawn()
            .map_err(spawn_error)?;
        let mut tunnel = Self {
            child: SshChild(child),
            _directory: directory,
        };
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if tunnel
                .child
                .0
                .try_wait()
                .map_err(|_| connection_error())?
                .is_some()
                || Instant::now() >= deadline
            {
                return Err(connection_error());
            }
            if std::fs::symlink_metadata(&socket).is_ok_and(|meta| meta.file_type().is_socket()) {
                return Ok((tunnel, socket));
            }
            sleep(Duration::from_millis(25)).await;
        }
    }

    pub(super) async fn exited(&mut self) {
        let _ = self.child.0.wait().await;
    }
}

struct SshChild(Child);

impl Drop for SshChild {
    fn drop(&mut self) {
        if let Some(pid) = self.0.id() {
            // Kill any ProxyJump child in the dedicated process group as
            // well. Tokio's kill_on_drop also covers the leader and reaps it.
            unsafe { libc::kill(-(pid as libc::pid_t), libc::SIGKILL) };
        }
    }
}

fn valid_socket(path: &str) -> bool {
    path.starts_with('/') && !path.contains(':') && !path.chars().any(char::is_control)
}

fn spawn_error(error: io::Error) -> HubError {
    if error.kind() == io::ErrorKind::NotFound {
        HubError::new("ssh", "OpenSSH client not found; install openssh-client")
    } else {
        connection_error()
    }
}

pub(super) fn connection_error() -> HubError {
    HubError::new("ssh", SSH_HELP)
}
