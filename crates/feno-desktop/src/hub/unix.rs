use crate::HubError;
use reqwest::{Client, Url};
use std::path::PathBuf;

pub(super) fn connect(socket: PathBuf) -> Result<(Client, Url), HubError> {
    if socket.as_os_str().as_encoded_bytes().len() >= 104 {
        return Err(HubError::new(
            "invalid_profile",
            "The Unix socket path is too long",
        ));
    }
    // The HTTP authority is used only as a request header; reqwest's Unix
    // connector performs all I/O over the supplied AF_UNIX socket.
    let client = super::client_builder()
        .unix_socket(socket)
        .build()
        .map_err(|_| HubError::new("connection", "Could not initialize Unix socket client"))?;
    Ok((
        client,
        Url::parse("http://localhost/").expect("constant HTTP origin"),
    ))
}
