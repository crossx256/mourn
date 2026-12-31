//! One voice call: the peer connection, plus the audio running through it.
//!
//! Mirrors `BrowserMedia` in `src/calls/media/browserMedia.ts`, which every
//! other platform uses. SDP only ever arrives through the encrypted signalling.
use super::voice::Voice;
use rtc::peer_connection::configuration::RTCOfferOptions;
use rtc::rtp;
use rtc::rtp_transceiver::rtp_sender::{
    RTCRtpCodec, RTCRtpCodecParameters, RTCRtpCodingParameters, RTCRtpEncodingParameters,
    RtpCodecKind,
};
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Mutex as AsyncMutex};
use webrtc::media_stream::track_local::static_rtp::TrackLocalStaticRTP;
use webrtc::media_stream::track_local::TrackLocal;
use webrtc::media_stream::track_remote::{TrackRemote, TrackRemoteEvent};
use webrtc::media_stream::MediaStreamTrack;
use webrtc::peer_connection::turn_tls::rustls::RootCertStore;
use webrtc::peer_connection::turn_tls::{TurnTlsConfig, TurnTlsTrust};
use webrtc::peer_connection::{
    register_default_interceptors, MediaEngine, PeerConnection, PeerConnectionBuilder,
    PeerConnectionEventHandler, RTCConfiguration, RTCConfigurationBuilder, RTCIceCandidateInit,
    RTCIceCandidateType, RTCIceGatheringState, RTCIceServer, RTCIceTransportPolicy,
    RTCPeerConnectionIceEvent, RTCPeerConnectionState, RTCSessionDescription, RTCStatsReportEntry,
    Registry, SettingEngineBuilder, StatsSelector,
};

const OPUS: &str = "audio/opus";
const OPUS_PAYLOAD: u8 = 111;
const STATS_EVERY: Duration = Duration::from_secs(2);
const MAX_QUEUED_ICE: usize = 256;
/// A stalled transport during an ICE restart must not block the microphone
/// task forever; live audio skips the frame and resumes on the next one.
const WRITE_TIMEOUT: Duration = Duration::from_millis(100);

/// Dropping it stops the microphone and the speaker.
pub type Device = Box<dyn Send>;
pub type OpenDevice = Box<
    dyn FnOnce(Voice) -> Pin<Box<dyn Future<Output = Result<Device, &'static str>> + Send>> + Send,
>;

