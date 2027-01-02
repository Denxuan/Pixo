use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use prost_reflect::DescriptorPool;

use super::bundle;
use super::error::ApiError;
use super::grpc_call::{self, GrpcOutcome};
use super::host;
use super::http_call::{self, HttpOutcome};
use super::model::{Auth, Document, Field, Globals, HttpRequest, SecretInput, SendPayload, timeout_ok};
use super::prepare::{self, PreparedGrpc, PreparedHttp};
use super::proto;
use super::secret::{self, SecretStore};
use super::store::Store;
use super::vars::Binding;

static NEXT_EXCHANGE: AtomicU64 = AtomicU64::new(1);

struct Inflight {
    id: u64,
    cancel: Option<tokio::sync::oneshot::Sender<()>>,
    outbound: Option<tokio::sync::mpsc::UnboundedSender<String>>,
}

struct Inner {
    store: Mutex<Store>,
    secrets: Mutex<Box<dyn SecretStore>>,
    runtime: tokio::runtime::Runtime,
    inflight: Mutex<Option<Inflight>>,
    pools: Mutex<HashMap<i64, Arc<DescriptorPool>>>,
    root: PathBuf,
    well_known: PathBuf,
}

pub struct App {
    inner: Arc<Inner>,
}

struct Finish(Arc<Inner>);

impl Drop for Finish {
    fn drop(&mut self) {
        *self.0.inflight.lock().unwrap_or_else(|error| error.into_inner()) = None;
    }
}

impl App {
    pub fn open(root: PathBuf, secrets: Box<dyn SecretStore>) -> Result<Self, ApiError> {
        let well_known = proto::install_well_known(&root)?;
        let store = Store::open(&root)?;
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .map_err(|_| ApiError::new("storage"))?;
        Ok(Self {
            inner: Arc::new(Inner {
                store: Mutex::new(store),
                secrets: Mutex::new(secrets),
                runtime,
                inflight: Mutex::new(None),
                pools: Mutex::new(HashMap::new()),
                root,
                well_known,
            }),
        })
    }

    pub fn status(&self) -> Result<serde_json::Value, ApiError> {
        let enabled = self.store().enabled()?;
        let keychain = self.secrets().available();
        Ok(serde_json::json!({ "enabled": enabled, "keychain": keychain }))
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<serde_json::Value, ApiError> {
        if !enabled {
            self.cancel_current();
        }
        self.store().set_enabled(enabled)?;
        host::emit("enabled", &enabled);
        self.status()
    }

    pub fn search(&self, query: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().search_requests(query)
    }

    pub fn collections(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let mut collections = self.store().collections()?;
        for collection in &mut collections {
            let id = collection["id"].as_i64().unwrap_or(0);
            if let Some(variables) = collection.get_mut("variables").and_then(|value| value.as_array_mut()) {
                self.fill_secrets(variables, "collection", id);
            }
        }
        Ok(serde_json::Value::Array(collections))
    }

    pub fn collection_save(&self, id: Option<i64>, name: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let id = self.store().save_collection(id, name.trim())?;
        Ok(serde_json::json!({ "id": id, "name": name.trim() }))
    }

    pub fn collection_delete(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let requests = self.store().collection_request_ids(id)?;
        let names = self.store().secret_variables("collection", id)?;
        for request in requests {
            self.forget(&secret::request_auth(request))?;
        }
        for name in names {
            self.forget(&secret::collection_var(id, &name))?;
        }
        self.store().delete_collection(id)?;
        Ok(serde_json::json!({}))
    }

    pub fn folder_save(&self, id: Option<i64>, collection_id: i64, parent_id: Option<i64>, name: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let id = self.store().save_folder(id, collection_id, parent_id, name.trim())?;
        Ok(serde_json::json!({ "id": id, "collectionId": collection_id, "parentId": parent_id, "name": name.trim() }))
    }

    pub fn folder_delete(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let requests = self.store().delete_folder(id)?;
        for request in requests {
            self.forget(&secret::request_auth(request))?;
        }
        Ok(serde_json::json!({}))
    }

    pub fn request_get(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let row = self.store().request(id)?;
        let auth_secret = self.secrets().get(&secret::request_auth(id))?.unwrap_or_default();
        Ok(serde_json::json!({
            "id": row.id,
            "collectionId": row.collection_id,
            "folderId": row.folder_id,
            "name": row.name,
            "document": row.document,
            "authSecret": auth_secret,
        }))
    }

    pub fn request_save(
        &self,
        id: Option<i64>,
        collection_id: i64,
        folder_id: Option<i64>,
        name: &str,
        document: Document,
        auth_secret: &str,
    ) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let needed = document_needs_secret(&document);
        if needed && !auth_secret.is_empty() && !self.secrets().available() {
            return Err(ApiError::new("keychain_unavailable"));
        }
        let saved = self.store().save_request(id, collection_id, folder_id, name.trim(), &document)?;
        self.write_auth_secret(Some(saved), auth_secret, needed)?;
        Ok(serde_json::json!({ "id": saved, "name": name.trim(), "collectionId": collection_id, "folderId": folder_id }))
    }

    pub fn request_delete(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.forget(&secret::request_auth(id))?;
        self.store().delete_request(id)?;
        Ok(serde_json::json!({}))
    }

