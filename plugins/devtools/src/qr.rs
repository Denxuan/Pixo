use super::error::DevtoolsError;
use serde_json::Value;

#[cfg(not(target_os = "macos"))]
pub fn scan(_: &Value) -> Result<Value, DevtoolsError> {
    Err(DevtoolsError::new("unsupported"))
}

#[cfg(target_os = "macos")]
pub fn scan(payload: &Value) -> Result<Value, DevtoolsError> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use objc2::{AnyThread, ClassType};
    use objc2_foundation::{NSArray, NSData, NSDictionary};
    use objc2_vision::{
        VNBarcodeSymbologyQR, VNDetectBarcodesRequest, VNImageRequestHandler, VNRequest,
    };

    let invalid = || DevtoolsError::new("invalid");
    let data = payload["image"]
        .as_str()
        .filter(|s| s.len() <= 16 * 1024 * 1024)
        .ok_or_else(invalid)?;
    let bytes = STANDARD.decode(data).map_err(|_| invalid())?;
    objc2::rc::autoreleasepool(|_| {
        let data = NSData::with_bytes(&bytes);
        let request = unsafe { VNDetectBarcodesRequest::new() };
        // Supply the framework's own QR symbology and only the selected image bytes.
        unsafe {
            request.setSymbologies(&NSArray::from_slice(&[
                VNBarcodeSymbologyQR.ok_or_else(|| DevtoolsError::new("unsupported"))?
            ]))
        };
        let handler = VNImageRequestHandler::initWithData_options(
            VNImageRequestHandler::alloc(),
            &data,
            &NSDictionary::dictionary(),
        );
        let barcode: &VNDetectBarcodesRequest = &request;
        let base: &VNRequest = ClassType::as_super(ClassType::as_super(barcode));
        handler
            .performRequests_error(&NSArray::from_slice(&[base]))
            .map_err(|_| DevtoolsError::new("scanFailed"))?;
        let Some(features) = (unsafe { request.results() }) else {
            return Ok(serde_json::json!([]));
        };
        let messages: Vec<_> = features
            .iter()
            .filter_map(|code| unsafe { code.payloadStringValue() }.map(|s| s.to_string()))
            .collect();
        Ok(serde_json::json!(messages))
    })
}