/// `RTCIceServer` as the server and the browser spell it.
#[derive(Clone, Deserialize)]
pub struct IceServer {
    urls: Urls,
    #[serde(default)]
    username: String,
    #[serde(default)]
    credential: String,
}
#[derive(Clone, Deserialize)]
#[serde(untagged)]
enum Urls {
    One(String),
    Many(Vec<String>),
}
impl From<IceServer> for RTCIceServer {
    fn from(server: IceServer) -> Self {
        Self {
            urls: match server.urls {
                Urls::One(url) => vec![url],
                Urls::Many(urls) => urls,
            },
            username: server.username,
            credential: server.credential,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub candidate: String,
    pub sdp_mid: Option<String>,
    #[serde(rename = "sdpMLineIndex")]
    pub sdp_mline_index: Option<u16>,
    pub username_fragment: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub rtt_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub loss_pct: Option<f64>,
    pub relayed: bool,
    pub level: f32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Ice {
        candidate: Option<Candidate>,
        attempt: u32,
    },
    State {
        state: String,
        attempt: u32,
    },
    Error {
        code: &'static str,
    },
    Stats {
        stats: Stats,
    },
}
pub type Events = Arc<dyn Fn(Event) + Send + Sync>;

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

struct Shared {
    events: Events,
    voice: Voice,
    relay_only: bool,
    closed: AtomicBool,
    attempt: AtomicU32,
    /// `mid` and ICE username of our current description. A browser needs both
    /// to place a candidate, and the library fills in neither.
    placement: Mutex<(String, String)>,
}
impl Shared {
    fn emit(&self, event: Event) {
        if !self.closed.load(Ordering::Acquire) {
            (self.events)(event);
        }
    }
    fn attempt(&self) -> u32 {
        self.attempt.load(Ordering::Acquire)
    }
}

struct Handler(Arc<Shared>);

#[async_trait::async_trait]
impl PeerConnectionEventHandler for Handler {
    async fn on_ice_candidate(&self, event: RTCPeerConnectionIceEvent) {
        // "Always relay" is a promise not to reveal an address. The transport
        // policy keeps it already; this is the second lock.
        if self.0.relay_only && event.candidate.typ != RTCIceCandidateType::Relay {
            return;
        }
        let Ok(init) = event.candidate.to_json() else {
            return;
        };
        let (mid, username) = locked(&self.0.placement).clone();
        self.0.emit(Event::Ice {
            candidate: Some(Candidate {
                candidate: init.candidate,
                sdp_mid: Some(mid),
                sdp_mline_index: Some(0),
                username_fragment: Some(username),
            }),
            attempt: self.0.attempt(),
        });
    }
    async fn on_ice_gathering_state_change(&self, state: RTCIceGatheringState) {
        if state == RTCIceGatheringState::Complete {
            self.0.emit(Event::Ice {
                candidate: None,
                attempt: self.0.attempt(),
            });
        }
    }
    async fn on_connection_state_change(&self, state: RTCPeerConnectionState) {
        self.0.emit(Event::State {
            state: state.to_string(),
            attempt: self.0.attempt(),
        });
    }
    async fn on_track(&self, track: Arc<dyn TrackRemote>) {
        let shared = self.0.clone();
        tokio::spawn(async move {
            while let Some(event) = track.poll().await {
                match event {
                    TrackRemoteEvent::OnRtpPacket(packet) if !packet.payload.is_empty() => {
                        shared
                            .voice
                            .receive(packet.header.sequence_number, &packet.payload);
                    }
                    TrackRemoteEvent::OnEnded => break,
                    _ => {}
                }
                if shared.closed.load(Ordering::Acquire) {
                    break;
                }
            }
        });
    }
}

pub struct Call {
    shared: Arc<Shared>,
    pc: Arc<dyn PeerConnection>,
    device: Mutex<Option<Device>>,
    tasks: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    /// Candidates that arrived before the description they belong to.
    early_ice: AsyncMutex<Option<Vec<RTCIceCandidateInit>>>,
}

fn opus() -> RTCRtpCodec {
    RTCRtpCodec {
        mime_type: OPUS.to_owned(),
        clock_rate: 48_000,
        channels: 2,
        sdp_fmtp_line: "minptime=10;useinbandfec=1".to_owned(),
        rtcp_feedback: vec![],
    }
}

fn configuration(servers: Vec<IceServer>, relay_only: bool) -> RTCConfiguration {
    RTCConfigurationBuilder::default()
        .with_ice_servers(servers.into_iter().map(Into::into).collect())
        .with_ice_transport_policy(if relay_only {
            RTCIceTransportPolicy::Relay
        } else {
            RTCIceTransportPolicy::All
        })
        .build()
}

fn attribute<'a>(sdp: &'a str, name: &str) -> &'a str {
    sdp.lines()
        .find_map(|line| line.strip_prefix(name))
        .map_or("", str::trim)
}

impl Call {
    pub async fn new(
        servers: Vec<IceServer>,
        relay_only: bool,
        muted: bool,
        attempt: u32,
        open: OpenDevice,
        events: Events,
    ) -> Result<Self, &'static str> {
        let (packets, outgoing) = mpsc::channel(25);
        let voice = Voice::new(muted, packets).ok_or("OPUS_UNAVAILABLE")?;
        let shared = Arc::new(Shared {
            events,
            voice: voice.clone(),
            relay_only,
            closed: AtomicBool::new(false),
            attempt: AtomicU32::new(attempt),
            placement: Mutex::default(),
        });