    pub fn request_duplicate(&self, id: i64, name: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let row = self.store().request(id)?;
        let new_id = self.store().save_request(None, row.collection_id, row.folder_id, name.trim(), &row.document)?;
        if let Some(secret) = self.secrets().get(&secret::request_auth(id))? {
            self.secrets().set(&secret::request_auth(new_id), &secret)?;
        }
        Ok(serde_json::json!({ "id": new_id, "name": name.trim() }))
    }

    pub fn reorder(&self, kind: &str, collection_id: Option<i64>, parent_id: Option<i64>, ids: &[i64]) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().reorder(kind, collection_id, parent_id, ids)?;
        Ok(serde_json::json!({}))
    }

    pub fn environments(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let mut value = self.store().environments()?;
        if let Some(environments) = value.get_mut("environments").and_then(|item| item.as_array_mut()) {
            for environment in environments {
                let id = environment["id"].as_i64().unwrap_or(0);
                if let Some(variables) = environment.get_mut("variables").and_then(|item| item.as_array_mut()) {
                    self.fill_secrets(variables, "environment", id);
                }
            }
        }
        Ok(value)
    }

    pub fn environment_save(&self, id: Option<i64>, name: &str, base_url: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let id = self.store().save_environment(id, name.trim(), base_url.trim())?;
        Ok(serde_json::json!({ "id": id, "name": name.trim(), "baseUrl": base_url.trim() }))
    }

    pub fn environment_delete(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        for name in self.store().secret_variables("environment", id)? {
            self.forget(&secret::env_var(id, &name))?;
        }
        self.store().delete_environment(id)?;
        Ok(serde_json::json!({}))
    }

    pub fn environment_activate(&self, id: Option<i64>) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().activate_environment(id)?;
        Ok(serde_json::json!({ "id": id }))
    }

    pub fn globals_get(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let globals = self.store().globals()?;
        let mut value = serde_json::to_value(&globals).map_err(|_| ApiError::invalid())?;
        let secret = self.secrets().get(&secret::global_auth())?.unwrap_or_default();
        value["authSecret"] = serde_json::json!(secret);
        let rows = self.store().variables("global", 0)?;
        let mut variables = rows
            .iter()
            .map(|row| {
                serde_json::json!({
                    "name": row.name,
                    "secret": row.secret,
                    "value": if row.secret { String::new() } else { row.value.clone() },
                })
            })
            .collect::<Vec<_>>();
        self.fill_secrets(&mut variables, "global", 0);
        value["variables"] = serde_json::json!(variables);
        Ok(value)
    }

    pub fn globals_save(&self, payload: &serde_json::Value) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let globals: Globals = serde_json::from_value(payload.clone()).map_err(|_| ApiError::invalid())?;
        validate_globals(&globals)?;
        let secret = payload.get("authSecret").and_then(|value| value.as_str()).unwrap_or("");
        if secret.len() > super::model::SECRET_MAX {
            return Err(ApiError::invalid());
        }
        let account = secret::global_auth();
        if globals.auth.needs_secret() && !secret.is_empty() {
            if !self.secrets().available() {
                return Err(ApiError::new("keychain_unavailable"));
            }
            self.secrets().set(&account, secret)?;
        } else {
            self.forget(&account)?;
        }
        self.store().save_globals(&globals)?;
        Ok(serde_json::json!({}))
    }

    pub fn variable_save(&self, scope: &str, owner: i64, name: &str, value: &str, secret: bool) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let account = variable_account(scope, owner, name)?;
        if secret {
            if value.is_empty() {
                self.forget(&account)?;
            } else if !self.secrets().available() {
                return Err(ApiError::new("keychain_unavailable"));
            } else {
                self.secrets().set(&account, value)?;
            }
        } else {
            self.forget(&account)?;
        }
        self.store().save_variable(scope, owner, name, value, secret)?;
        Ok(serde_json::json!({ "name": name, "secret": secret }))
    }

    pub fn variable_delete(&self, scope: &str, owner: i64, name: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let account = variable_account(scope, owner, name)?;
        let secret = self.store().delete_variable(scope, owner, name)?;
        if secret {
            self.forget(&account)?;
        }
        Ok(serde_json::json!({}))
    }

    pub fn exchange_send(&self, payload: SendPayload) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let plan = self.plan(&payload)?;
        let (exchange_id, cancel, outbound) = self.begin()?;
        let _finish = Finish(Arc::clone(&self.inner));
        host::event(payload.events, &serde_json::json!({ "kind": "started", "exchangeId": exchange_id }));
        let ca = self.ca_bytes()?;
        let runtime = &self.inner.runtime;
        match plan {
            Plan::Http { prepared, redacted, title } => {
                drop(outbound);
                let result = runtime.block_on(http_call::execute(prepared, payload.events, payload.output, ca, cancel));
                self.finish_http(result, redacted, &title, payload.events)
            }
            Plan::Sse { prepared, redacted, title } => {
                drop(outbound);
                let result = runtime.block_on(super::sse::execute(prepared, payload.events, ca, cancel));
                self.finish_http(result, redacted, &title, payload.events)
            }
            Plan::WebSocket { prepared, redacted, title } => {
                let result = runtime.block_on(super::ws_call::execute(prepared, ca, payload.events, outbound, cancel));
                self.finish_http(result, redacted, &title, payload.events)
            }
            Plan::SocketIo { prepared, namespace, redacted, title } => {
                let result = runtime.block_on(super::socketio::execute(prepared, namespace, ca, payload.events, outbound, cancel));
                self.finish_http(result, redacted, &title, payload.events)
            }
            Plan::Grpc { prepared, redacted, title, output, request, server } => {
                drop(outbound);
                let result = runtime.block_on(grpc_call::execute(prepared, output, request, server, payload.events, ca, cancel));
                self.finish_grpc(result, redacted, &title, payload.events)
            }
        }
    }

    pub fn exchange_frame(&self, id: u64, text: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        if text.is_empty() || text.len() > 64 * 1024 {
            return Err(ApiError::invalid());
        }
        let slot = self.inner.inflight.lock().unwrap_or_else(|error| error.into_inner());
        let Some(item) = slot.as_ref() else { return Err(ApiError::new("not_found")) };
        if item.id != id {
            return Err(ApiError::new("not_found"));
        }
        let Some(sender) = item.outbound.as_ref() else { return Err(ApiError::new("not_found")) };
        sender.send(text.to_string()).map_err(|_| ApiError::new("not_found"))?;
        Ok(serde_json::json!({}))
    }

    pub fn exchange_cancel(&self, id: u64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let mut slot = self.inner.inflight.lock().unwrap_or_else(|error| error.into_inner());
        let Some(item) = slot.as_mut() else { return Err(ApiError::new("not_found")) };
        if item.id != id {
            return Err(ApiError::new("not_found"));
        }
        if let Some(sender) = item.cancel.take() {
            let _ = sender.send(());
        }
        Ok(serde_json::json!({}))
    }

    pub fn scope_auth(&self, collection: i64, folder: Option<i64>, value: &serde_json::Value) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().save_scope_auth(collection, folder, value)?;
        Ok(serde_json::Value::Null)
    }

    pub fn spec_read(&self, url: &str, title: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        if url.is_empty() {
            let Some(path) = host::pick_file(title)? else { return Ok(serde_json::Value::Null) };
            return super::spec::read_file(Path::new(&path));
        }
        self.inner.runtime.block_on(super::spec::download(url))
    }

    pub fn spec_import(&self, value: &serde_json::Value) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().import_spec(value)
    }

    pub fn history_body(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        use std::io::Read;
        self.ensure()?;
        let store = self.store();
        let path = match store.body_file(id) {
            Ok(path) => path,
            Err(error) if error.code == "not_found" => return Ok(serde_json::Value::Null),
            Err(error) => return Err(error),
        };
        let mut data = Vec::new();
        std::fs::File::open(path).and_then(|f| f.take(super::model::MAX_PREVIEW as u64 + 1).read_to_end(&mut data))
            .map_err(|_| ApiError::new("storage"))?;
        let truncated = data.len() > super::model::MAX_PREVIEW;
        data.truncate(super::model::MAX_PREVIEW);
        Ok(serde_json::json!({"text": String::from_utf8_lossy(&data), "truncated": truncated}))
    }

    pub fn history(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        Ok(serde_json::Value::Array(self.store().history()?))
    }

    pub fn history_delete(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().delete_history(id)?;
        Ok(serde_json::json!({}))
    }

    pub fn history_clear(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().clear_history()?;
        Ok(serde_json::json!({}))
    }

    pub fn proto_import(&self, title: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let Some(path) = host::pick_directory(title)? else {
            return Ok(serde_json::json!({ "path": null }));
        };
        self.import_proto_dir(Path::new(&path))
    }

    pub fn import_proto_dir(&self, path: &Path) -> Result<serde_json::Value, ApiError> {
        let name = path.file_name().and_then(|name| name.to_str()).unwrap_or("proto");
        let id = self.store().save_proto_set(name)?;
        let dest = self.inner.root.join("protos").join(id.to_string());
        if let Err(error) = proto::import_tree(path, &dest) {
            let _ = std::fs::remove_dir_all(&dest);
            let _ = self.store().delete_proto_set(id);
            return Err(error);
        }
        Ok(serde_json::json!({ "id": id, "name": name }))
    }

    pub fn proto_sets(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        Ok(serde_json::Value::Array(self.store().proto_sets()?))
    }

    pub fn proto_delete(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        self.store().delete_proto_set(id)?;
        let _ = std::fs::remove_dir_all(self.inner.root.join("protos").join(id.to_string()));
        self.inner.pools.lock().unwrap_or_else(|error| error.into_inner()).remove(&id);
        Ok(serde_json::json!({}))
    }

    pub fn proto_methods(&self, id: i64) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let pool = self.pool_for(id)?;
        Ok(serde_json::Value::Array(proto::methods(&pool)))
    }

    pub fn export_collection(&self, id: i64, title: &str, file_name: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let value = bundle::export_collection(&self.store(), id)?;
        let Some(path) = host::save_file(title, file_name)? else {
            return Ok(serde_json::json!({ "path": null }));
        };
        let text = serde_json::to_string_pretty(&value).map_err(|_| ApiError::new("storage"))?;
        std::fs::write(&path, text).map_err(|_| ApiError::new("storage"))?;
        Ok(serde_json::json!({ "path": path }))
    }

    pub fn import_collection(&self, title: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let Some(path) = host::pick_file(title)? else {
            return Ok(serde_json::json!({ "path": null }));
        };
        let text = std::fs::read_to_string(&path).map_err(|_| ApiError::new("import_invalid"))?;
        let value = serde_json::from_str(&text).map_err(|_| ApiError::new("import_invalid"))?;
        let id = bundle::import_collection(&self.store(), &value, &self.inner.root)?;
        Ok(serde_json::json!({ "id": id, "path": path }))
    }

    pub fn pick_file(&self, title: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        Ok(serde_json::json!({ "path": host::pick_file(title)? }))
    }

    pub fn save_body(&self, id: i64, title: &str, file_name: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let source = self.store().body_file(id)?;
        let Some(path) = host::save_file(title, file_name)? else {
            return Ok(serde_json::json!({ "path": null }));
        };
        std::fs::copy(source, &path).map_err(|_| ApiError::new("storage"))?;
        Ok(serde_json::json!({ "path": path }))
    }

    pub fn settings_get(&self) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        let store = self.store();
        Ok(serde_json::json!({
            "timeoutSeconds": store.timeout_seconds()?,
            "followRedirects": store.follow_redirects()?,
            "globalVariableNames": store.variables("global", 0)?.into_iter().map(|v| v.name).collect::<Vec<_>>(),
            "hasCa": self.inner.root.join("ca.pem").is_file(),
            "dbPath": store.db_path(),
        }))
    }

    pub fn settings_set(&self, timeout: Option<u64>, follow: Option<bool>, ca: Option<&str>, title: &str) -> Result<serde_json::Value, ApiError> {
        self.ensure()?;
        if let Some(timeout) = timeout {
            if !timeout_ok(timeout) {
                return Err(ApiError::invalid());
            }
            self.store().set_timeout(timeout)?;
        }
        if let Some(follow) = follow {
            self.store().set_follow(follow)?;
        }
        match ca {
            Some("pick") => {
                let Some(path) = host::pick_file(title)? else {
                    return self.settings_get();
                };
                let bytes = std::fs::read(&path).map_err(|_| ApiError::new("ca_invalid"))?;
                if bytes.len() as u64 > super::model::MAX_CA || !pem_ok(&bytes) {
                    return Err(ApiError::new("ca_invalid"));
                }
                std::fs::write(self.inner.root.join("ca.pem"), bytes).map_err(|_| ApiError::new("storage"))?;
            }
            Some("clear") => {
                let _ = std::fs::remove_file(self.inner.root.join("ca.pem"));
            }
            Some(_) => return Err(ApiError::invalid()),
            None => {}
        }
        self.settings_get()
    }

    pub fn is_busy(&self) -> bool {
        self.inner.inflight.lock().unwrap_or_else(|error| error.into_inner()).is_some()
    }

    fn plan(&self, payload: &SendPayload) -> Result<Plan, ApiError> {
        let collection_id = if payload.collection_id.is_some() {
            payload.collection_id
        } else if let Some(id) = payload.request_id {
            Some(self.store().request(id)?.collection_id)
        } else {
            None
        };
        let vars = self.bindings(collection_id, &payload.secrets)?;
        let auth_secret = self.auth_secret(payload.request_id, &payload.secrets)?;
        let title = if payload.title.trim().is_empty() {
            payload.request_id.and_then(|id| self.store().request(id).ok()).map(|row| row.name).unwrap_or_else(|| "request".to_string())
        } else {
            payload.title.trim().to_string()
        };
        match payload.document.protocol.as_str() {
            "http" | "sse" => {
                let protocol = payload.document.protocol.clone();
                let mut http = payload.document.http.clone().ok_or_else(ApiError::invalid)?;
                let base_url = self.store().active_base_url()?;
                let auth_secret = self.apply_globals(&mut http, &vars, &base_url, &auth_secret)?;
                let (mut prepared, mut redacted_http) = prepare::prepare_http(&http, &vars, &auth_secret, &base_url)?;
                if protocol == "sse" && !prepared.headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("accept")) {
                    prepared.headers.push(("Accept".to_string(), "text/event-stream".to_string()));
                    redacted_http.headers.push(Field {
                        name: "Accept".to_string(),
                        value: "text/event-stream".to_string(),
                        ..Field::default()
                    });
                }
                if let Some(content_type) = http_call::content_type_for(&http) {
                    prepared.headers.push(("content-type".to_string(), content_type));
                }
                let redacted = Document { protocol: protocol.clone(), http: Some(redacted_http), grpc: None };
                if protocol == "sse" {
                    Ok(Plan::Sse { prepared, redacted, title })
                } else {
                    Ok(Plan::Http { prepared, redacted, title })
                }
            }
            "websocket" => {
                let mut http = payload.document.http.clone().ok_or_else(ApiError::invalid)?;
                let base_url = self.store().active_base_url()?;
                let auth_secret = self.apply_globals(&mut http, &vars, &base_url, &auth_secret)?;
                let (prepared, redacted_http) = prepare::prepare_websocket(&http, &vars, &auth_secret, &base_url)?;
                let redacted = Document { protocol: "websocket".to_string(), http: Some(redacted_http), grpc: None };
                Ok(Plan::WebSocket { prepared, redacted, title })
            }
            "socketio" => {
                let mut http = payload.document.http.clone().ok_or_else(ApiError::invalid)?;
                let base_url = self.store().active_base_url()?;
                let auth_secret = self.apply_globals(&mut http, &vars, &base_url, &auth_secret)?;
                let (prepared, redacted_http, namespace) = prepare::prepare_socketio(&http, &vars, &auth_secret, &base_url)?;
                let redacted = Document { protocol: "socketio".to_string(), http: Some(redacted_http), grpc: None };
                Ok(Plan::SocketIo { prepared, namespace, redacted, title })
            }
            "grpc" => {
                let grpc = payload.document.grpc.clone().ok_or_else(ApiError::invalid)?;
                let auth_secret = super::vars::auth_value(auth_secret, &vars)?;
                let (prepared, redacted_grpc) = prepare::prepare_grpc(&grpc, &vars, &auth_secret)?;
                let pool = self.pool_for(prepared.proto_set_id)?;
                let method = proto::find_method(&pool, &prepared.service, &prepared.method).map_err(|_| ApiError::invalid())?;
                let server = proto::kind(&method) == "server";
                let request = proto::encode_request(&method, &prepared.json)?;
                let redacted = Document { protocol: "grpc".to_string(), http: None, grpc: Some(redacted_grpc) };
                Ok(Plan::Grpc {
                    prepared,
                    redacted,
                    title,
                    output: method.output(),
                    request,
                    server,
                })
            }
            _ => Err(ApiError::invalid()),
        }
    }

    fn finish_http(&self, result: Result<HttpOutcome, ApiError>, redacted: Document, title: &str, events: u64) -> Result<serde_json::Value, ApiError> {
        match result {
            Ok(outcome) => {
                let summary = serde_json::json!({
                    "status": outcome.status,
                    "reason": outcome.reason,
                    "timeMs": outcome.time_ms,
                    "size": outcome.size,
                    "finalUrl": outcome.final_url,
                    "redirects": outcome.redirects,
                    "truncated": outcome.truncated,
                    "bodyKind": outcome.body_kind,
                    "contentType": outcome.content_type,
                    "headers": http_call::history_headers(&outcome.headers),
                });
                let extracting = redacted.http.as_ref().is_some_and(|http| !http.extractions.is_empty());
                let mut history_request = redacted.clone();
                let mut history_summary = summary.clone();
                if let Some(http) = &mut history_request.http {
                    history_summary["finalUrl"] = serde_json::json!(http.url);
                    if extracting {
                        http.body = super::model::Body::None;
                        http.example = None;
                        history_summary["headers"] = serde_json::json!([]);
                    }
                }
                let history_id = self.store().insert_history(&redacted.protocol, title,
                    &serde_json::to_string(&history_request).map_err(|_| ApiError::invalid())?,
                    &history_summary.to_string(), None, (!extracting).then_some(outcome.body.as_slice()))?;
                host::event(events, &serde_json::json!({ "kind": "done", "timeMs": outcome.time_ms, "size": outcome.size, "truncated": outcome.truncated, "bodyKind": outcome.body_kind }));
                let mut value = summary;
                if !extracting { value["historyId"] = serde_json::json!(history_id); }
                value["protocol"] = serde_json::json!(redacted.protocol);
                value["headers"] = serde_json::json!(outcome.headers);
                value["bodyPreview"] = serde_json::json!(http_call::preview(&outcome.body, &outcome.body_kind));
                value["request"] = serde_json::to_value(&redacted).unwrap_or(serde_json::Value::Null);
                Ok(value)
            }
            Err(error) => {
                self.record_failure(&redacted.protocol, title, &redacted, &error);
                host::event(events, &serde_json::json!({ "kind": "error", "code": error.code, "params": error.params }));
                Err(error)
            }
        }
    }

    fn finish_grpc(&self, result: Result<GrpcOutcome, ApiError>, redacted: Document, title: &str, events: u64) -> Result<serde_json::Value, ApiError> {
        match result {
            Ok(outcome) => {
                let body = serde_json::to_vec(&outcome.messages).unwrap_or_default();
                let error = if outcome.status == 0 { None } else { Some("grpc_status") };
                let summary = serde_json::json!({
                    "grpcStatus": outcome.status,
                    "grpcMessage": outcome.message,
                    "timeMs": outcome.time_ms,
                    "messages": outcome.messages.len(),
                    "truncated": outcome.truncated,
                });
                let history_id = self.store().insert_history("grpc", title, &serde_json::to_string(&redacted).unwrap_or_else(|_| "{}".to_string()), &summary.to_string(), error, Some(&body))?;
                host::event(events, &serde_json::json!({ "kind": "done", "timeMs": outcome.time_ms, "messages": outcome.messages.len(), "truncated": outcome.truncated }));
                if outcome.status != 0 {
                    return Err(ApiError::with("grpc_status", serde_json::json!({ "status": outcome.status, "message": outcome.message })));
                }
                Ok(serde_json::json!({
                    "protocol": "grpc",
                    "historyId": history_id,
                    "grpcStatus": outcome.status,
                    "grpcMessage": outcome.message,
                    "timeMs": outcome.time_ms,
                    "messages": outcome.messages.len(),
                    "truncated": outcome.truncated,
                    "preview": grpc_call::preview(&outcome.messages),
                    "request": redacted,
                }))
            }
            Err(error) => {
                self.record_failure("grpc", title, &redacted, &error);
                host::event(events, &serde_json::json!({ "kind": "error", "code": error.code, "params": error.params }));
                Err(error)
            }
        }
    }

    fn record_failure(&self, protocol: &str, title: &str, redacted: &Document, error: &ApiError) {
        let mut redacted = redacted.clone();
        if let Some(http) = redacted.http.as_mut().filter(|h| !h.extractions.is_empty()) {
            http.body = super::model::Body::None;
            http.example = None;
        }
        let request = serde_json::to_string(&redacted).unwrap_or_else(|_| "{}".to_string());
        let summary = serde_json::json!({ "code": error.code, "params": error.params }).to_string();
        let _ = self.store().insert_history(protocol, title, &request, &summary, Some(error.code), None);
    }

    fn apply_globals(&self, http: &mut HttpRequest, vars: &BTreeMap<String, Binding>, base_url: &str, request_secret: &str) -> Result<String, ApiError> {
        let mut globals = self.store().globals()?;
        if matches!(http.auth, Auth::Disabled) {
            globals.headers.retain(|field| !field.name.eq_ignore_ascii_case("authorization"));
        }
        let global_secret = if matches!(http.auth, Auth::None) && globals.auth.needs_secret() {
            self.secrets().get(&secret::global_auth())?.unwrap_or_default()
        } else {
            String::new()
        };
        let raw = super::vars::apply(&http.url, vars, false)?;
        let absolute = prepare::join_base(base_url, &raw).unwrap_or(raw);
        let secret = prepare::merge_globals(http, &globals, request_secret, &global_secret, &absolute);
        if http.auth.needs_secret() { super::vars::auth_value(secret, vars) } else { Ok(String::new()) }
    }

    fn bindings(&self, collection_id: Option<i64>, secrets: &SecretInput) -> Result<BTreeMap<String, Binding>, ApiError> {
        let mut map = BTreeMap::new();
        self.load_scope("global", 0, &mut map)?;
        if let Some(id) = collection_id {
            self.load_scope("collection", id, &mut map)?;
        }
        let environment_id = self.store().active_environment()?;
        if let Some(id) = environment_id {
            self.load_scope("environment", id, &mut map)?;
        }
        for (name, value) in &secrets.variables {
            if let Some(binding) = map.get_mut(name) {
                binding.value = value.clone();
            }
        }
        Ok(map)
    }

    fn load_scope(&self, scope: &str, owner: i64, into: &mut BTreeMap<String, Binding>) -> Result<(), ApiError> {
        for row in self.store().variables(scope, owner)? {
            let value = if row.secret {
                let account = variable_account(scope, owner, &row.name)?;
                self.secrets().get(&account)?.unwrap_or_default()
            } else {
                row.value
            };
            into.insert(row.name, Binding { value, secret: row.secret });
        }
        Ok(())
    }

    fn auth_secret(&self, request_id: Option<i64>, secrets: &SecretInput) -> Result<String, ApiError> {
        if let Some(auth) = &secrets.auth {
            return Ok(auth.clone());
        }
        if let Some(id) = request_id {
            return Ok(self.secrets().get(&secret::request_auth(id))?.unwrap_or_default());
        }
        Ok(String::new())
    }

    fn write_auth_secret(&self, id: Option<i64>, secret: &str, needed: bool) -> Result<(), ApiError> {
        let Some(id) = id else { return Ok(()) };
        let account = secret::request_auth(id);
        if !needed || secret.is_empty() {
            return self.forget(&account);
        }
        if !self.secrets().available() {
            return Err(ApiError::new("keychain_unavailable"));
        }
        self.secrets().set(&account, secret)
    }

    fn fill_secrets(&self, variables: &mut [serde_json::Value], scope: &str, owner: i64) {
        for variable in variables {
            if variable.get("secret").and_then(|item| item.as_bool()) != Some(true) {
                continue;
            }
            let Some(name) = variable.get("name").and_then(|item| item.as_str()) else { continue };
            let Ok(account) = variable_account(scope, owner, name) else { continue };
            if let Ok(Some(value)) = self.secrets().get(&account) {
                variable["value"] = serde_json::Value::String(value);
            }
        }
    }

    fn pool_for(&self, id: i64) -> Result<Arc<DescriptorPool>, ApiError> {
        if self.store().proto_name(id).is_err() {
            return Err(ApiError::new("proto_missing"));
        }
        if let Some(pool) = self.inner.pools.lock().unwrap_or_else(|error| error.into_inner()).get(&id).cloned() {
            return Ok(pool);
        }
        let dir = self.inner.root.join("protos").join(id.to_string());
        let mut files = Vec::new();
        list_proto(&dir, &mut files)?;
        if files.is_empty() {
            return Err(ApiError::new("proto_missing"));
        }
        let pool = Arc::new(proto::compile(&files, &[self.inner.well_known.clone(), dir])?);
        self.inner.pools.lock().unwrap_or_else(|error| error.into_inner()).insert(id, Arc::clone(&pool));
        Ok(pool)
    }

    fn ca_bytes(&self) -> Result<Option<Vec<u8>>, ApiError> {
        let path = self.inner.root.join("ca.pem");
        if !path.is_file() {
            return Ok(None);
        }
        std::fs::read(path).map(Some).map_err(|_| ApiError::new("storage"))
    }

    fn begin(&self) -> Result<(u64, tokio::sync::oneshot::Receiver<()>, tokio::sync::mpsc::UnboundedReceiver<String>), ApiError> {
        let mut slot = self.inner.inflight.lock().unwrap_or_else(|error| error.into_inner());
        if slot.is_some() {
            return Err(ApiError::new("busy"));
        }
        let id = NEXT_EXCHANGE.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let (outbound, incoming) = tokio::sync::mpsc::unbounded_channel();
        *slot = Some(Inflight { id, cancel: Some(sender), outbound: Some(outbound) });
        Ok((id, receiver, incoming))
    }

    fn cancel_current(&self) {
        let mut slot = self.inner.inflight.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(item) = slot.as_mut() {
            if let Some(sender) = item.cancel.take() {
                let _ = sender.send(());
            }
        }
    }

    fn ensure(&self) -> Result<(), ApiError> {
        if self.store().enabled()? { Ok(()) } else { Err(ApiError::new("disabled")) }
    }

    fn forget(&self, account: &str) -> Result<(), ApiError> {
        let secrets = self.secrets();
        if !secrets.available() {
            return Ok(());
        }
        secrets.delete(account)
    }

    fn store(&self) -> std::sync::MutexGuard<'_, Store> {
        self.inner.store.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn secrets(&self) -> std::sync::MutexGuard<'_, Box<dyn SecretStore>> {
        self.inner.secrets.lock().unwrap_or_else(|error| error.into_inner())
    }
}

