use serde_json::Value;

#[derive(Clone)]
pub struct JsonPort {
    id: u64,
}

impl JsonPort {
    pub fn new(id: u64) -> Self {
        Self { id }
    }

    pub fn id(&self) -> u64 {
        self.id
    }

    pub fn send(&self, value: Value) {
        if self.id == 0 {
            return;
        }
        let bytes = serde_json::to_vec(&value).unwrap_or_default();
        crate::host::stream(self.id, 1, &bytes);
    }
}

#[derive(Clone)]
pub struct BytePort {
    id: u64,
}

pub enum ByteBody {
    Raw(Vec<u8>),
}

impl BytePort {
    pub fn new(id: u64) -> Self {
        Self { id }
    }

    pub fn send(&self, body: ByteBody) -> Result<(), ()> {
        if self.id == 0 {
            return Ok(());
        }
        let ByteBody::Raw(bytes) = body;
        if crate::host::stream(self.id, 0, &bytes) == 0 {
            Ok(())
        } else {
            Err(())
        }
    }
}