        let mut media = MediaEngine::default();
        media
            .register_codec(
                RTCRtpCodecParameters {
                    rtp_codec: opus(),
                    payload_type: OPUS_PAYLOAD,
                },
                RtpCodecKind::Audio,
            )
            .map_err(|_| "OPUS_UNAVAILABLE")?;
        let registry = register_default_interceptors(Registry::new(), &mut media)
            .map_err(|_| "MEDIA_FAILED")?;
        // Reconnecting usually means the network changed, so start on new sockets.
        let mut settings =
            SettingEngineBuilder::new().with_discard_local_candidates_during_ice_restart(true);
        if relay_only {
            // Nothing better than a relay is coming, so don't hold out for it.
            settings = settings.with_relay_acceptance_min_wait(Some(Duration::ZERO));
        }
        if let Some(tls) = system_tls().await {
            settings = settings.with_turn_tls(tls);
        }
        let pc: Arc<dyn PeerConnection> = Arc::new(
            PeerConnectionBuilder::new()
                .with_configuration(configuration(servers, relay_only))
                .with_media_engine(media)
                .with_interceptor_registry(registry)
                .with_setting_engine(settings.build())
                .with_handler(Arc::new(Handler(shared.clone())))
                .with_udp_addrs(local_addresses())
                .build()
                .await
                .map_err(|_| "MEDIA_FAILED")?,
        );

