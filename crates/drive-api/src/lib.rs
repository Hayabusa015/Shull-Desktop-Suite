//! Provider B (ADR-0005, ADR-0017): Google Drive API v3.
//!
//! - **Scope `drive.file` only**: File Butler sees only the files it created. It can't read, list or
//!   change anything else in your Drive, `SHULL Science/` included.
//! - **Sign-in**: OAuth 2.0 for installed apps with PKCE and a loopback redirect. The refresh token
//!   lives in Windows Credential Manager. It is never written to disk, logs or the database.
//! - **Same file, new revision**: a resource file maps to one Drive file id; a new revision updates
//!   that id (acceptance test 8). Nothing is deleted and re-created.
//! - **Interrupted uploads resume**: large uploads use the resumable protocol; the session is saved
//!   before the first byte, and a retry asks the session how far it got. An upload whose response was
//!   lost is found again by its `butlerRevisionId` app property before anything is re-sent
//!   (acceptance test 9).
//! - **Verified**: an upload counts as done only when Drive's `md5Checksum` equals the local MD5.
//!
//! The only hosts this crate talks to are Google's (see `Endpoints::google` and the host test).

use base64::Engine as _;
use drive_provider::{
    BackupJob, BackupProvider, ProviderError, ProviderKind, PutOutcome, RemoteMapping, SaveSession,
    Verification,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";
pub const ROOT_FOLDER: &str = "Shull File Butler";
const MANIFEST_FOLDER: &str = ".butler-manifest";

#[derive(Debug, Clone)]
pub struct Endpoints {
    pub auth: String,
    pub token: String,
    pub api: String,
    pub upload: String,
}

impl Endpoints {
    pub fn google() -> Self {
        Endpoints {
            auth: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: "https://oauth2.googleapis.com/token".into(),
            api: "https://www.googleapis.com/drive/v3".into(),
            upload: "https://www.googleapis.com/upload/drive/v3".into(),
        }
    }
    /// A local test server (`http://127.0.0.1:port`).
    pub fn local(base: &str) -> Self {
        Endpoints {
            auth: format!("{base}/auth"),
            token: format!("{base}/token"),
            api: format!("{base}/drive/v3"),
            upload: format!("{base}/upload/drive/v3"),
        }
    }
}

/// An OAuth client registered in Google Cloud ("Desktop app" type). For installed apps Google's
/// "secret" isn't confidential, but it is still the owner's credential: it is configured, not
/// hard-coded.
#[derive(Debug, Clone, Deserialize, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OAuthClient {
    pub client_id: String,
    #[serde(default)]
    pub client_secret: Option<String>,
}

// ------------------------------------------------------------------------------------------------
// Token storage

pub trait TokenStore: Send + Sync {
    fn get(&self) -> Option<String>;
    fn set(&self, refresh_token: &str) -> Result<(), String>;
    fn clear(&self) -> Result<(), String>;
}

/// Windows Credential Manager (entry "Shull File Butler" / "drive:<profile id>").
pub struct CredentialStore {
    pub user: String,
}

impl CredentialStore {
    pub fn for_profile(profile_id: &str) -> Self {
        CredentialStore {
            user: format!("drive:{profile_id}"),
        }
    }
}

#[cfg(windows)]
impl TokenStore for CredentialStore {
    fn get(&self) -> Option<String> {
        keyring::Entry::new("Shull File Butler", &self.user)
            .ok()?
            .get_password()
            .ok()
    }
    fn set(&self, t: &str) -> Result<(), String> {
        keyring::Entry::new("Shull File Butler", &self.user)
            .and_then(|e| e.set_password(t))
            .map_err(|e| e.to_string())
    }
    fn clear(&self) -> Result<(), String> {
        match keyring::Entry::new("Shull File Butler", &self.user)
            .and_then(|e| e.delete_credential())
        {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// Outside Windows there is no Credential Manager; tokens are kept in memory only (development).
#[cfg(not(windows))]
impl TokenStore for CredentialStore {
    fn get(&self) -> Option<String> {
        MEMORY.lock().unwrap().get(&self.user).cloned()
    }
    fn set(&self, t: &str) -> Result<(), String> {
        MEMORY.lock().unwrap().insert(self.user.clone(), t.into());
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        MEMORY.lock().unwrap().remove(&self.user);
        Ok(())
    }
}
#[cfg(not(windows))]
static MEMORY: std::sync::LazyLock<Mutex<HashMap<String, String>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Default)]
pub struct MemoryStore(pub Mutex<Option<String>>);
impl TokenStore for MemoryStore {
    fn get(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }
    fn set(&self, t: &str) -> Result<(), String> {
        *self.0.lock().unwrap() = Some(t.into());
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

// ------------------------------------------------------------------------------------------------
// HTTP plumbing

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(120))
        .timeout_write(Duration::from_secs(120))
        .redirects(0)
        .build()
}

fn enc(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

fn q_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\'', "\\'")
}

