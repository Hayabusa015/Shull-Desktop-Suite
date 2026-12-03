//! A small fake of the Drive v3 endpoints File Butler uses, for tests. It records every call and can
//! drop a connection mid-upload or after finishing an upload without answering.
use md5::Digest as _;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug)]
pub struct File {
    pub name: String,
    pub parents: Vec<String>,
    pub app: HashMap<String, String>,
    pub data: Vec<u8>,
    pub folder: bool,
    pub trashed: bool,
}

#[derive(Clone, Debug)]
struct Session {
    target: Option<String>,
    meta: Value,
    size: usize,
    data: Vec<u8>,
    done: Option<String>,
    add: Option<String>,
    remove: Option<String>,
}

#[derive(Default)]
pub struct State {
    pub files: HashMap<String, File>,
    sessions: HashMap<String, Session>,
    pub calls: Vec<String>,
    next: u64,
    /// One-shot: during a session upload, keep this many total bytes then drop the connection.
    pub drop_after_bytes: Option<usize>,
    /// One-shot: finish the next upload but drop the connection instead of answering.
    pub lose_final_response: bool,
    /// One-shot: answer the next request with 401 (expired access token).
    pub expire_token_once: bool,
}

impl State {
    fn id(&mut self, p: &str) -> String {
        self.next += 1;
        format!("{p}{}", self.next)
    }
    pub fn real_files(&self) -> Vec<(&String, &File)> {
        let mut v: Vec<_> = self.files.iter().filter(|(_, f)| !f.folder).collect();
        v.sort_by_key(|(id, _)| id.to_string());
        v
    }
}

pub fn md5_hex(b: &[u8]) -> String {
    hex::encode(md5::Md5::digest(b))
}

pub struct Fake {
    pub base: String,
    pub state: Arc<Mutex<State>>,
}

pub fn start() -> Fake {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    let state = Arc::new(Mutex::new(State::default()));
    let (st, b2) = (state.clone(), base.clone());
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let (st, b) = (st.clone(), b2.clone());
            std::thread::spawn(move || handle(s, &st, &b));
        }
    });
    Fake { base, state }
}

struct Req {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn decode(s: &str) -> String {
    percent_encoding::percent_decode_str(&s.replace('+', " "))
        .decode_utf8_lossy()
        .to_string()
}

fn read_req(s: &mut TcpStream) -> Option<Req> {
    let mut r = BufReader::new(s.try_clone().ok()?);
    let mut line = String::new();
    r.read_line(&mut line).ok()?;
    let mut it = line.split_whitespace();
    let method = it.next()?.to_string();
    let target = it.next()?.to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        r.read_line(&mut h).ok()?;
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }
    let len: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut body = vec![0u8; len];
    r.read_exact(&mut body).ok()?;
    let (path, q) = target
        .split_once('?')
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .unwrap_or((target.clone(), String::new()));
    let query = q
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), decode(v)))
        .collect();
    Some(Req {
        method,
        path,
        query,
        headers,
        body,
    })
}

fn respond(s: &mut TcpStream, code: u16, headers: &[(&str, String)], body: &[u8]) {
    let reason = match code {
        200 => "OK",
        201 => "Created",
        308 => "Resume Incomplete",
        401 => "Unauthorized",
        404 => "Not Found",
        _ => "X",
    };
    let mut out = format!(
        "HTTP/1.1 {code} {reason}\r\nConnection: close\r\nContent-Length: {}\r\n",
        body.len()
    );
    for (k, v) in headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str("\r\n");
    let _ = s.write_all(out.as_bytes());
    let _ = s.write_all(body);
}

fn json_ok(s: &mut TcpStream, v: Value) {
    respond(
        s,
        200,
        &[("Content-Type", "application/json".into())],
        v.to_string().as_bytes(),
    );
}

fn meta_json(id: &str, f: &File) -> Value {
    json!({ "id": id, "name": f.name, "parents": f.parents, "md5Checksum": if f.folder { Value::Null } else { md5_hex(&f.data).into() }, "trashed": f.trashed })
}

fn matches(q: &str, id: &str, f: &File) -> bool {
    let unq = |s: &str| s.replace("\\'", "'").replace("\\\\", "\\");
    let app =
        regex::Regex::new(r"appProperties has \{ key='([^']*)' and value='((?:[^'\\]|\\.)*)' \}")
            .unwrap();
    for c in app.captures_iter(q) {
        if f.app.get(&c[1]) != Some(&unq(&c[2])) {
            return false;
        }
    }
    let rest = app.replace_all(q, "");
    if let Some(c) = regex::Regex::new(r"name='((?:[^'\\]|\\.)*)'")
        .unwrap()
        .captures(&rest)
    {
        if f.name != unq(&c[1]) {
            return false;
        }
    }
    if let Some(c) = regex::Regex::new(r"mimeType='([^']*)'")
        .unwrap()
        .captures(&rest)
    {
        if (c[1] == *"application/vnd.google-apps.folder") != f.folder {
            return false;
        }
    }
    if let Some(c) = regex::Regex::new(r"'([^']*)' in parents")
        .unwrap()
        .captures(&rest)
    {
        if !f.parents.iter().any(|p| p == &c[1]) {
            return false;
        }
    }
    let _ = id;
    !(rest.contains("trashed=false") && f.trashed)
}

