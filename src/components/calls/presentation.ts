import type { ServerCall } from 'src/calls/types';

const endLabels: Record<string, string> = {
  normal: 'Call ended', declined: 'Declined', busy: 'Busy', timeout: 'No answer',
  failed: 'Could not connect', unavailable: 'Calls unavailable', cancelled: 'Cancelled',
  'answered-elsewhere': 'Answered on another device', 'link-severed': 'Link closed',
  'link-expired': 'Link expired', 'device-revoked': 'Device access revoked',
  ineligible: 'Contact unavailable', lost: 'Connection lost', 'max-duration': 'Call ended (4 hour limit)',
};
export function endLabel(reason: string, incoming = false): string {
  return reason === 'timeout' && incoming ? 'Missed call' : (endLabels[reason] ?? 'Call ended');
}
export function callDuration(call: Pick<ServerCall, 'answeredAt' | 'endedAt'>, now = Date.now()): string {
  const start = Date.parse(call.answeredAt ?? '');
  const end = call.endedAt ? Date.parse(call.endedAt) : now;
  const seconds = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.floor((end - start) / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
export function historyStatus(call: ServerCall, incoming: boolean): string {
  if (call.endReason) return endLabel(call.endReason, incoming);
  return ({ RINGING: 'Unanswered', ACTIVE: 'In progress', ENDED: 'Call ended', MISSED: incoming ? 'Missed call' : 'No answer', DECLINED: 'Declined', BUSY: 'Busy', CANCELLED: 'Cancelled', FAILED: 'Could not connect' } as Record<string, string>)[call.state] ?? 'Call ended';
}
const phaseLabels: Record<string, string> = {
  IDLE: '', DIALING: 'Calling…', RINGING: 'Incoming voice call', ACCEPTING: 'Accepting…',
  CONNECTING: 'Connecting…', ACTIVE: 'Connected', RESTARTING: 'Reconnecting…',
};
export function callStatusLabel(phase: string, reason: string | null, incoming: boolean, error: string | null = null): string {
  if (error) return error;
  if (phase === 'ENDED') return endLabel(reason ?? 'normal', incoming);
  return phaseLabels[phase] ?? '';
}
const callErrors: Record<string, string> = {
  DEVICE_BINDING_REQUIRED: 'This device is not bound to your account. Sign in again.',
  CALLS_DISABLED: 'Voice calls are disabled by the server.',
  CALLS_UNAVAILABLE: 'Voice calls are unavailable right now.',
  NO_ACTIVE_LINK: 'This conversation is no longer active.',
  PEER_BUSY: 'They are on another call.',
  PEER_UNAVAILABLE: 'No available device to ring for this contact.',
  RATE_LIMITED: 'Too many call attempts. Try again later.',
  INVALID_REQUEST: 'The call request was rejected.',
  NOT_PARTICIPANT: 'You are not a participant in this call.',
  ANSWERED_ELSEWHERE: 'Answered on another device.',
  CALL_ENDED: 'The call has already ended.',
  CALL_FRESH_RING_REQUIRED: 'This call is no longer ringing.',
  SIGNAL_OFFLINE: 'The other side is offline.',
  TURN_UNAVAILABLE: 'Relay service is unavailable.',
  UNAVAILABLE: 'Voice calls are unavailable right now.',
  CALL_TRANSPORT_UNAVAILABLE: 'Secure call channel is unavailable.',
  MICROPHONE_DENIED: 'Microphone permission is required. Allow microphone access and try again.',
  MICROPHONE_UNAVAILABLE: 'No microphone was found.',
  MICROPHONE_ENDED: 'The microphone disconnected.',
  MEDIA_FAILED: 'Could not access the microphone.',
  OPUS_UNAVAILABLE: 'Audio codec is unavailable on this device.',
  AUDIO_PLAYBACK_BLOCKED: 'Click the call window to enable audio playback.',
};
export function callErrorMessage(error: unknown): string {
  if (typeof error === 'string' && callErrors[error]) return callErrors[error];
  const code = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code;
  if (typeof code === 'string' && callErrors[code]) return callErrors[code];
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (callErrors[message]) return callErrors[message];
  return 'Call unavailable. Check your connection and device permissions.';
}
