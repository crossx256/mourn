//! Safe wrapper around the libopus port, limited to what a call needs:
//! 48 kHz mono, 20 ms frames out, any legal packet in.
use unsafe_libopus as ffi;

pub const RATE: usize = 48_000;
/// 20 ms at 48 kHz.
pub const FRAME: usize = RATE / 50;
/// Longest audio one Opus packet can carry (120 ms).
const MAX_PACKET_SAMPLES: usize = RATE * 120 / 1000;
const MAX_PACKET_BYTES: usize = 1275;

pub struct Encoder(*mut ffi::OpusEncoder);
// SAFETY: the state is a plain heap allocation owned by this value alone, and
// every use goes through `&mut self`.
unsafe impl Send for Encoder {}

impl Encoder {
    pub fn new(bitrate: i32) -> Option<Self> {
        let mut error = 0;
        // SAFETY: arguments are valid constants; the result is checked below.
        let state = unsafe {
            ffi::opus_encoder_create(RATE as i32, 1, ffi::OPUS_APPLICATION_VOIP, &mut error)
        };
        if state.is_null() || error != ffi::OPUS_OK {
            return None;
        }
        // SAFETY: `state` is a live encoder and each request takes one i32.
        unsafe {
            ffi::opus_encoder_ctl!(state, ffi::OPUS_SET_BITRATE_REQUEST, bitrate);
            ffi::opus_encoder_ctl!(state, ffi::OPUS_SET_INBAND_FEC_REQUEST, 1i32);
            ffi::opus_encoder_ctl!(state, ffi::OPUS_SET_PACKET_LOSS_PERC_REQUEST, 10i32);
        }
        Some(Self(state))
    }

    /// Encodes exactly one 20 ms frame.
    pub fn encode(&mut self, frame: &[f32; FRAME]) -> Option<Vec<u8>> {
        let mut out = vec![0u8; MAX_PACKET_BYTES];
        // SAFETY: `frame` holds FRAME mono samples and `out` its stated length.
        let written = unsafe {
            ffi::opus_encode_float(
                self.0,
                frame.as_ptr(),
                FRAME as i32,
                out.as_mut_ptr(),
                out.len() as i32,
            )
        };
        out.truncate(usize::try_from(written).ok()?);
        Some(out)
    }
}
impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: created by opus_encoder_create and destroyed only here.
        unsafe { ffi::opus_encoder_destroy(self.0) }
    }
}

pub struct Decoder(*mut ffi::OpusDecoder);
// SAFETY: as for `Encoder`.
unsafe impl Send for Decoder {}

impl Decoder {
    pub fn new() -> Option<Self> {
        let mut error = 0;
        // SAFETY: arguments are valid constants; the result is checked below.
        let state = unsafe { ffi::opus_decoder_create(RATE as i32, 1, &mut error) };
        (!state.is_null() && error == ffi::OPUS_OK).then_some(Self(state))
    }

    /// Decodes a packet, however long it is.
    pub fn decode(&mut self, packet: &[u8]) -> Option<Vec<f32>> {
        if packet.is_empty() {
            return None;
        }
        self.run(Some(packet), MAX_PACKET_SAMPLES, false)
    }

    /// Rebuilds a lost frame from the spare copy inside the packet after it.
    pub fn recover(&mut self, next: &[u8]) -> Option<Vec<f32>> {
        if next.is_empty() {
            return self.conceal();
        }
        self.run(Some(next), FRAME, true)
    }

    /// Fills one lost 20 ms frame from what came before it.
    pub fn conceal(&mut self) -> Option<Vec<f32>> {
        self.run(None, FRAME, false)
    }

    fn run(&mut self, packet: Option<&[u8]>, samples: usize, fec: bool) -> Option<Vec<f32>> {
        let mut out = vec![0f32; samples];
        let (data, len) = match packet {
            Some(bytes) => (bytes.as_ptr(), i32::try_from(bytes.len()).ok()?),
            None => (std::ptr::null(), 0),
        };
        // SAFETY: `data`/`len` describe one live slice (or a null packet, which
        // means concealment) and `out` holds `samples` mono samples.
        let decoded = unsafe {
            ffi::opus_decode_float(
                &mut *self.0,
                data,
                len,
                out.as_mut_ptr(),
                samples as i32,
                i32::from(fec),
            )
        };
        out.truncate(usize::try_from(decoded).ok().filter(|n| *n > 0)?);
        Some(out)
    }
}
impl Drop for Decoder {
    fn drop(&mut self) {
        // SAFETY: created by opus_decoder_create and destroyed only here.
        unsafe { ffi::opus_decoder_destroy(self.0) }
    }
}