        let mut random = [0u8; 4];
        getrandom::getrandom(&mut random).map_err(|_| "MEDIA_FAILED")?;
        let ssrc = u32::from_ne_bytes(random).max(1);
        let track = Arc::new(TrackLocalStaticRTP::new(MediaStreamTrack::new(
            "mourn".to_owned(),
            "voice".to_owned(),
            "voice".to_owned(),
            RtpCodecKind::Audio,
            vec![RTCRtpEncodingParameters {
                rtp_coding_parameters: RTCRtpCodingParameters {
                    ssrc: Some(ssrc),
                    ..Default::default()
                },
                codec: opus(),
                ..Default::default()
            }],
        )));
        let call = Self {
            shared: shared.clone(),
            pc: pc.clone(),
            device: Mutex::default(),
            tasks: Mutex::default(),
            early_ice: AsyncMutex::new(Some(Vec::new())),
        };
        if pc
            .add_track(track.clone() as Arc<dyn TrackLocal>)
            .await
            .is_err()
        {
            call.close().await;
            return Err("MEDIA_FAILED");
        }
        match open(voice).await {
            Ok(device) => *locked(&call.device) = Some(device),
            Err(code) => {
                call.close().await;
                return Err(code);
            }
        }
        *locked(&call.tasks) = vec![
            tokio::spawn(send_audio(pc.clone(), track, ssrc, outgoing)),
            tokio::spawn(watch(pc, shared)),
        ];
        Ok(call)
    }

    async fn describe(&self, description: RTCSessionDescription) -> Result<String, &'static str> {
        *locked(&self.shared.placement) = (
            attribute(&description.sdp, "a=mid:").to_owned(),
            attribute(&description.sdp, "a=ice-ufrag:").to_owned(),
        );
        let sdp = description.sdp.clone();
        self.pc
            .set_local_description(description)
            .await
            .map_err(|_| "SDP_UNAVAILABLE")?;
        Ok(sdp)
    }

    async fn remote(&self, description: RTCSessionDescription) -> Result<(), &'static str> {
        self.pc
            .set_remote_description(description)
            .await
            .map_err(|_| "MEDIA_FAILED")?;
        if let Some(early) = self.early_ice.lock().await.take() {
            for candidate in early {
                let _ = self.pc.add_ice_candidate(candidate).await;
            }
        }
        Ok(())
    }

    pub async fn offer(&self) -> Result<String, &'static str> {
        let offer = self
            .pc
            .create_offer(None)
            .await
            .map_err(|_| "SDP_UNAVAILABLE")?;
        self.describe(offer).await
    }

    /// Answers a first offer, or a later one that restarts the connection.
    pub async fn accept(&self, sdp: String, attempt: u32) -> Result<String, &'static str> {
        self.shared.attempt.store(attempt, Ordering::Release);
        self.remote(RTCSessionDescription::offer(sdp).map_err(|_| "MEDIA_FAILED")?)
            .await?;
        let answer = self
            .pc
            .create_answer(None)
            .await
            .map_err(|_| "SDP_UNAVAILABLE")?;
        self.describe(answer).await
    }

    pub async fn answer(&self, sdp: String) -> Result<(), &'static str> {
        self.remote(RTCSessionDescription::answer(sdp).map_err(|_| "MEDIA_FAILED")?)
            .await
    }

    pub async fn restart(
        &self,
        servers: Option<Vec<IceServer>>,
        attempt: u32,
    ) -> Result<String, &'static str> {
        self.shared.attempt.store(attempt, Ordering::Release);
        if let Some(servers) = servers {
            let next = configuration(servers, self.shared.relay_only);
            self.pc
                .set_configuration(next)
                .await
                .map_err(|_| "MEDIA_FAILED")?;
        }
        // Not `restart_ice()`: that gathers at once, for the description this
        // offer is about to replace, and the new one ends up with nothing.
        let restart = RTCOfferOptions {
            ice_restart: true,
            ..Default::default()
        };
        let offer = self
            .pc
            .create_offer(Some(restart))
            .await
            .map_err(|_| "SDP_UNAVAILABLE")?;
        self.describe(offer).await
    }

    /// One unusable candidate is normal (an address family we lack, a hidden
    /// `.local` name) and says nothing about the others, so none is an error.
    pub async fn add_ice(&self, candidate: Candidate) {
        let init = RTCIceCandidateInit {
            candidate: candidate.candidate,
            sdp_mid: candidate.sdp_mid,
            sdp_mline_index: candidate.sdp_mline_index,
            username_fragment: candidate.username_fragment.filter(|name| !name.is_empty()),
            url: None,
        };
        if let Some(early) = self.early_ice.lock().await.as_mut() {
            if early.len() < MAX_QUEUED_ICE {
                early.push(init);
            }
            return;
        }
        let _ = self.pc.add_ice_candidate(init).await;
    }

    pub fn set_muted(&self, muted: bool) {
        self.shared.voice.set_muted(muted);
    }

    pub async fn close(&self) {
        if self.shared.closed.swap(true, Ordering::AcqRel) {
            return;
        }
        // The microphone goes first, whatever the network does next.
        drop(locked(&self.device).take());
        for task in locked(&self.tasks).drain(..) {
            task.abort();
        }
        let _ = self.pc.close().await;
    }
}

/// IPv6 can be switched off entirely, and binding it would then fail the call.
fn local_addresses() -> Vec<&'static str> {
    if std::net::UdpSocket::bind("[::]:0").is_ok() {
        vec!["0.0.0.0:0", "[::]:0"]
    } else {
        vec!["0.0.0.0:0"]
    }
}

/// The system's own certificate list, for relays reached over TLS.
async fn system_tls() -> Option<TurnTlsConfig> {
    tokio::task::spawn_blocking(|| {
        let mut roots = RootCertStore::empty();
        roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
        TurnTlsConfig::new(TurnTlsTrust::Roots(Arc::new(roots))).ok()
    })
    .await
    .ok()
    .flatten()
}

