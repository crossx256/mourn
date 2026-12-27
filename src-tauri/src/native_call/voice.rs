//! Everything between the sound card and the network: echo cancelling, noise
//! suppression, gain, Opus and the jitter buffer. Knows nothing about either end.
use super::jitter::Jitter;
use super::opus::{Encoder, FRAME, RATE};
use sonora::config::{AdaptiveDigital, EchoCanceller, GainController2, NoiseSuppression};
use sonora::{AudioProcessing, Config, StreamConfig};
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::sync::mpsc;

/// The processor works on 10 ms blocks.
const BLOCK: usize = RATE / 100;
const BITRATE: i32 = 32_000;

struct Inner {
    processing: AudioProcessing,
    jitter: Jitter,
    encoder: Encoder,
    captured: Vec<f32>,
    frame: Vec<f32>,
    played: Vec<f32>,
    muted: bool,
    heard_microphone: bool,
    packets: mpsc::Sender<Vec<u8>>,
}

/// One call's audio, shared by the sound callbacks and the network task.
#[derive(Clone)]
pub struct Voice(Arc<Mutex<Inner>>);

impl Voice {
    /// `packets` receives one encoded 20 ms frame at a time.
    pub fn new(muted: bool, packets: mpsc::Sender<Vec<u8>>) -> Option<Self> {
        let stream = StreamConfig::new(RATE as u32, 1);
        let processing = AudioProcessing::builder()
            .config(Config {
                echo_canceller: Some(EchoCanceller::default()),
                noise_suppression: Some(NoiseSuppression::default()),
                gain_controller2: Some(GainController2 {
                    adaptive_digital: Some(AdaptiveDigital::default()),
                    ..Default::default()
                }),
                ..Default::default()
            })
            .capture_config(stream)
            .render_config(stream)
            .build();
        Some(Self(Arc::new(Mutex::new(Inner {
            processing,
            jitter: Jitter::new()?,
            encoder: Encoder::new(BITRATE)?,
            captured: Vec::with_capacity(BLOCK * 4),
            frame: Vec::with_capacity(FRAME),
            played: Vec::with_capacity(BLOCK * 4),
            muted,
            heard_microphone: false,
            packets,
        }))))
    }
    fn lock(&self) -> MutexGuard<'_, Inner> {
        // A panic in one callback must not end the call for the other side.
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn receive(&self, sequence: u16, payload: &[u8]) {
        self.lock().jitter.push(sequence, payload);
    }
    pub fn set_muted(&self, muted: bool) {
        self.lock().muted = muted;
    }
    /// How loud the other side has been since the last call, 0..1.
    pub fn take_level(&self) -> f32 {
        self.lock().jitter.take_peak()
    }

    /// Whether the microphone has delivered anything since the last call.
    pub fn take_microphone_alive(&self) -> bool {
        std::mem::take(&mut self.lock().heard_microphone)
    }

    /// The speaker wants samples. Always fills `out`.
    pub fn play(&self, out: &mut [f32]) {
        let inner = &mut *self.lock();
        while inner.played.len() < out.len() {
            let mut block = [0f32; BLOCK];
            inner.jitter.pull(&mut block);
            // The echo canceller needs to know what the speaker is about to play.
            let mut rendered = [0f32; BLOCK];
            if inner
                .processing
                .process_render_f32(&[&block], &mut [&mut rendered])
                .is_err()
            {
                rendered = block;
            }
            inner.played.extend_from_slice(&rendered);
        }
        out.copy_from_slice(&inner.played[..out.len()]);
        inner.played.drain(..out.len());
    }

