//! Turns packets that arrive late, twice or out of order into steady audio.
use super::opus::{Decoder, FRAME};
use std::collections::{BTreeMap, VecDeque};

/// Packets held back before playing, one per 20 ms.
const MIN_TARGET: usize = 2;
const MAX_TARGET: usize = 12;
/// Past this many packets the audio is stale: jump to the newest.
const MAX_HELD: usize = 50;
/// Concealed frames in a row before going silent (100 ms).
const MAX_CONCEALED: usize = 5;
/// Clean frames before the delay shrinks by one packet (5 s).
const RELAX_AFTER: usize = 250;

pub struct Jitter {
    decoder: Decoder,
    packets: BTreeMap<u64, Vec<u8>>,
    /// Highest sequence number seen, extended past 16 bits.
    highest: Option<u64>,
    next: u64,
    playing: bool,
    target: usize,
    concealed: usize,
    clean: usize,
    pcm: VecDeque<f32>,
    peak: f32,
}

impl Jitter {
    pub fn new() -> Option<Self> {
        Some(Self {
            decoder: Decoder::new()?,
            packets: BTreeMap::new(),
            highest: None,
            next: 0,
            playing: false,
            target: MIN_TARGET + 1,
            concealed: 0,
            clean: 0,
            pcm: VecDeque::new(),
            peak: 0.0,
        })
    }

    pub fn push(&mut self, sequence: u16, payload: &[u8]) {
        let extended = match self.highest {
            // Leave room below, so an early reordered packet cannot underflow.
            None => u64::from(sequence) + (1 << 16),
            Some(highest) => {
                let step = sequence.wrapping_sub(highest as u16) as i16;
                highest.saturating_add_signed(i64::from(step))
            }
        };
        // A jump this large is a new stream, not loss.
        if self
            .highest
            .is_some_and(|highest| extended.abs_diff(highest) > 1000)
        {
            self.packets.clear();
            self.playing = false;
        }
        self.highest = Some(self.highest.map_or(extended, |highest| {
            if self.packets.is_empty() && !self.playing {
                extended
            } else {
                highest.max(extended)
            }
        }));
        if self.playing && extended < self.next {
            // Too late to play. Wait a little longer from now on.
            self.grow();
            return;
        }
        self.packets.insert(extended, payload.to_vec());
        if self.packets.len() > MAX_HELD {
            while self.packets.len() > self.target {
                self.packets.pop_first();
            }
            if let Some((&first, _)) = self.packets.first_key_value() {
                self.next = first;
            }
        }
    }

    fn grow(&mut self) {
        self.target = (self.target + 1).min(MAX_TARGET);
        self.clean = 0;
    }

    /// Loudest sample since the last call, 0..1.
    pub fn take_peak(&mut self) -> f32 {
        std::mem::take(&mut self.peak).min(1.0)
    }

    pub fn pull(&mut self, out: &mut [f32]) {
        while self.pcm.len() < out.len() {
            match self.decode_next() {
                Some(samples) => self.pcm.extend(samples),
                None => self.pcm.extend(std::iter::repeat_n(0.0, FRAME)),
            }
        }
        let ready = self.pcm.drain(..out.len());
        for (slot, sample) in out.iter_mut().zip(ready) {
            *slot = sample;
            self.peak = self.peak.max(sample.abs());
        }
    }

    fn decode_next(&mut self) -> Option<Vec<f32>> {
        if !self.playing {
            if self.packets.len() < self.target {
                return self.conceal();
            }
            self.next = *self.packets.first_key_value()?.0;
            self.playing = true;
        }
        // Clock drift or a burst left too much queued: drop a frame, but keep
        // feeding the decoder so the next one still sounds right.
        if self.packets.len() > self.target + 3 {
            if let Some(packet) = self.packets.remove(&self.next) {
                let _ = self.decoder.decode(&packet);
                self.next += 1;
            }
        }
        if let Some(packet) = self.packets.remove(&self.next) {
            self.next += 1;
            self.concealed = 0;
            self.clean += 1;
            if self.clean >= RELAX_AFTER {
                self.clean = 0;
                self.target = (self.target - 1).max(MIN_TARGET);
            }
            // Damaged packets count as lost.
            return match self.decoder.decode(&packet) {
                Some(samples) => Some(samples),
                None => self.decoder.conceal(),
            };
        }
        if self.packets.is_empty() {
            // Ran dry. Build the delay back up before playing again.
            self.playing = false;
            self.grow();
            return self.conceal();
        }
        let lost = self.next;
        self.next += 1;
        if let Some(following) = self.packets.get(&(lost + 1)) {
            return self.decoder.recover(following);
        }
        self.conceal()
    }

