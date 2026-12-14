use crate::HubError;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    env, fs,
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};
use url::Url;
use zeroize::Zeroizing;

pub const KEYRING_SERVICE: &str = "dev.fenocroft.feno-desktop";
pub type Secret = Zeroizing<String>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Transport {
    Unix {
        #[serde(default, alias = "socketPath", skip_serializing_if = "Option::is_none")]
        socket_path: Option<PathBuf>,
    },
    Ssh {
        destination: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        port: Option<u16>,
        #[serde(
            default,
            alias = "remoteSocketPath",
            skip_serializing_if = "Option::is_none"
        )]
        remote_socket_path: Option<String>,
    },
    Https {
        #[serde(alias = "baseUrl")]
        base_url: String,
        #[serde(default, alias = "caPath", skip_serializing_if = "Option::is_none")]
        ca_path: Option<PathBuf>,
    },
}

impl Transport {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Unix { .. } => "local_unix",
            Self::Ssh { .. } => "remote_ssh",
            Self::Https { .. } => "remote_https",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub label: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
    pub transport: Transport,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewProfile {
    pub id: Option<String>,
    pub label: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
    pub transport: Transport,
}

impl From<NewProfile> for Profile {
    fn from(input: NewProfile) -> Self {
        Self {
            id: input.id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            label: input.label,
            enabled: input.enabled,
            transport: input.transport,
        }
    }
}

impl Profile {
    pub fn validate(&self) -> Result<(), HubError> {
        if self.id.is_empty()
            || self.id.len() > 64
            || !self.id.as_bytes()[0].is_ascii_alphanumeric()
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || self.id == "all"
            || self.id == "origin"
            || self.label.trim().is_empty()
            || self.label.len() > 256
            || self.label.chars().any(char::is_control)
        {
            return Err(HubError::new(
                "invalid_profile",
                "Invalid daemon profile ID or label",
            ));
        }
        match &self.transport {
            Transport::Unix {
                socket_path: Some(path),
            } if !path.is_absolute() => Err(HubError::new(
                "invalid_profile",
                "A local socket path must be absolute",
            )),
            Transport::Https { base_url, ca_path } => {
                https_origin(base_url)?;
                if ca_path.as_ref().is_some_and(|p| !p.is_absolute()) {
                    return Err(HubError::new(
                        "invalid_profile",
                        "A custom CA path must be absolute",
                    ));
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }
}

pub(crate) fn https_origin(input: &str) -> Result<Url, HubError> {
    Url::parse(input)
        .ok()
        .filter(|url| {
            url.scheme() == "https"
                && url.has_host()
                && url.username().is_empty()
                && url.password().is_none()
                && url.path() == "/"
                && url.query().is_none()
                && url.fragment().is_none()
        })
        .ok_or_else(|| {
            HubError::new(
                "invalid_profile",
                "Enter an HTTPS origin without credentials, path, query, or fragment",
            )
        })
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Settings {
    #[serde(default = "enabled")]
    pub keep_in_tray: bool,
    #[serde(default)]
    pub daemons: Vec<Profile>,
}

const fn enabled() -> bool {
    true
}

pub fn default_profiles_path() -> PathBuf {
    let home = path_env("HOME").unwrap_or_else(|| PathBuf::from("."));
    let traditional = home.join(".config/feno");
    let directory = path_env("FENO_CONFIG_DIR").unwrap_or_else(|| {
        if cfg!(target_os = "macos") && !traditional.is_dir() {
            home.join("Library/Application Support/feno")
        } else if cfg!(target_os = "linux") {
            path_env("XDG_CONFIG_HOME").map_or(traditional, |p| p.join("feno"))
        } else {
            traditional
        }
    });
    directory.join("desktop-profiles.toml")
}

fn path_env(key: &str) -> Option<PathBuf> {
    env::var_os(key)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

// Match the feno-protocol PlatformPaths control socket convention without
// a build-time dependency on an feno-agent checkout.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDaemonStatus {
    pub feno_installed: bool,
    pub fenod_installed: bool,
    pub socket_path: String,
    pub socket_present: bool,
    pub can_manage_service: bool,
}

fn find_executable(name: &str) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join(name));
    }
    if let Some(home) = env::var_os("HOME") {
        candidates.push(PathBuf::from(&home).join(".local/bin").join(name));
        candidates.push(PathBuf::from(&home).join(".cargo/bin").join(name));
    }
    if let Some(path_var) = env::var_os("PATH") {
        for dir in env::split_paths(&path_var) {
            candidates.push(dir.join(name));
        }
    }
    candidates.push(PathBuf::from("/usr/local/bin").join(name));
    candidates.push(PathBuf::from("/usr/bin").join(name));
    candidates.into_iter().find(|p| is_executable(p))
}

fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        fs::metadata(path)
            .map(|m| m.is_file() && (m.permissions().mode() & 0o111 != 0))
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

pub fn local_daemon_status() -> LocalDaemonStatus {
    let socket = default_socket();
    let service_tool = if cfg!(target_os = "macos") {
        "launchctl"
    } else {
        "systemctl"
    };
    LocalDaemonStatus {
        feno_installed: find_executable("feno").is_some(),
        fenod_installed: find_executable("fenod").is_some(),
        socket_path: socket.display().to_string(),
        socket_present: socket.exists(),
        can_manage_service: find_executable(service_tool).is_some(),
    }
}

pub async fn start_local_daemon() -> Result<String, HubError> {
    let feno = find_executable("feno").ok_or_else(|| {
        HubError::new(
            "not_found",
            "Could not find the `feno` binary on this machine. Install FenoCroft first or connect to a remote daemon.",
        )
    })?;
    let output = tokio::process::Command::new(&feno)
        .args(["service", "install", "--enable"])
        .output()
        .await
        .map_err(|err| HubError::new("spawn_failed", format!("Could not run feno: {err}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(HubError::new(
            "service_failed",
            if detail.is_empty() {
                "Failed starting fenod service.".to_string()
            } else {
                detail
            },
        ));
    }
    let socket = default_socket();
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    while !socket.exists() && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    }
    let msg = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(if msg.is_empty() {
        "Local FenoCroft daemon started.".to_string()
    } else {
        msg
    })
}

pub fn default_socket() -> PathBuf {
    if let Some(path) = path_env("FENO_SOCKET") {
        return path;
    }
    if let Some(dir) = path_env("FENO_SOCKET_DIR") {
        return dir.join("control.sock");
    }
    let uid = unsafe { libc::geteuid() };
    let runtime = if cfg!(target_os = "macos") {
        path_env("TMPDIR").map(|dir| dir.join(format!("feno-{uid}")))
    } else {
        path_env("XDG_RUNTIME_DIR").map(|dir| dir.join("feno"))
    };
    runtime
        .filter(|dir| {
            dir.is_absolute()
                && dir
                    .join("e-000000000000/rpc.sock")
                    .as_os_str()
                    .as_encoded_bytes()
                    .len()
                    < 100
        })
        .unwrap_or_else(|| PathBuf::from(format!("/tmp/feno-{uid}")))
        .join("control.sock")
}

pub(crate) fn load(path: &Path) -> Result<Settings, HubError> {
    let open = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path);
    let settings = match open {
        Ok(mut file) => {
            if !file.metadata().map_err(storage_error)?.is_file() {
                return Err(HubError::new(
                    "profile_storage",
                    "Desktop profiles must be a regular file",
                ));
            }
            file.set_permissions(fs::Permissions::from_mode(0o600))
                .map_err(storage_error)?;
            let source = io::read_to_string(&mut file).map_err(storage_error)?;
            toml::from_str::<Settings>(&source)
                .map_err(|_| HubError::new("profile_storage", "Invalid desktop-profiles.toml"))?
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            let settings = Settings {
                keep_in_tray: true,
                daemons: vec![Profile {
                    id: "local-workstation".into(),
                    label: "Local Workstation".into(),
                    enabled: true,
                    transport: Transport::Unix { socket_path: None },
                }],
            };
            save(path, &settings)?;
            settings
        }
        Err(err) => return Err(storage_error(err)),
    };
    let mut ids = HashSet::new();
    for profile in &settings.daemons {
        profile.validate()?;
        if !ids.insert(&profile.id) {
            return Err(HubError::new(
                "profile_storage",
                "Duplicate daemon profile ID",
            ));
        }
    }
    Ok(settings)
}