fn status_error(code: u16, resp: ureq::Response) -> ProviderError {
    match code {
        401 => ProviderError::AuthRequired,
        404 => ProviderError::Missing,
        429 => ProviderError::RateLimited(
            resp.header("Retry-After")
                .and_then(|v| v.parse().ok())
                .unwrap_or(30),
        ),
        403 => {
            let body = resp.into_string().unwrap_or_default();
            if body.contains("rateLimitExceeded") || body.contains("userRateLimitExceeded") {
                ProviderError::RateLimited(30)
            } else {
                ProviderError::Other(format!(
                    "Google Drive refused the request (403): {}",
                    short(&body)
                ))
            }
        }
        c => ProviderError::Other(format!(
            "Google Drive error {c}: {}",
            short(&resp.into_string().unwrap_or_default())
        )),
    }
}

fn short(s: &str) -> String {
    s.chars().take(200).collect()
}

/// A network failure, described without the URL's path or query: a resumable upload's URL carries
/// an `upload_id` that works as a credential, and errors are stored and shown.
fn transport(e: ureq::Transport) -> ProviderError {
    let host = e
        .url()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| "Google".into());
    let what = e
        .message()
        .map(|m| format!(": {}", strip_urls(m)))
        .unwrap_or_default();
    ProviderError::Offline(format!("Couldn't reach {host} ({}){what}", e.kind()))
}