enum Plan {
    Http {
        prepared: PreparedHttp,
        redacted: Document,
        title: String,
    },
    Sse {
        prepared: PreparedHttp,
        redacted: Document,
        title: String,
    },
    WebSocket {
        prepared: PreparedHttp,
        redacted: Document,
        title: String,
    },
    SocketIo {
        prepared: PreparedHttp,
        namespace: String,
        redacted: Document,
        title: String,
    },
    Grpc {
        prepared: PreparedGrpc,
        redacted: Document,
        title: String,
        output: prost_reflect::MessageDescriptor,
        request: Vec<u8>,
        server: bool,
    },
}

fn document_needs_secret(document: &Document) -> bool {
    match document.protocol.as_str() {
        "http" | "sse" | "websocket" | "socketio" => document.http.as_ref().is_some_and(|http| http.auth.needs_secret()),
        "grpc" => document.grpc.as_ref().is_some_and(|grpc| grpc.auth.needs_secret()),
        _ => false,
    }
}

fn variable_account(scope: &str, owner: i64, name: &str) -> Result<String, ApiError> {
    match scope {
        "collection" => Ok(secret::collection_var(owner, name)),
        "environment" => Ok(secret::env_var(owner, name)),
        "global" if owner == 0 => Ok(secret::global_var(name)),
        _ => Err(ApiError::invalid()),
    }
}

