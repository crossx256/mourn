//! Microphone and speaker through PulseAudio, or PipeWire's stand-in for it.
//! Speaks the protocol directly: no system library to be missing at startup.
use super::call::Device;
use super::opus::RATE;
use super::voice::Voice;
use pulseaudio::protocol::{
    self, stream::BufferAttr, stream::StreamFlags, ChannelMap, PlaybackStreamParams, Prop, Props,
    RecordStreamParams, SampleFormat, SampleSpec, SourceInfo,
};
use pulseaudio::{AsPlaybackSource, Client};
use serde::Serialize;
use std::ffi::CString;
use std::sync::mpsc::sync_channel;
use std::time::Duration;

const SAMPLE: usize = size_of::<f32>();
const TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Serialize)]
pub struct Microphone {
    pub label: String,
    pub value: String,
}

async fn within<T>(work: impl std::future::Future<Output = T>) -> Result<T, &'static str> {
    tokio::time::timeout(TIMEOUT, work)
        .await
        .map_err(|_| "MEDIA_FAILED")
}

async fn connect() -> Result<Client, &'static str> {
    let attempt = tokio::task::spawn_blocking(|| Client::from_env(c"mourn"));
    within(attempt)
        .await?
        .ok()
        .and_then(Result::ok)
        .ok_or("UNAVAILABLE")
}

/// A speaker's own output is listed as a source too. It is never a microphone.
fn is_microphone(source: &SourceInfo) -> bool {
    source.monitor_of_sink_index.is_none() && source.monitor_of_sink_name.is_none()
}

pub async fn available() -> bool {
    status().await.available
}

#[derive(Serialize)]
pub struct Status {
    pub available: bool,
    pub code: &'static str,
}

fn status_of(available: bool, code: &'static str) -> Status {
    Status { available, code }
}

/// Availability needs more than a server connection: there must be a real
/// microphone (never a speaker monitor) and at least one output sink. Device
/// names never leave the shell.
pub async fn status() -> Status {
    let Ok(client) = connect().await else {
        return status_of(false, "SOUND_SERVER_UNAVAILABLE");
    };
    let sources = match within(client.list_sources()).await {
        Ok(Ok(sources)) => sources,
        _ => return status_of(false, "SOUND_SERVER_UNAVAILABLE"),
    };
    let sinks = match within(client.list_sinks()).await {
        Ok(Ok(sinks)) => sinks,
        _ => return status_of(false, "SOUND_SERVER_UNAVAILABLE"),
    };
    if !sources.iter().any(is_microphone) {
        return status_of(false, "NO_MICROPHONE");
    }
    if sinks.is_empty() {
        return status_of(false, "NO_OUTPUT");
    }
    status_of(true, "READY")
}

/// Resolve by the server's real default name first: some servers (notably
/// PipeWire-Pulse) do not resolve the `@DEFAULT_SOURCE@` pseudo-name. If the
/// default is missing or a monitor, use the first real microphone so speaker
/// output is never captured as a microphone.
async fn default_microphone(
    client: &Client,
    default: Option<CString>,
) -> Result<SourceInfo, &'static str> {
    if let Some(name) = default {
        if let Ok(Ok(source)) = within(client.source_info_by_name(name)).await {
            if is_microphone(&source) {
                return Ok(source);
            }
        }
    }
    let sources = within(client.list_sources())
        .await?
        .map_err(|_| "UNAVAILABLE")?;
    sources
        .into_iter()
        .find(is_microphone)
        .ok_or("MICROPHONE_UNAVAILABLE")
}

pub async fn microphones() -> Result<Vec<Microphone>, &'static str> {
    let client = connect().await?;
    let sources = within(client.list_sources())
        .await?
        .map_err(|_| "UNAVAILABLE")?;
    Ok(sources
        .into_iter()
        .filter(is_microphone)
        .map(|source| {
            let value = source.name.to_string_lossy().into_owned();
            let label = source
                .description
                .map(|text| text.to_string_lossy().into_owned());
            Microphone {
                label: label.unwrap_or_else(|| value.clone()),
                value,
            }
        })
        .collect())
}

fn milliseconds(count: usize) -> u32 {
    (RATE / 1000 * count * SAMPLE) as u32
}