    /// The microphone has samples, any number of them.
    pub fn capture(&self, samples: &[f32]) {
        let inner = &mut *self.lock();
        inner.heard_microphone |= !samples.is_empty();
        inner.captured.extend_from_slice(samples);
        let mut start = 0;
        while inner.captured.len() - start >= BLOCK {
            let mut clean = [0f32; BLOCK];
            let block = &inner.captured[start..start + BLOCK];
            start += BLOCK;
            // Never fall back to the raw microphone here: that would send echo.
            let failed = inner
                .processing
                .process_capture_f32(&[block], &mut [&mut clean])
                .is_err();
            if failed || inner.muted {
                clean.fill(0.0);
            }
            inner.frame.extend_from_slice(&clean);
            if inner.frame.len() >= FRAME {
                if let Ok(frame) = <&[f32; FRAME]>::try_from(&inner.frame[..FRAME]) {
                    if let Some(packet) = inner.encoder.encode(frame) {
                        // A stalled network drops audio; it must not stall the mic.
                        let _ = inner.packets.try_send(packet);
                    }
                }
                inner.frame.clear();
            }
        }
        inner.captured.drain(..start);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn power(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }
    /// Speech-like: noise bursts, so the canceller has something to lock on to.
    fn speech(length: usize, seed: u32) -> Vec<f32> {
        let mut state = seed;
        let mut low = 0f32;
        (0..length)
            .map(|index| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let noise = state as f32 / u32::MAX as f32 - 0.5;
                low += (noise - low) * 0.2;
                let syllable = (index as f32 / RATE as f32 * 4.0 * std::f32::consts::PI)
                    .sin()
                    .max(0.0);
                low * syllable * 0.9
            })
            .collect()
    }
    fn decode(packets: &mut mpsc::Receiver<Vec<u8>>) -> Vec<f32> {
        let mut decoder = super::super::opus::Decoder::new().unwrap();
        let mut out = Vec::new();
        while let Ok(packet) = packets.try_recv() {
            out.extend(decoder.decode(&packet).unwrap());
        }
        out
    }

    #[test]
    fn muting_sends_silence_but_keeps_sending() {
        let (sender, mut packets) = mpsc::channel(1000);
        let voice = Voice::new(true, sender).unwrap();
        for chunk in speech(RATE, 7).chunks(333) {
            voice.capture(chunk);
        }
        let heard = decode(&mut packets);
        assert!(heard.len() >= RATE - 2 * FRAME);
        assert!(power(&heard) < 0.0005, "{}", power(&heard));
        voice.set_muted(false);
        for chunk in speech(RATE, 9).chunks(1024) {
            voice.capture(chunk);
        }
        assert!(power(&decode(&mut packets)) > 0.01);
    }

    /// The far side plays from the speaker into the microphone. Little of it may
    /// go back out, whatever the delay between the two.
    #[test]
    fn cancels_the_speaker_out_of_the_microphone() {
        let (far_sender, mut far) = mpsc::channel(5000);
        let far_voice = Voice::new(false, far_sender).unwrap();
        for chunk in speech(RATE * 12, 42).chunks(BLOCK) {
            far_voice.capture(chunk);
        }
        let mut sequence = 0u16;
        let (sender, mut packets) = mpsc::channel(5000);
        let voice = Voice::new(false, sender).unwrap();
        let delay = RATE * 80 / 1000;
        let mut air = std::collections::VecDeque::from(vec![0f32; delay]);
        let mut echo = Vec::new();
        for step in 0..1200 {
            if step % 2 == 0 {
                if let Ok(packet) = far.try_recv() {
                    voice.receive(sequence, &packet);
                    sequence = sequence.wrapping_add(1);
                }
            }
            let mut speaker = [0f32; BLOCK];
            voice.play(&mut speaker);
            air.extend(speaker.iter().map(|s| s * 0.4));
            let microphone: Vec<f32> = air.drain(..BLOCK).collect();
            echo.extend_from_slice(&microphone);
            voice.capture(&microphone);
        }
        let sent = decode(&mut packets);
        let tail = RATE * 6;
        let (before, after) = (power(&echo[tail..]), power(&sent[tail..]));
        assert!(before > 0.005, "the test speaker was silent: {before}");
        assert!(after < before * 0.1, "echo {before} came back as {after}");
    }
}
