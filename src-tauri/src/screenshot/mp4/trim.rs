use super::*;
use openh264::{decoder::Decoder, formats::YUVSource};
use std::{
    io::Read,
    sync::{Arc, Mutex},
};

static LAST: Mutex<Option<Arc<Index>>> = Mutex::new(None);
pub(super) struct Index {
    path: PathBuf,
    width: u32,
    height: u32,
    samples: Vec<DiskSample>,
    sps: Vec<u8>,
    pps: Vec<u8>,
    audio: bool,
}
pub(super) fn remember(index: Index) {
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(index));
}
pub(in crate::screenshot) fn export(
    path: &Path,
    dir: &Path,
    start: u32,
    end: u32,
) -> Result<PathBuf, String> {
    let index = LAST
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .filter(|i| i.path == path)
        .ok_or("missing")?;
    index.render(dir, start, end)
}
struct Pcm(PathBuf);
impl Drop for Pcm {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn io_err(e: std::io::Error) -> String {
    e.to_string()
}
impl Index {
    pub(super) fn take(stream: &mut Mp4Stream, path: PathBuf, audio: bool) -> Self {
        Self {
            path,
            audio,
            width: stream.width,
            height: stream.height,
            samples: std::mem::take(&mut stream.samples),
            sps: std::mem::take(&mut stream.sps),
            pps: std::mem::take(&mut stream.pps),
        }
    }
    fn render(&self, dir: &Path, start: u32, end: u32) -> Result<PathBuf, String> {
        let start = start.checked_mul(TIMESCALE / 1000).ok_or("size")?;
        let end = end.checked_mul(TIMESCALE / 1000).ok_or("size")?;
        // Only Pixo's held recording is accepted. Its single mdat stores contiguous
        // AVCC packets followed by interleaved 16-bit stereo audio.
        let mut offset = media_header(0)?.data.len() as u64;
        let mut ticks = 0u32;
        let mut key = (0, offset, 0);
        for (i, s) in self.samples.iter().enumerate() {
            if ticks <= start && s.sync {
                key = (i, offset, ticks);
            }
            ticks = ticks.checked_add(s.duration).ok_or("size")?;
            offset += u64::from(s.size);
        }
        let end = end.min(ticks);
        if start >= end {
            return Err("range".into());
        }
        // Decode from the previous sync sample but never export the pre-roll.
        let mut reader = File::open(&self.path).map_err(io_err)?;
        reader.seek(SeekFrom::Start(key.1)).map_err(io_err)?;
        let mut decoder = Decoder::new().map_err(|e| e.to_string())?;
        let mut packet = vec![];
        for nal in [&self.sps, &self.pps] {
            packet.extend_from_slice(&[0, 0, 0, 1]);
            packet.extend_from_slice(nal);
        }
        let mut image = RgbaImage::new(self.width, self.height);
        let mut output: Option<Mp4Stream> = None;
        let mut tail = Duration::ZERO;
        let mut at = key.2;
        for sample in &self.samples[key.0..] {
            if at >= end {
                break;
            }
            let next = at + sample.duration;
            let mut pos = packet.len();
            packet.resize(pos + sample.size as usize, 0);
            reader.read_exact(&mut packet[pos..]).map_err(io_err)?;
            while pos < packet.len() {
                let prefix = packet.get_mut(pos..pos + 4).ok_or("invalid")?;
                let len = u32::from_be_bytes(prefix.try_into().map_err(|_| "invalid")?) as usize;
                prefix.copy_from_slice(&[0, 0, 0, 1]);
                pos += 4 + len;
            }
            if pos != packet.len() {
                return Err("invalid".into());
            }
            let frame = decoder
                .decode(&packet)
                .map_err(|e| e.to_string())?
                .ok_or("decode")?;
            if next > start {
                if frame.dimensions() != (self.width as usize, self.height as usize) {
                    return Err("size".into());
                }
                frame.write_rgba8(image.as_mut());
                if let Some(stream) = output.as_mut() {
                    stream.push(&image, tail)?;
                } else {
                    output = Some(Mp4Stream::create(dir, &image, 30)?);
                }
                tail = Duration::from_nanos(
                    (u64::from(next.min(end) - at.max(start)) * 1_000_000_000)
                        .div_ceil(u64::from(TIMESCALE)),
                );
            }
            packet.clear();
            at = next;
        }
        let pcm = if self.audio {
            let path = unique_file(self.path.parent().ok_or("storage")?, "pcm");
            let mut target = File::create_new(&path).map_err(io_err)?;
            let temp = Pcm(path);
            let skip = if start == 0 {
                0
            } else {
                audio_frame_count(start) * 4
            };
            reader
                .seek(SeekFrom::Start(offset + skip as u64))
                .map_err(io_err)?;
            let len = (audio_frame_count(end) * 4 - skip) as u64;
            if std::io::copy(&mut reader.take(len), &mut target).map_err(io_err)? != len {
                return Err("audio".into());
            }
            Some(temp)
        } else {
            None
        };
        let (path, failed, _) = output.ok_or("empty")?.finish_indexed(
            tail,
            pcm.as_ref().map(|p| p.0.as_path()),
            |_| {},
        )?;
        if failed {
            let _ = fs::remove_file(path);
            return Err("audio".into());
        }
        Ok(path.into())
    }
}
#[test]
fn trim_inside_sample_keeps_audio_and_original() {
    let dir = std::env::temp_dir().join(format!("pixo-trim-{}", std::process::id()));
    let mut image = RgbaImage::new(64, 64);
    let mut stream = Mp4Stream::create(&dir, &image, 30).unwrap();
    image.fill(255);
    stream.push(&image, Duration::from_millis(300)).unwrap();
    let pcm = dir.join("audio.pcm");
    let mut audio = vec![42; 192000];
    audio[..28800].fill(12);
    audio[124800..].fill(85);
    fs::write(&pcm, audio).unwrap();
    let (original, failed, index) = stream
        .finish_indexed(Duration::from_millis(700), Some(&pcm), |_| {})
        .unwrap();
    assert!(!failed);
    let before = fs::read(&original).unwrap();
    assert!(index.render(&dir, 500, 500).is_err());
    let path = index.render(&dir, 150, 650).unwrap();
    assert_ne!(path, PathBuf::from(&original));
    let data = fs::read(path).unwrap();
    assert!(data.windows(4).any(|w| w == b"sowt"));
    assert!(data.len() > 96000 && data.len() < 110000);
    assert_eq!(
        data.split(|v| *v != 42).map(|run| run.len()).max(),
        Some(96000)
    );
    assert_eq!(before, fs::read(original).unwrap());
    fs::remove_dir_all(dir).unwrap();
}