pub async fn open(voice: Voice, microphone: Option<String>) -> Result<Device, &'static str> {
    let client = connect().await?;
    let info = within(client.server_info())
        .await?
        .map_err(|_| "UNAVAILABLE")?;
    let default_source = info.default_source_name;
    let default_sink = info.default_sink_name;
    // With no microphone plugged in the default is the speaker's own output, and
    // a call would send whatever the computer is playing.
    let source = match microphone {
        Some(name) => {
            let name = CString::new(name).map_err(|_| "MICROPHONE_UNAVAILABLE")?;
            within(client.source_info_by_name(name))
                .await?
                .ok()
                .filter(is_microphone)
                .ok_or("MICROPHONE_UNAVAILABLE")?
        }
        None => default_microphone(&client, default_source).await?,
    };
    let sink_name = default_sink.unwrap_or_else(|| protocol::DEFAULT_SINK.to_owned());

    let sample_spec = SampleSpec {
        format: SampleFormat::Float32Le,
        channels: 1,
        sample_rate: RATE as u32,
    };
    let mut props = Props::new();
    props.set(Prop::MediaName, c"voice call");
    props.set(Prop::MediaRole, c"phone");
    // We cancel echo ourselves; doing it twice eats words.
    props.set(Prop::FilterSuppress, c"echo-cancel");
    let flags = StreamFlags {
        adjust_latency: true,
        ..Default::default()
    };

    // Processing the microphone is the slow part. Done on the sound library's own
    // thread it can hold that thread for good, and the speaker is never fed.
    let (heard, captured) = sync_channel::<Vec<f32>>(50);
    let processor = voice.clone();
    std::thread::Builder::new()
        .name("mourn-microphone".into())
        .spawn(move || {
            for samples in captured {
                processor.capture(&samples);
            }
        })
        .map_err(|_| "MEDIA_FAILED")?;

    let mut rest = Vec::new();
    let record = within(client.create_record_stream(
        RecordStreamParams {
            sample_spec,
            channel_map: ChannelMap::mono(),
            source_index: Some(source.index),
            buffer_attr: BufferAttr {
                fragment_size: milliseconds(10),
                ..Default::default()
            },
            flags,
            props: props.clone(),
            ..Default::default()
        },
        move |data: &[u8]| {
            rest.extend_from_slice(data);
            let whole = rest.len() - rest.len() % SAMPLE;
            let samples = rest[..whole]
                .chunks_exact(SAMPLE)
                .map(|bytes| f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
                .collect();
            rest.drain(..whole);
            // Falling behind loses a little of the microphone, nothing else.
            let _ = heard.try_send(samples);
        },
    ))
    .await?
    .map_err(|_| "MICROPHONE_UNAVAILABLE")?;

    let mut samples = Vec::new();
    let playback = within(
        client.create_playback_stream(
            PlaybackStreamParams {
                sample_spec,
                channel_map: ChannelMap::mono(),
                sink_name: Some(sink_name),
                buffer_attr: BufferAttr {
                    target_length: milliseconds(40),
                    minimum_request_length: milliseconds(10),
                    ..Default::default()
                },
                flags,
                props,
                ..Default::default()
            },
            (move |data: &mut [u8]| {
                // Always answer in full: zero bytes would end the stream for good.
                samples.resize(data.len().div_ceil(SAMPLE), 0.0);
                voice.play(&mut samples);
                for (bytes, sample) in data.chunks_mut(SAMPLE).zip(&samples) {
                    let encoded = sample.clamp(-1.0, 1.0).to_le_bytes();
                    bytes.copy_from_slice(&encoded[..bytes.len()]);
                }
                data.len()
            })
            .as_playback_source(),
        ),
    )
    .await?
    .map_err(|_| "MEDIA_FAILED")?;

    Ok(Box::new((record, playback, client)))
}