pub(crate) fn save(path: &Path, settings: &Settings) -> Result<(), HubError> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::DirBuilder::new()
        .mode(0o700)
        .recursive(true)
        .create(parent)
        .map_err(storage_error)?;
    let source = toml::to_string_pretty(settings)
        .map_err(|_| HubError::new("profile_storage", "Could not encode daemon profiles"))?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(storage_error)?;
    file.as_file()
        .set_permissions(fs::Permissions::from_mode(0o600))
        .map_err(storage_error)?;
    file.write_all(source.as_bytes()).map_err(storage_error)?;
    file.as_file().sync_all().map_err(storage_error)?;
    file.persist(path)
        .map_err(|error| storage_error(error.error))?;
    Ok(())
}

fn storage_error(error: io::Error) -> HubError {
    HubError::new(
        "profile_storage",
        format!("Could not access desktop profiles: {error}"),
    )
}

/// Only profile IDs can address the credential store. Secrets are never
/// part of the persisted configuration or any IPC DTO.
pub trait Credentials: Send + Sync {
    fn get(&self, id: &str) -> Result<Secret, HubError>;
    /// Set the token for this account in a single keyring operation.
    fn put(&self, id: &str, token: &Secret) -> Result<(), HubError>;
    fn remove(&self, id: &str) -> Result<(), HubError>;
}

pub struct Keyring;

fn keyring_error(error: keyring::Error) -> HubError {
    match error {
        keyring::Error::NoEntry => {
            HubError::new("auth_required", "No token stored in the OS keyring")
        }
        _ => HubError::new(
            "keyring",
            "Could not access the OS keyring; check that it is available and unlocked",
        ),
    }
}

impl Credentials for Keyring {
    fn get(&self, id: &str) -> Result<Secret, HubError> {
        keyring::Entry::new(KEYRING_SERVICE, id)
            .and_then(|entry| entry.get_password())
            .map(Zeroizing::new)
            .map_err(keyring_error)
    }

    fn put(&self, id: &str, token: &Secret) -> Result<(), HubError> {
        keyring::Entry::new(KEYRING_SERVICE, id)
            .and_then(|entry| entry.set_password(token))
            .map_err(keyring_error)
    }

    fn remove(&self, id: &str) -> Result<(), HubError> {
        match keyring::Entry::new(KEYRING_SERVICE, id).and_then(|entry| entry.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(keyring_error(err)),
        }
    }
}
