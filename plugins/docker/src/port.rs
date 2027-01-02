use serde_json::Value;
use std::sync::Arc;

// Clones share one endpoint. Close only after the last sender finishes.
struct Endpoint(u64);

impl Drop for Endpoint {
    fn drop(&mut self) {
        if self.0 != 0 {
            crate::host::stream(self.0, 2, &[]);
        }
    }
}

#[derive(Clone)]
pub struct JsonPort {
    endpoint: Arc<Endpoint>,
}

impl JsonPort {
    pub fn new(id: u64) -> Self {
        Self {
            endpoint: Arc::new(Endpoint(id)),
        }
    }

    pub fn id(&self) -> u64 {
        self.endpoint.0
    }

    pub fn send(&self, value: Value) {
        if self.endpoint.0 == 0 {
            return;
        }
        let bytes = serde_json::to_vec(&value).unwrap_or_default();
        crate::host::stream(self.endpoint.0, 1, &bytes);
    }
}

#[derive(Clone)]
pub struct BytePort {
    endpoint: Arc<Endpoint>,
}

pub enum ByteBody {
    Raw(Vec<u8>),
}

impl BytePort {
    pub fn new(id: u64) -> Self {
        Self {
            endpoint: Arc::new(Endpoint(id)),
        }
    }

    pub fn send(&self, body: ByteBody) -> Result<(), ()> {
        if self.endpoint.0 == 0 {
            return Ok(());
        }
        let ByteBody::Raw(bytes) = body;
        if crate::host::stream(self.endpoint.0, 0, &bytes) == 0 {
            Ok(())
        } else {
            Err(())
        }
    }
}
