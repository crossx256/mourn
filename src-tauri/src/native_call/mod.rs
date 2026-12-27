//! Voice calls for the Linux desktop. Most distributions build WebKitGTK
//! without WebRTC, so the webview cannot place a call there. This runs the same
//! call natively and leaves signalling to the page, as on every other platform.
mod call;
mod jitter;
mod opus;
mod pulse;
mod voice;

use call::{Call, Candidate, Event, Events, IceServer, OpenDevice};
use pulse::Microphone;
use serde::Deserialize;
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::ipc::Channel;
use tauri::State;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOptions {
    ice_servers: Vec<IceServer>,
    always_relay: bool,
    muted: bool,
    attempt: u32,
    mic_device_id: Option<String>,
}

#[derive(Default)]
struct Slot {
    /// Bumped whenever the page lets go, so a call still being set up for it
    /// cannot take the microphone afterwards.
    generation: u64,
    issued: u32,
    current: Option<(u32, Arc<Call>)>,
}

/// There is only ever one call.
#[derive(Default)]
pub struct NativeCalls(Mutex<Slot>);

impl NativeCalls {
    fn slot(&self) -> MutexGuard<'_, Slot> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
    fn get(&self, id: u32) -> Result<Arc<Call>, &'static str> {
        match &self.slot().current {
            Some((current, call)) if *current == id => Ok(call.clone()),
            _ => Err("MEDIA_CLOSED"),
        }
    }
    /// Hangs up whatever is running. The page was reloaded or is going away.
    pub fn close_all(&self) {
        let call = {
            let mut slot = self.slot();
            slot.generation += 1;
            slot.current.take()
        };
        if let Some((_, call)) = call {
            tauri::async_runtime::spawn(async move { call.close().await });
        }
    }
}

#[tauri::command]
pub async fn native_call_support() -> bool {
    pulse::available().await
}

#[tauri::command]
pub async fn native_call_status() -> pulse::Status {
    pulse::status().await
}

#[tauri::command]
pub async fn native_call_microphones() -> Result<Vec<Microphone>, &'static str> {
    pulse::microphones().await
}

#[tauri::command]
pub async fn native_call_open(
    calls: State<'_, NativeCalls>,
    options: OpenOptions,
    events: Channel<Event>,
) -> Result<u32, &'static str> {
    calls.close_all();
    let generation = calls.slot().generation;
    let microphone = options.mic_device_id.filter(|id| !id.is_empty());
    let device: OpenDevice = Box::new(move |voice| Box::pin(pulse::open(voice, microphone)));
    let emit: Events = Arc::new(move |event| drop(events.send(event)));
    let call = Call::new(
        options.ice_servers,
        options.always_relay,
        options.muted,
        options.attempt,
        device,
        emit,
    )
    .await?;
    let call = Arc::new(call);
    let stored = {
        let mut slot = calls.slot();
        if slot.generation == generation {
            slot.issued += 1;
            slot.current = Some((slot.issued, call.clone()));
            Some(slot.issued)
        } else {
            None
        }
    };
    match stored {
        Some(id) => Ok(id),
        None => {
            call.close().await;
            Err("MEDIA_CLOSED")
        }
    }
}

#[tauri::command]
pub async fn native_call_offer(
    calls: State<'_, NativeCalls>,
    id: u32,
) -> Result<String, &'static str> {
    calls.get(id)?.offer().await
}

#[tauri::command]
pub async fn native_call_accept(
    calls: State<'_, NativeCalls>,
    id: u32,
    sdp: String,
    attempt: u32,
) -> Result<String, &'static str> {
    calls.get(id)?.accept(sdp, attempt).await
}

#[tauri::command]
pub async fn native_call_answer(
    calls: State<'_, NativeCalls>,
    id: u32,
    sdp: String,
) -> Result<(), &'static str> {
    calls.get(id)?.answer(sdp).await
}

#[tauri::command]
pub async fn native_call_ice(
    calls: State<'_, NativeCalls>,
    id: u32,
    candidate: Candidate,
) -> Result<(), &'static str> {
    calls.get(id)?.add_ice(candidate).await;
    Ok(())
}

#[tauri::command]
pub async fn native_call_restart(
    calls: State<'_, NativeCalls>,
    id: u32,
    ice_servers: Option<Vec<IceServer>>,
    attempt: u32,
) -> Result<String, &'static str> {
    calls.get(id)?.restart(ice_servers, attempt).await
}

#[tauri::command]
pub fn native_call_mute(calls: State<'_, NativeCalls>, id: u32, muted: bool) {
    if let Ok(call) = calls.get(id) {
        call.set_muted(muted);
    }
}

#[tauri::command]
pub async fn native_call_close(calls: State<'_, NativeCalls>, id: u32) -> Result<(), &'static str> {
    let call = {
        let mut slot = calls.slot();
        match slot.current.take_if(|(current, _)| *current == id) {
            Some((_, call)) => call,
            None => return Ok(()),
        }
    };
    call.close().await;
    Ok(())
}