async fn send_audio(
    pc: Arc<dyn PeerConnection>,
    track: Arc<TrackLocalStaticRTP>,
    ssrc: u32,
    mut packets: mpsc::Receiver<Vec<u8>>,
) {
    let mut sequence = (ssrc >> 8) as u16;
    let mut timestamp = ssrc.rotate_left(16);
    let mut payload_type = None;
    while let Some(payload) = packets.recv().await {
        sequence = sequence.wrapping_add(1);
        timestamp = timestamp.wrapping_add(super::opus::FRAME as u32);
        if payload_type.is_none() {
            // An answerer has to use the number the offer picked.
            if pc.remote_description().await.is_none() {
                continue;
            }
            for sender in pc.get_senders().await {
                if let Ok(parameters) = sender.get_parameters().await {
                    payload_type = parameters
                        .rtp_parameters
                        .codecs
                        .iter()
                        .find(|codec| codec.rtp_codec.mime_type.eq_ignore_ascii_case(OPUS))
                        .map(|codec| codec.payload_type);
                }
            }
        }
        let Some(payload_type) = payload_type else {
            continue;
        };
        let packet = rtp::Packet {
            header: rtp::header::Header {
                version: 2,
                payload_type,
                sequence_number: sequence,
                timestamp,
                ssrc,
                ..Default::default()
            },
            payload: payload.into(),
        };
        // Refused until the connection is up, and can stall across an ICE
        // restart. Audio is only worth sending live, so never block on it.
        let _ = tokio::time::timeout(WRITE_TIMEOUT, track.write_rtp(packet)).await;
    }
}

async fn watch(pc: Arc<dyn PeerConnection>, shared: Arc<Shared>) {
    let mut ticks = tokio::time::interval(STATS_EVERY);
    ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticks.tick().await;
    let mut silent = 0;
    loop {
        ticks.tick().await;
        // The sound server does not say when a microphone goes away for good.
        silent = if shared.voice.take_microphone_alive() {
            0
        } else {
            silent + 1
        };
        if silent == 2 {
            shared.emit(Event::Error {
                code: "MICROPHONE_ENDED",
            });
        }
        let stats = read_stats(&pc, shared.voice.take_level()).await;
        shared.emit(Event::Stats { stats });
    }
}

