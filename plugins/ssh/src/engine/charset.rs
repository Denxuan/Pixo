pub(crate) fn encode_input(encoding: &str, data: Vec<u8>) -> Vec<u8> {
    if encoding != "gbk" {
        return data;
    }
    let (text, _, _) = encoding_rs::UTF_8.decode(&data);
    let (bytes, _, _) = encoding_rs::GBK.encode(&text);
    bytes.into_owned()
}

pub(crate) fn decode_output(decoder: Option<&mut encoding_rs::Decoder>, data: &[u8]) -> Option<Vec<u8>> {
    let decoder = decoder?;
    let max = decoder.max_utf8_buffer_length(data.len()).unwrap_or(data.len().saturating_mul(3));
    let mut out = vec![0u8; max];
    let (_result, _read, written, _) = decoder.decode_to_utf8(data, &mut out, false);
    out.truncate(written);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::{decode_output, encode_input};

    #[test]
    fn gbk_keeps_ascii_and_round_trips_text() {
        assert_eq!(encode_input("utf-8", b"ls\n".to_vec()), b"ls\n");
        let encoded = encode_input("gbk", "中".as_bytes().to_vec());
        assert_ne!(encoded, "中".as_bytes());
        let mut decoder = encoding_rs::GBK.new_decoder_without_bom_handling();
        let decoded = decode_output(Some(&mut decoder), &encoded).unwrap();
        assert_eq!(decoded, "中".as_bytes());
    }
}