fn multipart(req: &Req) -> (Value, Vec<u8>) {
    let ct = req.headers.get("content-type").cloned().unwrap_or_default();
    let boundary = ct.split("boundary=").nth(1).unwrap().to_string();
    let sep = format!("--{boundary}");
    let body = &req.body;
    let find = |hay: &[u8], needle: &[u8], from: usize| {
        hay[from..]
            .windows(needle.len())
            .position(|w| w == needle)
            .map(|p| p + from)
    };
    let p1 = find(body, sep.as_bytes(), 0).unwrap() + sep.len();
    let p2 = find(body, sep.as_bytes(), p1).unwrap();
    let p3 = find(body, format!("\r\n{sep}--").as_bytes(), p2 + sep.len()).unwrap();
    let part = |a: usize, b: usize| -> Vec<u8> {
        let seg = &body[a..b];
        let h = seg.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
        let mut v = seg[h..].to_vec();
        if v.ends_with(b"\r\n") {
            v.truncate(v.len() - 2);
        }
        v
    };
    let meta: Value = serde_json::from_slice(&part(p1, p2)).unwrap();
    (meta, part(p2 + sep.len(), p3))
}

fn apply_meta(f: &mut File, meta: &Value) {
    if let Some(n) = meta.get("name").and_then(|x| x.as_str()) {
        f.name = n.into();
    }
    if let Some(p) = meta.get("parents").and_then(|x| x.as_array()) {
        f.parents = p
            .iter()
            .filter_map(|x| x.as_str().map(String::from))
            .collect();
    }
    if let Some(a) = meta.get("appProperties").and_then(|x| x.as_object()) {
        for (k, v) in a {
            f.app
                .insert(k.clone(), v.as_str().unwrap_or_default().into());
        }
    }
}

fn move_parents(f: &mut File, add: Option<&String>, remove: Option<&String>) {
    if let Some(r) = remove {
        let rs: Vec<&str> = r.split(',').collect();
        f.parents.retain(|p| !rs.contains(&p.as_str()));
    }
    if let Some(a) = add {
        f.parents.push(a.clone());
    }
}