async fn read_stats(pc: &Arc<dyn PeerConnection>, level: f32) -> Stats {
    let report = pc.get_stats(Instant::now(), StatsSelector::None).await;
    let mut stats = Stats {
        level,
        ..Default::default()
    };
    for stream in report.inbound_rtp_streams() {
        let received = &stream.received_rtp_stream_stats;
        let lost = received.packets_lost.max(0) as f64;
        let total = lost + received.packets_received as f64;
        if total > 0.0 {
            stats.loss_pct = Some(lost / total * 100.0);
            // The library reports the raw RTP clock here, not seconds.
            stats.jitter_ms = Some(received.jitter * 1000.0 / super::opus::RATE as f64);
        }
    }
    let relay = |id: &str| {
        matches!(
            report.get(id),
            Some(RTCStatsReportEntry::LocalCandidate(row) | RTCStatsReportEntry::RemoteCandidate(row))
                if row.candidate_type == RTCIceCandidateType::Relay
        )
    };
    for pair in report.candidate_pairs().filter(|pair| pair.nominated) {
        stats.relayed |= relay(&pair.local_candidate_id) || relay(&pair.remote_candidate_id);
        if pair.current_round_trip_time > 0.0 {
            stats.rtt_ms = Some(pair.current_round_trip_time * 1000.0);
        }
    }
    stats
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::opus::RATE;
    use super::*;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    struct Stop(tokio::task::JoinHandle<()>);
    impl Drop for Stop {
        fn drop(&mut self) {
            self.0.abort();
        }
    }
    /// A sound card made of maths: a wavering tone in, loudness out.
    ///
    /// Sides with a different `turn` speak in alternate seconds. If they pulsed
    /// together, the echo canceller could take one for an echo of the other and
    /// rightly remove it.
    pub fn synthetic(pitch: f32, turn: u64, heard: Arc<Mutex<Vec<f32>>>) -> OpenDevice {
        static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
        let start = *START.get_or_init(Instant::now);
        Box::new(move |voice| {
            Box::pin(async move {
                let task = tokio::spawn(async move {
                    let mut clock = tokio::time::interval(Duration::from_millis(10));
                    let mut time = 0usize;
                    loop {
                        clock.tick().await;
                        let mut block = [0f32; RATE / 100];
                        voice.play(&mut block);
                        let energy = block.iter().map(|s| s * s).sum::<f32>() / block.len() as f32;
                        locked(&heard).push(energy.sqrt());
                        let volume = if start.elapsed().as_secs() % 2 == turn {
                            0.4
                        } else {
                            0.0
                        };
                        for sample in &mut block {
                            let seconds = time as f32 / RATE as f32;
                            let wave = (seconds * pitch * std::f32::consts::TAU).sin();
                            let syllable = (seconds * 5.0 * std::f32::consts::PI).sin().max(0.0);
                            *sample = wave * syllable * volume;
                            time += 1;
                        }
                        voice.capture(&block);
                    }
                });
                Ok(Box::new(Stop(task)) as Device)
            })
        })
    }

    struct Peer {
        call: Arc<Call>,
        events: UnboundedReceiver<Event>,
        heard: Arc<Mutex<Vec<f32>>>,
        ice: usize,
        stats: Option<Stats>,
    }
    async fn peer(pitch: f32, turn: u64) -> Peer {
        let (sender, events) = unbounded_channel();
        let heard = Arc::new(Mutex::new(Vec::new()));
        let emit: Events = Arc::new(move |event| drop(sender.send(event)));
        let call = Call::new(
            vec![],
            false,
            false,
            1,
            synthetic(pitch, turn, heard.clone()),
            emit,
        );
        Peer {
            call: Arc::new(call.await.unwrap()),
            events,
            heard,
            ice: 0,
            stats: None,
        }
    }
    /// Carries candidates across until both sides report `connected` and stats.
    async fn connect(a: &mut Peer, b: &mut Peer, attempt: u32) {
        // A restart may keep the old path up, so then only the stats are awaited.
        let mut connected = [attempt > 1; 2];
        // Stopping before every candidate is across would strand the new path.
        let mut gathered = [false; 2];
        a.stats = None;
        b.stats = None;
        tokio::time::timeout(Duration::from_secs(20), async {
            while !(connected == [true, true]
                && gathered == [true, true]
                && a.stats.is_some()
                && b.stats.is_some())
            {
                let (index, event) = tokio::select! {
                    event = a.events.recv() => (0, event.unwrap()),
                    event = b.events.recv() => (1, event.unwrap()),
                };
                let (from, to) = if index == 0 {
                    (&mut *a, &*b)
                } else {
                    (&mut *b, &*a)
                };
                match event {
                    Event::Ice {
                        candidate: Some(candidate),
                        attempt: sent,
                    } if sent == attempt => {
                        assert_eq!(candidate.sdp_mid.as_deref(), Some("0"));
                        assert!(candidate
                            .username_fragment
                            .as_ref()
                            .is_some_and(|u| u.len() >= 4));
                        from.ice += 1;
                        to.call.add_ice(candidate).await;
                    }
                    Event::Ice {
                        candidate: None,
                        attempt: sent,
                    } if sent == attempt => gathered[index] = true,
                    Event::State { state, .. } => connected[index] = state == "connected",
                    Event::Error { code } => panic!("{code}"),
                    Event::Stats { stats } if connected[index] => from.stats = Some(stats),
                    _ => {}
                }
            }
        })
        .await
        .expect("never connected");
    }
    /// Over the last two seconds, so one turn of each side.
    fn loudness(peer: &Peer) -> f32 {
        let heard = locked(&peer.heard);
        let recent = &heard[heard.len().saturating_sub(200)..];
        recent.iter().sum::<f32>() / recent.len() as f32
    }
    async fn hears(peer: &Peer) -> bool {
        for _ in 0..120 {
            if loudness(peer) > 0.02 {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        false
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn two_calls_hear_each_other_mute_and_reconnect() {
        let (mut caller, mut callee) = (peer(440.0, 0).await, peer(660.0, 1).await);
        let offer = caller.call.offer().await.unwrap();
        assert!(offer.contains("opus/48000/2"));
        let answer = callee.call.accept(offer, 1).await.unwrap();
        caller.call.answer(answer).await.unwrap();
        connect(&mut caller, &mut callee, 1).await;
        assert!(caller.ice > 0 && callee.ice > 0);
        assert!(hears(&caller).await, "caller heard {}", loudness(&caller));
        assert!(hears(&callee).await, "callee heard {}", loudness(&callee));
        let stats = caller.stats.clone().unwrap();
        assert!(stats.loss_pct.is_some_and(|loss| loss < 5.0), "{stats:?}");

        caller.call.set_muted(true);
        // Let any packets already in the jitter buffer drain; the local
        // loudness window is 2s and the buffer may hold up to 240ms.
        let mut muted = false;
        for _ in 0..80 {
            if loudness(&callee) < 0.002 {
                muted = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(muted, "muted, but heard {}", loudness(&callee));
        caller.call.set_muted(false);

        // The network changed under the call.
        while caller.events.try_recv().is_ok() {}
        while callee.events.try_recv().is_ok() {}
        let offer = caller.call.restart(Some(vec![]), 2).await.unwrap();
        let answer = callee.call.accept(offer, 2).await.unwrap();
        caller.call.answer(answer).await.unwrap();
        let before = caller.ice;
        connect(&mut caller, &mut callee, 2).await;
        assert!(caller.ice > before, "restarting gathered nothing new");
        assert!(
            hears(&callee).await,
            "silent after reconnecting (loudness {})",
            loudness(&callee)
        );
        let stats = caller.stats.clone().unwrap();
        // Loss was checked before this: reconnecting itself drops a few packets.
        assert!(!stats.relayed && stats.level > 0.02, "{stats:?}");
        assert!(
            stats.jitter_ms.is_some_and(|jitter| jitter < 80.0),
            "{stats:?}"
        );

        callee.call.close().await;
        caller.call.close().await;
        while caller.events.try_recv().is_ok() {}
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(
            caller.events.try_recv().is_err(),
            "still talking after closing"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn always_relay_never_reveals_an_address() {
        let (sender, mut events) = unbounded_channel();
        let emit: Events = Arc::new(move |event| drop(sender.send(event)));
        let device = synthetic(440.0, 0, Arc::default());
        let dead = IceServer {
            urls: Urls::One("turn:127.0.0.1:9?transport=udp".to_owned()),
            username: "user".to_owned(),
            credential: "secret".to_owned(),
        };
        let call = Call::new(vec![dead], true, false, 1, device, emit)
            .await
            .unwrap();
        let offer = call.offer().await.unwrap();
        assert!(!offer.contains("a=candidate"), "{offer}");
        tokio::time::sleep(Duration::from_secs(1)).await;
        while let Ok(event) = events.try_recv() {
            assert!(
                !matches!(
                    event,
                    Event::Ice {
                        candidate: Some(_),
                        ..
                    }
                ),
                "{event:?}"
            );
        }
        call.close().await;
    }

    #[tokio::test]
    async fn no_microphone_means_no_call() {
        let device: OpenDevice = Box::new(|_| Box::pin(async { Err("MICROPHONE_UNAVAILABLE") }));
        let events: Events = Arc::new(|event| panic!("{event:?}"));
        let call = Call::new(vec![], false, false, 1, device, events).await;
        assert_eq!(call.err(), Some("MICROPHONE_UNAVAILABLE"));
    }
}