    fn conceal(&mut self) -> Option<Vec<f32>> {
        if self.highest.is_none() || self.concealed >= MAX_CONCEALED {
            return None;
        }
        self.concealed += 1;
        self.decoder.conceal()
    }
}

#[cfg(test)]
mod tests {
    use super::super::opus::{Encoder, RATE};
    use super::*;

    fn tone(count: usize) -> Vec<Vec<u8>> {
        let mut encoder = Encoder::new(32_000).unwrap();
        (0..count)
            .map(|packet| {
                let mut frame = [0f32; FRAME];
                for (index, sample) in frame.iter_mut().enumerate() {
                    let time = (packet * FRAME + index) as f32 / RATE as f32;
                    *sample = (time * 440.0 * std::f32::consts::TAU).sin() * 0.5;
                }
                encoder.encode(&frame).unwrap()
            })
            .collect()
    }
    fn power(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }
    /// Plays 20 ms per arrival step; each step lists the packets that arrive.
    fn play(first: u16, arrivals: &[Vec<usize>]) -> Vec<f32> {
        let packets = tone(arrivals.iter().flatten().max().unwrap() + 1);
        let mut jitter = Jitter::new().unwrap();
        let mut heard = Vec::new();
        for step in arrivals {
            for &index in step {
                jitter.push(first.wrapping_add(index as u16), &packets[index]);
            }
            let mut out = [0f32; FRAME];
            jitter.pull(&mut out);
            heard.extend(out);
        }
        heard
    }

    #[test]
    fn plays_a_clean_stream_across_the_sequence_wrap() {
        let heard = play(u16::MAX - 20, &(0..60).map(|i| vec![i]).collect::<Vec<_>>());
        assert!((power(&heard[FRAME * 10..]) - 0.35).abs() < 0.05);
    }
    #[test]
    fn hides_lost_reordered_and_repeated_packets() {
        let mut steps: Vec<Vec<usize>> = (0..80).map(|i| vec![i]).collect();
        for lost in [20, 35, 50] {
            steps[lost].clear();
        }
        steps.swap(25, 26);
        steps[40] = vec![40, 40, 39];
        let heard = play(100, &steps);
        for (index, frame) in heard.chunks(FRAME).enumerate().skip(10) {
            assert!(
                power(frame) > 0.05,
                "dropout at frame {index}: {}",
                power(frame)
            );
        }
        assert!(power(&heard[FRAME * 10..]) > 0.3);
    }
    #[test]
    fn goes_silent_when_the_stream_stops_and_comes_back() {
        let mut steps: Vec<Vec<usize>> = (0..30).map(|i| vec![i]).collect();
        steps.extend(std::iter::repeat_n(vec![], 30));
        steps.extend((30..60).map(|i| vec![i]));
        let heard = play(0, &steps);
        assert!(power(&heard[FRAME * 45..FRAME * 58]) < 0.001);
        assert!(power(&heard[FRAME * 72..]) > 0.3);
    }
    #[test]
    fn a_burst_after_a_stall_does_not_leave_the_call_running_late() {
        let packets = tone(400);
        let mut jitter = Jitter::new().unwrap();
        let mut out = [0f32; FRAME];
        for (index, packet) in packets.iter().enumerate() {
            // Everything from the first second lands at once.
            if index < 50 {
                jitter.push(index as u16, packet);
                continue;
            }
            jitter.push(index as u16, packet);
            jitter.pull(&mut out);
        }
        assert!(
            jitter.packets.len() <= jitter.target + 3,
            "{}",
            jitter.packets.len()
        );
    }
    #[test]
    fn survives_garbage() {
        let mut jitter = Jitter::new().unwrap();
        let mut out = [0f32; 700];
        for index in 0..3000u32 {
            let bytes: Vec<u8> = (0..index % 90).map(|b| (b * index * 31) as u8).collect();
            jitter.push((index * 7919) as u16, &bytes);
            jitter.pull(&mut out);
            assert!(out.iter().all(|s| s.is_finite()));
        }
        assert!(jitter.packets.len() <= MAX_HELD);
    }
}