fn validate_globals(globals: &Globals) -> Result<(), ApiError> {
    super::check::check_headers(&globals.headers)?;
    super::check::check_pairs(&globals.query, false)?;
    super::check::check_pairs(&globals.body, false)?;
    super::check::check_pairs(&globals.cookies, false)?;
    cookie_text_ok(&globals.cookies)?;
    if globals.jar.len() > 200 || globals.pre_script.len() > 64 * 1024 || globals.post_script.len() > 64 * 1024 {
        return Err(ApiError::invalid());
    }
    for cookie in &globals.jar {
        if cookie.name.len() > super::model::MAX_HEADER_NAME
            || cookie.value.len() > super::model::MAX_HEADER_VALUE
            || cookie.domain.len() > 253
            || cookie.path.len() > 512
        {
            return Err(ApiError::invalid());
        }
        if cookie.name.contains(';') || cookie.name.contains('=') || cookie.value.contains(';') || cookie.domain.chars().any(char::is_whitespace) {
            return Err(ApiError::invalid());
        }
    }
    match &globals.auth {
        Auth::Basic { username } if username.len() > super::model::MAX_NAME => Err(ApiError::invalid()),
        Auth::Apikey { location, name } if (location != "header" && location != "query") || name.len() > super::model::MAX_HEADER_NAME => Err(ApiError::invalid()),
        _ => Ok(()),
    }
}