fn handle(mut s: TcpStream, st: &Arc<Mutex<State>>, base: &str) {
    let Some(req) = read_req(&mut s) else { return };
    let mut g = st.lock().unwrap();
    g.calls.push(format!(
        "{} {}{}",
        req.method,
        req.path,
        req.query
            .get("uploadType")
            .map(|u| format!("?uploadType={u}"))
            .unwrap_or_default()
    ));
    if req.path == "/token" {
        drop(g);
        let body = String::from_utf8_lossy(&req.body).to_string();
        if body.contains("grant_type=authorization_code") {
            let ok = body.contains("code=good-code") && body.contains("code_verifier=");
            return if ok {
                json_ok(
                    &mut s,
                    json!({ "access_token": "tok", "refresh_token": "refresh-from-code", "expires_in": 3600 }),
                )
            } else {
                respond(&mut s, 400, &[], b"{}")
            };
        }
        return json_ok(&mut s, json!({ "access_token": "tok", "expires_in": 3600 }));
    }
    if g.expire_token_once {
        g.expire_token_once = false;
        drop(g);
        return respond(&mut s, 401, &[], b"{}");
    }
    let parts: Vec<&str> = req.path.trim_start_matches('/').split('/').collect();
    match (req.method.as_str(), parts.as_slice()) {
        ("GET", ["drive", "v3", "files"]) => {
            let q = req.query.get("q").cloned().unwrap_or_default();
            let files: Vec<Value> = g
                .files
                .iter()
                .filter(|(id, f)| matches(&q, id, f))
                .map(|(id, f)| meta_json(id, f))
                .collect();
            drop(g);
            json_ok(&mut s, json!({ "files": files }))
        }
        ("POST", ["drive", "v3", "files"]) => {
            let meta: Value = serde_json::from_slice(&req.body).unwrap();
            let id = g.id("fold");
            let mut f = File {
                name: String::new(),
                parents: vec![],
                app: HashMap::new(),
                data: vec![],
                folder: meta["mimeType"] == "application/vnd.google-apps.folder",
                trashed: false,
            };
            apply_meta(&mut f, &meta);
            g.files.insert(id.clone(), f);
            drop(g);
            json_ok(&mut s, json!({ "id": id }))
        }
        ("GET", ["drive", "v3", "files", id]) => {
            let Some(f) = g.files.get(*id).cloned() else {
                drop(g);
                return respond(&mut s, 404, &[], b"{}");
            };
            drop(g);
            if req.query.get("alt").map(String::as_str) == Some("media") {
                respond(&mut s, 200, &[], &f.data)
            } else {
                json_ok(&mut s, meta_json(id, &f))
            }
        }
        (m, ["upload", "drive", "v3", "files", rest @ ..])
            if req.query.get("uploadType").map(String::as_str) == Some("multipart") =>
        {
            let (meta, data) = multipart(&req);
            let id = match (m, rest) {
                ("POST", []) => {
                    let id = g.id("file");
                    g.files.insert(
                        id.clone(),
                        File {
                            name: String::new(),
                            parents: vec![],
                            app: HashMap::new(),
                            data: vec![],
                            folder: false,
                            trashed: false,
                        },
                    );
                    id
                }
                ("PATCH", [id]) if g.files.contains_key(*id) => id.to_string(),
                _ => {
                    drop(g);
                    return respond(&mut s, 404, &[], b"{}");
                }
            };
            let (add, remove) = (
                req.query.get("addParents").cloned(),
                req.query.get("removeParents").cloned(),
            );
            let f = g.files.get_mut(&id).unwrap();
            apply_meta(f, &meta);
            move_parents(f, add.as_ref(), remove.as_ref());
            f.data = data;
            let out = meta_json(&id, f);
            drop(g);
            json_ok(&mut s, out)
        }
        (m, ["upload", "drive", "v3", "files", rest @ ..])
            if req.query.get("uploadType").map(String::as_str) == Some("resumable") =>
        {
            let target = match (m, rest) {
                ("POST", []) => None,
                ("PATCH", [id]) => Some(id.to_string()),
                _ => return respond(&mut s, 404, &[], b"{}"),
            };
            let size = req
                .headers
                .get("x-upload-content-length")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            let sid = g.id("sess");
            let meta: Value = serde_json::from_slice(&req.body).unwrap_or(Value::Null);
            g.sessions.insert(
                sid.clone(),
                Session {
                    target,
                    meta,
                    size,
                    data: vec![],
                    done: None,
                    add: req.query.get("addParents").cloned(),
                    remove: req.query.get("removeParents").cloned(),
                },
            );
            drop(g);
            respond(
                &mut s,
                200,
                &[("Location", format!("{base}/upload/session/{sid}"))],
                b"",
            )
        }
        ("PUT", ["upload", "session", sid]) => {
            let Some(mut sess) = g.sessions.get(*sid).cloned() else {
                drop(g);
                return respond(&mut s, 404, &[], b"{}");
            };
            if let Some(id) = &sess.done {
                let f = g.files[id].clone();
                drop(g);
                return json_ok(&mut s, meta_json(id, &f));
            }
            let range = req
                .headers
                .get("content-range")
                .cloned()
                .unwrap_or_default();
            if !range.starts_with("bytes */") {
                let start: usize = range
                    .trim_start_matches("bytes ")
                    .split('-')
                    .next()
                    .and_then(|x| x.parse().ok())
                    .unwrap_or(0);
                if start == sess.data.len() {
                    let mut chunk = req.body.clone();
                    if let Some(limit) = g.drop_after_bytes {
                        if sess.data.len() + chunk.len() > limit {
                            chunk.truncate(limit.saturating_sub(sess.data.len()));
                            sess.data.extend_from_slice(&chunk);
                            g.drop_after_bytes = None;
                            g.sessions.insert(sid.to_string(), sess);
                            return; // connection dropped mid-upload: no reply
                        }
                    }
                    sess.data.extend_from_slice(&chunk);
                }
            }
            if sess.data.len() >= sess.size && sess.size > 0 {
                let id = match &sess.target {
                    Some(t) => t.clone(),
                    None => {
                        let id = g.id("file");
                        g.files.insert(
                            id.clone(),
                            File {
                                name: String::new(),
                                parents: vec![],
                                app: HashMap::new(),
                                data: vec![],
                                folder: false,
                                trashed: false,
                            },
                        );
                        id
                    }
                };
                let f = g.files.get_mut(&id).unwrap();
                apply_meta(f, &sess.meta);
                move_parents(f, sess.add.as_ref(), sess.remove.as_ref());
                f.data = sess.data.clone();
                let out = meta_json(&id, f);
                sess.done = Some(id);
                g.sessions.insert(sid.to_string(), sess);
                if g.lose_final_response {
                    g.lose_final_response = false;
                    return; // finished, but the answer is lost
                }
                drop(g);
                return json_ok(&mut s, out);
            }
            let have = sess.data.len();
            g.sessions.insert(sid.to_string(), sess);
            drop(g);
            if have == 0 {
                respond(&mut s, 308, &[], b"")
            } else {
                respond(
                    &mut s,
                    308,
                    &[("Range", format!("bytes=0-{}", have - 1))],
                    b"",
                )
            }
        }
        _ => {
            drop(g);
            respond(&mut s, 404, &[], b"{}")
        }
    }
}