#[cfg(test)]
mod tests {
    use super::super::opus::{Decoder, Encoder, FRAME};
    use super::*;
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};
    use tokio::sync::mpsc;

    /// A wavering tone; a steady one would be removed as background noise.
    fn speech(at: usize, pitch: f32) -> f32 {
        let seconds = at as f32 / RATE as f32;
        let syllable = (seconds * 5.0 * std::f32::consts::PI).sin().max(0.0);
        (seconds * pitch * std::f32::consts::TAU).sin() * syllable * 0.4
    }
    fn loudness(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len().max(1) as f32).sqrt()
    }
    fn peak_loudness(samples: &[f32]) -> f32 {
        samples
            .chunks(RATE as usize / 20)
            .map(loudness)
            .fold(0.0, f32::max)
    }
    fn pacat(arguments: &[&str]) -> Command {
        let mut command = Command::new("pacat");
        command.args([
            "--format=float32le",
            "--rate=48000",
            "--channels=1",
            "--latency-msec=20",
        ]);
        command.args(arguments);
        command
    }

    /// Needs a sound server set up as in the `linux-calls` CI job: a sink called
    /// `speaker`, and `mic`, a virtual microphone fed by the sink `mic_input`.
    #[tokio::test(flavor = "multi_thread")]
    async fn carries_sound_through_a_real_sound_server() {
        if std::env::var_os("MOURN_PULSE_TEST").is_none() {
            return;
        }
        let status = status().await;
        assert_eq!(status.code, "READY", "available={}", status.available);
        assert!(available().await);
        let listed: Vec<String> = microphones()
            .await
            .unwrap()
            .into_iter()
            .map(|m| m.value)
            .collect();
        assert!(listed.contains(&"mic".to_owned()), "{listed:?}");
        assert!(
            listed.iter().all(|name| !name.ends_with(".monitor")),
            "{listed:?}"
        );

        let (packets, mut sent) = mpsc::channel(25);
        let voice = Voice::new(false, packets).unwrap();
        let device = open(voice.clone(), Some("mic".to_owned())).await.unwrap();

        // Microphone: what is played into it comes out as Opus.
        let mut talker = pacat(&["--device=mic_input"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = talker.stdin.take().unwrap();
        let feeder = std::thread::spawn(move || {
            let bytes: Vec<u8> = (0..RATE * 3)
                .flat_map(|i| speech(i, 440.0).to_le_bytes())
                .collect();
            let _ = input.write_all(&bytes);
        });
        let mut decoder = Decoder::new().unwrap();
        let mut heard = Vec::new();
        tokio::time::timeout(Duration::from_secs(10), async {
            while heard.len() < RATE * 2 {
                heard.extend(decoder.decode(&sent.recv().await.unwrap()).unwrap());
            }
        })
        .await
        .expect("the microphone delivered nothing");
        assert!(voice.take_microphone_alive());
        assert!(
            loudness(&heard) > 0.02,
            "microphone heard {}",
            loudness(&heard)
        );
        let _ = talker.kill();
        let _ = talker.wait();
        let _ = feeder.join();

        // Speaker: packets from the other side reach the default sink.
        let mut listener = pacat(&["--record", "--device=speaker.monitor"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut output = listener.stdout.take().unwrap();
        let recording = std::thread::spawn(move || {
            let mut bytes = vec![0u8; RATE * 2 * SAMPLE];
            let _ = output.read_exact(&mut bytes);
            bytes
                .chunks_exact(SAMPLE)
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect::<Vec<_>>()
        });
        let mut encoder = Encoder::new(32_000).unwrap();
        let mut clock = tokio::time::interval(Duration::from_millis(20));
        for index in 0..150u16 {
            clock.tick().await;
            let start = usize::from(index) * FRAME;
            let frame: [f32; FRAME] = std::array::from_fn(|i| speech(start + i, 660.0));
            voice.receive(index, &encoder.encode(&frame).unwrap());
        }
        let played = recording.join().unwrap();
        let _ = listener.kill();
        let _ = listener.wait();
        assert!(
            peak_loudness(&played) > 0.05,
            "speaker played peak {}",
            peak_loudness(&played)
        );
        drop(device);

        // The real default source resolves to a microphone, not the monitor.
        let device = open(voice.clone(), None).await.expect("default microphone");
        drop(device);

        // A speaker's own output is never accepted as a microphone.
        let refused = open(voice, Some("speaker.monitor".to_owned())).await;
        assert_eq!(refused.err(), Some("MICROPHONE_UNAVAILABLE"));
    }
}
