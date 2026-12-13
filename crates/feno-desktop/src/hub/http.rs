use super::{Connection, HubError};
use reqwest::{Method, Response, Url};
use serde_json::Value;
use std::time::Duration;

const MAX_RESPONSE: usize = 32 * 1024 * 1024;

pub(super) fn api_url(origin: &Url, method: &Method, path: &str) -> Result<Url, HubError> {
    let invalid = || {
        HubError::new(
            "invalid_request",
            "Expected an origin-relative /v1/ API path",
        )
    };
    if !path.starts_with("/v1/") || path.contains('\\') || path.chars().any(char::is_control) {
        return Err(invalid());
    }
    let url = origin.join(path).map_err(|_| invalid())?;
    if url.origin() != origin.origin()
        || !url.path().starts_with("/v1/")
        || url.fragment().is_some()
    {
        return Err(invalid());
    }
    // Axum matches literal segments. Reject ambiguous encoded routing segments
    // too, because an HTTPS reverse proxy might decode them before forwarding.
    let route = path.split('?').next().unwrap_or_default();
    if route.contains("//")
        || route.split('/').any(|part| {
            let lower = part.to_ascii_lowercase();
            matches!(part, "." | "..")
                || [";", "%3b", "%2f", "%5c", "%2e", "%25"]
                    .iter()
                    .any(|key| lower.contains(key))
        })
    {
        return Err(invalid());
    }
    let mut segments = url.path().trim_end_matches('/').split('/').skip(2);
    let first = segments.next().unwrap_or_default();
    let second = segments.next().unwrap_or_default();
    let auth = first.eq_ignore_ascii_case("auth");
    if first.contains('%') || (auth && second.contains('%')) {
        return Err(invalid());
    }
    if (auth && !(second == "tokens" && matches!(*method, Method::GET | Method::DELETE)))
        || (first.eq_ignore_ascii_case("events") && second.eq_ignore_ascii_case("stream"))
    {
        return Err(HubError::new(
            "invalid_request",
            "This endpoint is unavailable through desktop IPC",
        ));
    }
    Ok(url)
}

impl Connection {
    pub(super) fn builder(&self, method: Method, url: Url) -> reqwest::RequestBuilder {
        let builder = self.client.request(method, url);
        match &self.token {
            Some(token) => builder.bearer_auth(token.as_str()),
            None => builder,
        }
    }

    pub(super) async fn json(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, HubError> {
        let url = api_url(&self.origin, &method, path)?;
        let timeout = if method == Method::GET { 15 } else { 90 };
        let mut request = self
            .builder(method, url)
            .header(reqwest::header::ACCEPT, "application/json")
            .timeout(Duration::from_secs(timeout));
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(|_| self.connection_error())?;
        self.decode(response).await
    }

    pub(super) async fn decode(&self, mut response: Response) -> Result<Value, HubError> {
        let status = response.status();
        let is_json = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|header| header.to_str().ok())
            .is_some_and(|mime| mime.contains("json"));
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| self.connection_error())?
        {
            if bytes.len() + chunk.len() > MAX_RESPONSE {
                return Err(HubError::new(
                    "response_too_large",
                    "Daemon response exceeded the desktop size limit",
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        let mut body = if bytes.is_empty() {
            Value::Null
        } else if is_json {
            match serde_json::from_slice(&bytes) {
                Ok(value) => value,
                Err(_) if status.is_success() => {
                    return Err(HubError::new(
                        "invalid_response",
                        "Daemon returned invalid JSON",
                    ));
                }
                Err(_) => Value::Null,
            }
        } else {
            Value::String(String::from_utf8_lossy(&bytes).into_owned())
        };
        self.redact(&mut body);
        if !status.is_success() {
            let message = body
                .get("error")
                .or_else(|| body.get("message"))
                .and_then(Value::as_str)
                .unwrap_or_else(|| {
                    status
                        .canonical_reason()
                        .unwrap_or("Daemon rejected the request")
                });
            return Err(HubError {
                code: if status.as_u16() == 401 {
                    "auth_required"
                } else {
                    "daemon_http"
                },
                status: Some(status.as_u16()),
                message: message.to_string(),
            });
        }
        Ok(body)
    }

    pub(super) fn connection_error(&self) -> HubError {
        match self.kind {
            "remote_ssh" => super::ssh::connection_error(),
            "remote_https" => HubError::new(
                "connection",
                "HTTPS connection failed; check the daemon URL, network, and trusted CA",
            ),
            _ => HubError::new("connection", "Could not reach the local daemon socket"),
        }
    }

    pub(super) fn redact(&self, body: &mut Value) {
        fn replace(value: &mut Value, token: &str) {
            match value {
                Value::String(text) if text.contains(token) => {
                    *text = text.replace(token, "[redacted]")
                }
                Value::Array(values) => values.iter_mut().for_each(|value| replace(value, token)),
                Value::Object(map) => {
                    for (key, mut value) in std::mem::take(map) {
                        replace(&mut value, token);
                        map.insert(key.replace(token, "[redacted]"), value);
                    }
                }
                _ => {}
            }
        }
        if let Some(token) = &self.token {
            replace(body, token);
        }
    }
}
