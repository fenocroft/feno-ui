use crate::{HubError, profiles::https_origin};
use reqwest::{Certificate, Client, Url};
use std::path::Path;
use tokio::io::AsyncReadExt;

pub(super) async fn connect(
    origin: &str,
    ca_path: Option<&Path>,
) -> Result<(Client, Url), HubError> {
    let origin = https_origin(origin)?;
    let mut builder = super::client_builder().https_only(true);
    if let Some(path) = ca_path {
        let unreadable =
            || HubError::new("invalid_ca", "Could not read custom daemon CA certificate");
        let mut pem = Vec::new();
        let file = tokio::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(path)
            .await
            .map_err(|_| unreadable())?;
        if !file.metadata().await.map_err(|_| unreadable())?.is_file() {
            return Err(unreadable());
        }
        file.take(1024 * 1024)
            .read_to_end(&mut pem)
            .await
            .map_err(|_| unreadable())?;
        let certificates = Certificate::from_pem_bundle(&pem)
            .ok()
            .filter(|certs| !certs.is_empty())
            .ok_or_else(|| {
                HubError::new(
                    "invalid_ca",
                    "Custom daemon CA must contain PEM certificates",
                )
            })?;
        builder = builder.tls_built_in_root_certs(false);
        for certificate in certificates {
            builder = builder.add_root_certificate(certificate);
        }
    }
    let client = builder
        .build()
        .map_err(|_| HubError::new("connection", "Could not initialize HTTPS client"))?;
    Ok((client, origin))
}