fn cookie_text_ok(fields: &[super::model::Field]) -> Result<(), ApiError> {
    for field in fields {
        if !field.enabled || field.name.is_empty() {
            continue;
        }
        if field.name.contains(';') || field.name.contains('=') || field.value.contains(';') {
            return Err(ApiError::invalid());
        }
    }
    Ok(())
}

fn list_proto(dir: &Path, files: &mut Vec<PathBuf>) -> Result<(), ApiError> {
    if !dir.is_dir() {
        return Ok(());
    }
    for entry in std::fs::read_dir(dir).map_err(|_| ApiError::new("storage"))? {
        let entry = entry.map_err(|_| ApiError::new("storage"))?;
        let path = entry.path();
        if path.is_dir() {
            list_proto(&path, files)?;
        } else if path.extension().and_then(|ext| ext.to_str()) == Some("proto") {
            files.push(path);
        }
    }
    Ok(())
}

fn pem_ok(bytes: &[u8]) -> bool {
    let mut cursor = std::io::Cursor::new(bytes);
    rustls_pemfile::certs(&mut cursor).next().is_some_and(|item| item.is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Auth, Body, HttpRequest};
    use crate::secret::MemoryStore;
    use std::time::Duration;

    fn scratch_app() -> (PathBuf, App) {
        use std::sync::atomic::{AtomicUsize, Ordering};

        static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
        let path = loop {
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("pixo-api-app-{}-{id}", std::process::id()));
            match std::fs::create_dir(&path) {
                Ok(()) => break path,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("cannot create test directory {path:?}: {error}"),
            }
        };
        let app = App::open(path.clone(), Box::new(MemoryStore::new())).unwrap();
        (path, app)
    }

    fn http_payload(url: &str) -> SendPayload {
        SendPayload {
            events: 0,
            output: 0,
            request_id: None,
            collection_id: None,
            document: Document {
                protocol: "http".to_string(),
                http: Some(HttpRequest {
                    extractions: Vec::new(),
                    method: "GET".to_string(),
                    url: url.to_string(),
                    query: Vec::new(),
                    headers: Vec::new(),
                    path: Vec::new(),
                    cookies: Vec::new(),
                    body: Body::None,
                    auth: Auth::None,
                    timeout_seconds: 2,
                    follow_redirects: true,
                    insecure_tls: false,
                    description: String::new(),
                    status: "developing".to_string(),
                    example: None,
                    pre_script: String::new(),
                    post_script: String::new(),
                }),
                grpc: None,
            },
            secrets: SecretInput::default(),
            title: "probe".to_string(),
        }
    }

    #[test]
    fn bearer_references_use_secret_variables_and_do_not_enter_the_history() {
        let (dir, app) = scratch_app();
        let id = app.store().save_collection(None,"Local").unwrap();
        app.variable_save("collection",id,"token","local-value",true).unwrap();
        let mut payload = http_payload("https://example.org/session");
        payload.collection_id = Some(id);
        payload.secrets.auth = Some("{{token}}".into());
        let request = payload.document.http.as_mut().unwrap();
        request.auth = Auth::Bearer;
        request.body = Body::Json { text: "private-login".into() };
        request.extractions.push(super::super::model::Extraction {
            path: "$.token".into(), name: "token".into(), scope: "collection".into()
        });
        let Plan::Http {prepared,redacted,..} = app.plan(&payload).unwrap() else { panic!() };
        assert!(prepared.headers.iter().any(|(_,v)| v == "Bearer local-value"));
        let result = HttpOutcome {
            status:200,reason:"OK".into(),headers:vec![],final_url:prepared.url,redirects:0,
            time_ms:2,size:12,truncated:false,body:b"new-secret".to_vec(),body_kind:"text".into(),content_type:"text/plain".into()
        };
        app.finish_http(Ok(result),redacted,"Login",0).unwrap();
        let rows = app.history().unwrap();
        assert!(!rows.to_string().contains("private-login"));
        assert!(!rows.to_string().contains("local-value"));
        assert!(app.history_body(rows[0]["id"].as_i64().unwrap()).unwrap().is_null());
        drop(app);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn disabled_send_is_rejected() {
        let (dir, app) = scratch_app();
        app.set_enabled(false).unwrap();
        let error = app.exchange_send(http_payload("https://example.com")).unwrap_err();
        assert_eq!(error.code, "disabled");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn second_send_is_busy_until_cancel() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                std::thread::sleep(Duration::from_secs(2));
            }
        });
        let (dir, app) = scratch_app();
        let app_send = App { inner: Arc::clone(&app.inner) };
        let url = format!("http://{addr}/");
        let worker = std::thread::spawn(move || app_send.exchange_send(http_payload(&url)));
        for _ in 0..50 {
            if app.is_busy() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(app.is_busy());
        let error = app.exchange_send(http_payload("http://127.0.0.1:1/")).unwrap_err();
        assert_eq!(error.code, "busy");
        let id = app.inner.inflight.lock().unwrap().as_ref().unwrap().id;
        app.exchange_cancel(id).unwrap();
        let _ = worker.join();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn send_records_history() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = std::io::Read::read(&mut stream, &mut buf);
            let body = b"{\"ok\":true}";
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = std::io::Write::write_all(&mut stream, response.as_bytes());
            let _ = std::io::Write::write_all(&mut stream, body);
        });
        let (dir, app) = scratch_app();
        let summary = app.exchange_send(http_payload(&format!("http://{addr}/users"))).unwrap();
        assert_eq!(summary["status"], 200);
        let history = app.history().unwrap();
        assert_eq!(history.as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn send_with_an_active_environment_returns() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = std::io::Read::read(&mut stream, &mut buf);
            let body = b"ok";
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = std::io::Write::write_all(&mut stream, response.as_bytes());
            let _ = std::io::Write::write_all(&mut stream, body);
        });
        let (dir, app) = scratch_app();
        let id = app.environment_save(None, "dev", &format!("http://{addr}")).unwrap()["id"].as_i64().unwrap();
        app.environment_activate(Some(id)).unwrap();
        let summary = app.exchange_send(http_payload("/users")).unwrap();
        assert_eq!(summary["status"], 200);
        assert!(summary["finalUrl"].as_str().unwrap().contains("/users"));
        assert!(summary["request"]["http"]["url"].as_str().unwrap().contains("/users"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