/// Remove anything URL-shaped from a message (keeps the host).
fn strip_urls(m: &str) -> String {
    m.split_whitespace()
        .map(|w| match w.find("://") {
            Some(i) => {
                let rest = &w[i + 3..];
                let host = rest.split(['/', '?', '#']).next().unwrap_or("");
                format!("{}://{host}", &w[..i])
            }
            None => w.to_string(),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Normalises ureq's result into (status, response) for 2xx/3xx, or a provider error.
fn http(r: Result<ureq::Response, ureq::Error>) -> Result<ureq::Response, ProviderError> {
    match r {
        Ok(resp) => Ok(resp),
        Err(ureq::Error::Status(code, resp)) => Err(status_error(code, resp)),
        Err(ureq::Error::Transport(t)) => Err(transport(t)),
    }
}

// ------------------------------------------------------------------------------------------------
// Sign-in (OAuth 2.0 installed app, PKCE, loopback)

fn random_b64(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("system randomness");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
    pub state: String,
}

pub fn pkce() -> Pkce {
    let verifier = random_b64(48);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(Sha256::digest(verifier.as_bytes()));
    Pkce {
        verifier,
        challenge,
        state: random_b64(16),
    }
}

pub fn auth_url(ep: &Endpoints, client: &OAuthClient, redirect: &str, p: &Pkce) -> String {
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        ep.auth, enc(&client.client_id), enc(redirect), enc(SCOPE), p.challenge, p.state
    )
}

/// Run the browser sign-in. `open` opens the URL in the user's browser. Blocks until Google
/// redirects back to the loopback address (or `timeout`). Stores the refresh token.
pub fn sign_in(
    ep: &Endpoints,
    client: &OAuthClient,
    store: &dyn TokenStore,
    open: &dyn Fn(&str) -> Result<(), String>,
    timeout: Duration,
) -> Result<(), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let p = pkce();
    open(&auth_url(ep, client, &redirect, &p))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + timeout;
    let (mut stream, _) = loop {
        match listener.accept() {
            Ok(s) => break s,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("Sign-in timed out. Try again.".into());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    stream.set_nonblocking(false).map_err(|e| e.to_string())?;
    stream.set_read_timeout(Some(Duration::from_secs(10))).ok();
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
    let req = String::from_utf8_lossy(&buf[..n]).to_string();
    let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
    let params: HashMap<String, String> = path
        .split_once('?')
        .map(|(_, q)| {
            q.split('&')
                .filter_map(|kv| kv.split_once('='))
                .map(|(k, v)| {
                    (
                        k.to_string(),
                        percent_encoding::percent_decode_str(v)
                            .decode_utf8_lossy()
                            .to_string(),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    let ok = params.get("state") == Some(&p.state) && params.contains_key("code");
    let page = if ok {
        "<h2>Signed in.</h2><p>You can close this window and return to Shull File Butler.</p>"
    } else {
        "<h2>Sign-in didn't complete.</h2><p>Return to Shull File Butler and try again.</p>"
    };
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{page}", page.len());
    if !ok {
        return Err(params
            .get("error")
            .cloned()
            .map(|e| format!("Google said: {e}"))
            .unwrap_or_else(|| "Sign-in was cancelled.".into()));
    }
    let mut form = vec![
        ("code", params["code"].clone()),
        ("client_id", client.client_id.clone()),
        ("code_verifier", p.verifier.clone()),
        ("redirect_uri", redirect.clone()),
        ("grant_type", "authorization_code".into()),
    ];
    if let Some(s) = &client.client_secret {
        form.push(("client_secret", s.clone()));
    }
    let pairs: Vec<(&str, &str)> = form.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let resp = http(agent().post(&ep.token).send_form(&pairs)).map_err(|e| e.to_string())?;
    let v: Value = resp.into_json().map_err(|e| e.to_string())?;
    let rt = v.get("refresh_token").and_then(|x| x.as_str()).ok_or("Google didn't return a refresh token. Remove File Butler's access in your Google account and sign in again.")?;
    store.set(rt)
}

// ------------------------------------------------------------------------------------------------
// The provider

pub struct Options {
    /// Files at or above this size use the resumable protocol (Google recommends it above 5 MB).
    pub resumable_from: u64,
    /// Bytes per resumable chunk (a multiple of 256 KiB for real Drive).
    pub chunk: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            resumable_from: 5 * 1024 * 1024,
            chunk: 8 * 256 * 1024,
        }
    }
}

struct ResumableUpload<'a> {
    method: &'a str,
    init_url: &'a str,
    meta: &'a Value,
    mime: &'a str,
    src: &'a Path,
    size: u64,
}

pub struct DriveApi {
    ep: Endpoints,
    client: OAuthClient,
    store: Box<dyn TokenStore>,
    /// The profile's folder ("Shull File Butler/<profile>").
    folder_id: String,
    label: String,
    opts: Options,
    agent: ureq::Agent,
    access: Mutex<Option<(String, Instant)>>,
    folders: Mutex<HashMap<String, String>>,
}

impl DriveApi {
    pub fn new(
        ep: Endpoints,
        client: OAuthClient,
        store: Box<dyn TokenStore>,
        folder_id: String,
        label: String,
        opts: Options,
    ) -> Self {
        DriveApi {
            ep,
            client,
            store,
            folder_id,
            label,
            opts,
            agent: agent(),
            access: Mutex::new(None),
            folders: Mutex::new(HashMap::new()),
        }
    }

    pub fn signed_in(&self) -> bool {
        self.store.get().is_some()
    }

    fn token(&self, force: bool) -> Result<String, ProviderError> {
        if !force {
            if let Some((t, until)) = self.access.lock().unwrap().clone() {
                if Instant::now() < until {
                    return Ok(t);
                }
            }
        }
        let rt = self.store.get().ok_or(ProviderError::AuthRequired)?;
        let mut form = vec![
            ("grant_type", "refresh_token".to_string()),
            ("refresh_token", rt),
            ("client_id", self.client.client_id.clone()),
        ];
        if let Some(s) = &self.client.client_secret {
            form.push(("client_secret", s.clone()));
        }
        let pairs: Vec<(&str, &str)> = form.iter().map(|(k, v)| (*k, v.as_str())).collect();
        let resp = match self.agent.post(&self.ep.token).send_form(&pairs) {
            Ok(r) => r,
            Err(ureq::Error::Status(400, _)) | Err(ureq::Error::Status(401, _)) => {
                return Err(ProviderError::AuthRequired)
            }
            Err(e) => return http(Err(e)).map(|_| unreachable!()),
        };
        let v: Value = resp
            .into_json()
            .map_err(|e| ProviderError::Other(e.to_string()))?;
        let t = v
            .get("access_token")
            .and_then(|x| x.as_str())
            .ok_or(ProviderError::AuthRequired)?
            .to_string();
        let ttl = v
            .get("expires_in")
            .and_then(|x| x.as_u64())
            .unwrap_or(3600)
            .saturating_sub(60);
        *self.access.lock().unwrap() = Some((t.clone(), Instant::now() + Duration::from_secs(ttl)));
        Ok(t)
    }

    /// Send a request with a bearer token; on 401 refresh the token once and retry.
    fn send(
        &self,
        method: &str,
        url: &str,
        headers: &[(&str, String)],
        body: Option<&[u8]>,
    ) -> Result<ureq::Response, ProviderError> {
        let mut force = false;
        loop {
            let t = self.token(force)?;
            let mut req = self
                .agent
                .request(method, url)
                .set("Authorization", &format!("Bearer {t}"));
            for (k, v) in headers {
                req = req.set(k, v);
            }
            let r = match body {
                Some(b) => req.send_bytes(b),
                None => req.call(),
            };
            match r {
                Err(ureq::Error::Status(401, _)) if !force => {
                    force = true;
                    continue;
                }
                other => return http(other),
            }
        }
    }

    fn json(&self, method: &str, url: &str, body: Option<&Value>) -> Result<Value, ProviderError> {
        let bytes = body.map(|b| serde_json::to_vec(b).unwrap());
        let headers = if body.is_some() {
            vec![(
                "Content-Type",
                "application/json; charset=UTF-8".to_string(),
            )]
        } else {
            vec![]
        };
        let resp = self.send(method, url, &headers, bytes.as_deref())?;
        let s = resp
            .into_string()
            .map_err(|e| ProviderError::Offline(e.to_string()))?;
        if s.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&s)
            .map_err(|e| ProviderError::Other(format!("unexpected reply from Drive: {e}")))
    }

    fn find(&self, q: &str, fields: &str) -> Result<Vec<Value>, ProviderError> {
        let mut out = Vec::new();
        let mut page: Option<String> = None;
        loop {
            let mut url = format!(
                "{}/files?q={}&fields={}&pageSize=1000&spaces=drive",
                self.ep.api,
                enc(q),
                enc(&format!("nextPageToken,files({fields})"))
            );
            if let Some(p) = &page {
                url.push_str(&format!("&pageToken={}", enc(p)));
            }
            let v = self.json("GET", &url, None)?;
            out.extend(
                v.get("files")
                    .and_then(|f| f.as_array())
                    .cloned()
                    .unwrap_or_default(),
            );
            page = v
                .get("nextPageToken")
                .and_then(|x| x.as_str())
                .map(String::from);
            if page.is_none() {
                return Ok(out);
            }
        }
    }

    fn find_folder(&self, name: &str, parent: &str) -> Result<Option<String>, ProviderError> {
        let q = format!(
            "name='{}' and mimeType='{FOLDER_MIME}' and '{}' in parents and trashed=false",
            q_escape(name),
            q_escape(parent)
        );
        Ok(self
            .find(&q, "id")?
            .first()
            .and_then(|f| f.get("id"))
            .and_then(|x| x.as_str())
            .map(String::from))
    }

    fn create_folder(&self, name: &str, parent: &str) -> Result<String, ProviderError> {
        let v = self.json(
            "POST",
            &format!("{}/files?fields=id", self.ep.api),
            Some(&json!({ "name": name, "mimeType": FOLDER_MIME, "parents": [parent] })),
        )?;
        v.get("id")
            .and_then(|x| x.as_str())
            .map(String::from)
            .ok_or_else(|| ProviderError::Other("Drive didn't return a folder id".into()))
    }

    fn ensure_folder(&self, name: &str, parent: &str) -> Result<String, ProviderError> {
        let key = format!("{parent}/{name}");
        if let Some(id) = self.folders.lock().unwrap().get(&key) {
            return Ok(id.clone());
        }
        let id = match self.find_folder(name, parent)? {
            Some(id) => id,
            None => self.create_folder(name, parent)?,
        };
        self.folders.lock().unwrap().insert(key, id.clone());
        Ok(id)
    }

    /// Find or create `Shull File Butler/<profile>` in My Drive. Returns its id.
    pub fn ensure_profile_folder(&self, profile_name: &str) -> Result<String, ProviderError> {
        drive_provider::check_destination_name(profile_name)?;
        let root = self.ensure_folder(ROOT_FOLDER, "root")?;
        self.ensure_folder(profile_name.trim(), &root)
    }

    /// The folder a library path's file belongs in (mirrors the library's folders).
    fn folder_for(&self, library_path: &str) -> Result<String, ProviderError> {
        let mut parent = self.folder_id.clone();
        let parts: Vec<&str> = library_path.split('/').collect();
        for p in &parts[..parts.len().saturating_sub(1)] {
            parent = self.ensure_folder(p, &parent)?;
        }
        Ok(parent)
    }

    fn by_app_property(&self, key: &str, value: &str) -> Result<Vec<Value>, ProviderError> {
        let q = format!(
            "appProperties has {{ key='{key}' and value='{}' }} and trashed=false",
            q_escape(value)
        );
        self.find(&q, "id,md5Checksum,parents,name")
    }

    fn multipart(
        &self,
        method: &str,
        url: &str,
        meta: &Value,
        mime: &str,
        data: &[u8],
    ) -> Result<Value, ProviderError> {
        let boundary = format!("butler-{}", random_b64(12));
        let mut body = Vec::with_capacity(data.len() + 512);
        body.extend_from_slice(
            format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n")
                .as_bytes(),
        );
        body.extend_from_slice(&serde_json::to_vec(meta).unwrap());
        body.extend_from_slice(
            format!("\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n").as_bytes(),
        );
        body.extend_from_slice(data);
        body.extend_from_slice(format!("\r\n--{boundary}--").as_bytes());
        let resp = self.send(
            method,
            url,
            &[(
                "Content-Type",
                format!("multipart/related; boundary={boundary}"),
            )],
            Some(&body),
        )?;
        resp.into_json()
            .map_err(|e| ProviderError::Offline(e.to_string()))
    }

    /// Upload with the resumable protocol, resuming `session` when given. Returns the final file JSON.
    fn resumable(
        &self,
        upload: ResumableUpload<'_>,
        session: Option<&str>,
        save: SaveSession,
    ) -> Result<Value, ProviderError> {
        let ResumableUpload {
            method,
            init_url,
            meta,
            mime,
            src,
            size,
        } = upload;
        let mut offset = 0u64;
        let mut sess = None;
        if let Some(s) = session {
            // Ask the session how far it got.
            match self.send(
                "PUT",
                s,
                &[
                    ("Content-Range", format!("bytes */{size}")),
                    ("Content-Length", "0".into()),
                ],
                Some(&[]),
            ) {
                Ok(resp) if resp.status() == 200 || resp.status() == 201 => {
                    return resp
                        .into_json()
                        .map_err(|e| ProviderError::Offline(e.to_string()))
                }
                Ok(resp) if resp.status() == 308 => {
                    offset = acknowledged_bytes(resp.header("Range"), size)?;
                    sess = Some(s.to_string());
                }
                Ok(_) | Err(ProviderError::Missing) => {} // expired: start a new session
                Err(ProviderError::Other(m)) if m.contains("410") => {} // gone: start again
                Err(e) => return Err(e),
            }
        }
        let sess = match sess {
            Some(s) => s,
            None => {
                let resp = self.send(
                    method,
                    init_url,
                    &[
                        ("Content-Type", "application/json; charset=UTF-8".into()),
                        ("X-Upload-Content-Type", mime.into()),
                        ("X-Upload-Content-Length", size.to_string()),
                    ],
                    Some(&serde_json::to_vec(meta).unwrap()),
                )?;
                let loc = resp
                    .header("Location")
                    .ok_or_else(|| {
                        ProviderError::Other("Drive didn't start an upload session".into())
                    })?
                    .to_string();
                save(&loc);
                loc
            }
        };
        let mut f = fs::File::open(src)?;
        let mut buf = vec![0u8; self.opts.chunk.max(1)];
        loop {
            f.seek(SeekFrom::Start(offset))?;
            let n = read_full(&mut f, &mut buf)?;
            let end = offset + n as u64;
            let range = if n == 0 {
                format!("bytes */{size}")
            } else {
                format!("bytes {}-{}/{size}", offset, end - 1)
            };
            let resp = self.send(
                "PUT",
                &sess,
                &[("Content-Range", range), ("Content-Type", mime.into())],
                Some(&buf[..n]),
            )?;
            match resp.status() {
                200 | 201 => {
                    return resp
                        .into_json()
                        .map_err(|e| ProviderError::Offline(e.to_string()))
                }
                308 => {
                    let next = acknowledged_bytes(resp.header("Range"), end)?;
                    if next <= offset {
                        return Err(ProviderError::Offline("Drive upload made no progress".into()));
                    }
                    offset = next;
                }
                s => {
                    return Err(ProviderError::Other(format!(
                        "unexpected upload status {s}"
                    )))
                }
            }
        }
    }

    fn manifest_folder(&self) -> Result<String, ProviderError> {
        self.ensure_folder(MANIFEST_FOLDER, &self.folder_id.clone())
    }

    fn download(&self, id: &str) -> Result<Vec<u8>, ProviderError> {
        let resp = self.send(
            "GET",
            &format!("{}/files/{}?alt=media", self.ep.api, enc(id)),
            &[],
            None,
        )?;
        let mut v = Vec::new();
        resp.into_reader()
            .read_to_end(&mut v)
            .map_err(|e| ProviderError::Offline(e.to_string()))?;
        Ok(v)
    }
}

fn acknowledged_bytes(range: Option<&str>, sent: u64) -> Result<u64, ProviderError> {
    let Some(range) = range else { return Ok(0) };
    range.strip_prefix("bytes=0-")
        .and_then(|last| last.parse::<u64>().ok())
        .and_then(|last| last.checked_add(1))
        .filter(|&count| count <= sent)
        .ok_or_else(|| ProviderError::Other("Invalid Drive upload acknowledgement".into()))
}

fn read_full(f: &mut fs::File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        let k = f.read(&mut buf[n..])?;
        if k == 0 {
            break;
        }
        n += k;
    }
    Ok(n)
}

fn mime_for(name: &str) -> &'static str {
    match name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "txt" => "text/plain",
        "json" => "application/json",
        _ => "application/octet-stream",
    }
}

impl BackupProvider for DriveApi {
    fn kind(&self) -> ProviderKind {
        ProviderKind::DriveApi
    }
    fn describe(&self) -> String {
        self.label.clone()
    }

    fn put(
        &self,
        job: &BackupJob,
        src: &Path,
        existing: Option<&RemoteMapping>,
        save: SaveSession,
    ) -> Result<PutOutcome, ProviderError> {
        let name = job
            .library_path
            .rsplit('/')
            .next()
            .unwrap_or(&job.library_path)
            .to_string();
        let mime = mime_for(&name);
        let app = json!({
            "butlerResourceId": job.resource_id, "butlerFileId": job.resource_file_id, "butlerRevisionId": job.revision_id,
            "butlerVariant": job.variant_id, "butlerProfile": job.profile_id,
        });
        // A previous attempt may have finished without us hearing back: find it before re-sending.
        if let Some(f) = self
            .by_app_property("butlerRevisionId", &job.revision_id)?
            .into_iter()
            .find(|f| f.get("md5Checksum").and_then(|m| m.as_str()) == Some(job.md5.as_str()))
        {
            let id = f["id"].as_str().unwrap_or_default().to_string();
            return Ok(PutOutcome::Confirmed { remote_id: id });
        }
        // The mapping may be missing (database rebuilt): reuse the file this resource file already has.
        let target: Option<String> = match existing {
            Some(m) => Some(m.remote_id.clone()),
            None => self
                .by_app_property("butlerFileId", &job.resource_file_id)?
                .first()
                .and_then(|f| f.get("id"))
                .and_then(|x| x.as_str())
                .map(String::from),
        };
        let parent = self.folder_for(&job.library_path)?;
        let done = match &target {
            Some(id) => {
                // Same Drive file, new content (acceptance test 8). Keep its place in sync with the library.
                let cur = self.json(
                    "GET",
                    &format!("{}/files/{}?fields=parents", self.ep.api, enc(id)),
                    None,
                )?;
                let old: Vec<String> = cur
                    .get("parents")
                    .and_then(|p| p.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                let mut url_q = String::from("fields=id,md5Checksum");
                if !old.iter().any(|p| p == &parent) {
                    url_q.push_str(&format!("&addParents={}", enc(&parent)));
                    if !old.is_empty() {
                        url_q.push_str(&format!("&removeParents={}", enc(&old.join(","))));
                    }
                }
                let meta = json!({ "name": name, "appProperties": app });
                if job.size >= self.opts.resumable_from {
                    self.resumable(
                        ResumableUpload {
                            method: "PATCH",
                            init_url: &format!(
                                "{}/files/{}?uploadType=resumable&{url_q}",
                                self.ep.upload,
                                enc(id)
                            ),
                            meta: &meta,
                            mime,
                            src,
                            size: job.size,
                        },
                        job.resumable_session.as_deref(),
                        save,
                    )?
                } else {
                    self.multipart(
                        "PATCH",
                        &format!(
                            "{}/files/{}?uploadType=multipart&{url_q}",
                            self.ep.upload,
                            enc(id)
                        ),
                        &meta,
                        mime,
                        &fs::read(src)?,
                    )?
                }
            }
            None => {
                let meta = json!({ "name": name, "parents": [parent], "appProperties": app });
                if job.size >= self.opts.resumable_from {
                    self.resumable(
                        ResumableUpload {
                            method: "POST",
                            init_url: &format!(
                                "{}/files?uploadType=resumable&fields=id,md5Checksum",
                                self.ep.upload
                            ),
                            meta: &meta,
                            mime,
                            src,
                            size: job.size,
                        },
                        job.resumable_session.as_deref(),
                        save,
                    )?
                } else {
                    self.multipart(
                        "POST",
                        &format!(
                            "{}/files?uploadType=multipart&fields=id,md5Checksum",
                            self.ep.upload
                        ),
                        &meta,
                        mime,
                        &fs::read(src)?,
                    )?
                }
            }
        };
        let id = done
            .get("id")
            .and_then(|x| x.as_str())
            .ok_or_else(|| ProviderError::Other("Drive didn't return a file id".into()))?
            .to_string();
        match done.get("md5Checksum").and_then(|x| x.as_str()) {
            Some(m) if m == job.md5 => Ok(PutOutcome::Confirmed { remote_id: id }),
            Some(m) => Err(ProviderError::Other(format!(
                "Drive's checksum ({m}) didn't match the file; it will be uploaded again"
            ))),
            None => match self.verify(
                &RemoteMapping {
                    resource_file_id: job.resource_file_id.clone(),
                    remote_id: id.clone(),
                },
                &job.sha256,
                &job.md5,
            )? {
                Verification::Confirmed => Ok(PutOutcome::Confirmed { remote_id: id }),
                _ => Err(ProviderError::Other(
                    "Drive couldn't confirm the upload yet".into(),
                )),
            },
        }
    }

    fn verify(
        &self,
        mapping: &RemoteMapping,
        _sha256: &str,
        md5: &str,
    ) -> Result<Verification, ProviderError> {
        match self.json(
            "GET",
            &format!(
                "{}/files/{}?fields=md5Checksum,trashed",
                self.ep.api,
                enc(&mapping.remote_id)
            ),
            None,
        ) {
            Ok(v) => {
                if v.get("trashed").and_then(|t| t.as_bool()).unwrap_or(false) {
                    return Ok(Verification::Missing);
                }
                Ok(
                    if v.get("md5Checksum").and_then(|m| m.as_str()) == Some(md5) {
                        Verification::Confirmed
                    } else {
                        Verification::Mismatch
                    },
                )
            }
            Err(ProviderError::Missing) => Ok(Verification::Missing),
            Err(e) => Err(e),
        }
    }

    fn put_manifest(
        &self,
        resource_id: &str,
        json_bytes: &[u8],
        existing: Option<&str>,
    ) -> Result<String, ProviderError> {
        let folder = self.manifest_folder()?;
        let name = format!("{resource_id}.json");
        let target = match existing {
            Some(id) => Some(id.to_string()),
            None => self
                .by_app_property("butlerManifest", resource_id)?
                .first()
                .and_then(|f| f.get("id"))
                .and_then(|x| x.as_str())
                .map(String::from),
        };
        let v = match target {
            Some(id) => match self.multipart(
                "PATCH",
                &format!(
                    "{}/files/{}?uploadType=multipart&fields=id",
                    self.ep.upload,
                    enc(&id)
                ),
                &json!({ "name": name }),
                "application/json",
                json_bytes,
            ) {
                Err(ProviderError::Missing) => None,
                other => Some(other?),
            },
            None => None,
        };
        let v = match v {
            Some(v) => v,
            None => self.multipart(
                "POST",
                &format!("{}/files?uploadType=multipart&fields=id", self.ep.upload),
                &json!({ "name": name, "parents": [folder], "appProperties": { "butlerManifest": resource_id } }),
                "application/json",
                json_bytes,
            )?,
        };
        v.get("id")
            .and_then(|x| x.as_str())
            .map(String::from)
            .ok_or_else(|| ProviderError::Other("Drive didn't return a manifest id".into()))
    }

    fn list_manifests(&self) -> Result<Vec<Vec<u8>>, ProviderError> {
        let folder = match self.find_folder(MANIFEST_FOLDER, &self.folder_id.clone())? {
            Some(f) => f,
            None => return Ok(vec![]),
        };
        let files = self.find(
            &format!("'{}' in parents and trashed=false", q_escape(&folder)),
            "id,name",
        )?;
        files
            .iter()
            .filter_map(|f| f.get("id").and_then(|x| x.as_str()))
            .map(|id| self.download(id))
            .collect()
    }

    fn fetch(&self, remote_id: &str, to: &Path) -> Result<(), ProviderError> {
        let bytes = self.download(remote_id)?;
        if let Some(d) = to.parent() {
            fs::create_dir_all(d)?;
        }
        fs::write(to, bytes)?;
        Ok(())
    }
}

#[cfg(test)]
mod error_text_tests {
    #[test]
    fn upload_acknowledgements_never_skip_unsent_bytes() {
        use super::acknowledged_bytes;
        assert_eq!(acknowledged_bytes(None, 20).unwrap(), 0);
        assert_eq!(acknowledged_bytes(Some("bytes=0-9"), 20).unwrap(), 10);
        for bad in ["bytes=1-10", "bytes=0-20", "bytes=0-18446744073709551615"] {
            assert!(acknowledged_bytes(Some(bad), 20).is_err());
        }
    }

    #[test]
    fn urls_in_error_text_keep_only_the_host() {
        let m = super::strip_urls("failed https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=ABCsecret123 reset");
        assert_eq!(m, "failed https://www.googleapis.com reset");
    }

    #[test]
    fn a_dropped_upload_does_not_reveal_its_session() {
        // Nothing listens on this port: the connection fails at the transport layer.
        let r =
            ureq::put("http://127.0.0.1:9/upload/drive/v3/files?upload_id=SESSIONSECRET").call();
        let Err(ureq::Error::Transport(t)) = r else {
            panic!("expected a transport error")
        };
        let msg = match super::transport(t) {
            drive_provider::ProviderError::Offline(m) => m,
            e => panic!("{e:?}"),
        };
        assert!(
            !msg.contains("SESSIONSECRET") && !msg.contains("upload_id"),
            "{msg}"
        );
        assert!(msg.contains("127.0.0.1"), "{msg}");
    }
}
