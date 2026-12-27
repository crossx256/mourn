import type { DesktopCallSnapshot } from 'src/calls/desktopWindow';
import type { MachineState } from 'src/calls/callMachine';
import type { EndReason, QualityBucket, ServerCall } from 'src/calls/types';

type CallPeer = {
  username?: string;
  profile?: { displayName?: string | null; profilePicture?: string | null } | null;
};
type CallSource = {
  state: MachineState;
  call: ServerCall | null;
  error: string | null;
  muted: boolean;
  speaker: boolean;
  sessionRelay: boolean;
  android: boolean;
  canCall: boolean;
  stats: { relayed: boolean; qualityBucket: QualityBucket | null; level: number } | null;
};
type CallLink = { id: string; senderId: string; sender?: unknown; receiver?: unknown };

/** Everything the call screen shows, as plain data that can cross windows. */
export function callSnapshot(
  source: CallSource,
  links: readonly CallLink[],
  userId: string | undefined,
): DesktopCallSnapshot {
  const { state, call, stats } = source;
  const role = 'role' in state ? state.role : null;
  const link = call ? links.find((row) => row.id === call.linkId) : undefined;
  const peer = (link ? (link.senderId === userId ? link.receiver : link.sender) : null) as
    | CallPeer
    | null
    | undefined;
  const peerName = peer?.profile?.displayName || peer?.username || 'voice call';
  return {
    phase: state.phase,
    role,
    incoming: state.phase === 'RINGING' || role === 'callee',
    peerName,
    initials:
      peerName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('') || '?',
    avatarUrl: peer?.profile?.profilePicture || '',
    callId: call?.id ?? null,
    linkId: call?.linkId ?? null,
    answeredAt: call?.answeredAt ?? null,
    muted: Boolean(source.muted),
    speaker: Boolean(source.speaker),
    sessionRelay: Boolean(source.sessionRelay),
    relayed: stats ? stats.relayed : null,
    qualityBucket: stats ? stats.qualityBucket : null,
    level: stats?.level ?? 0,
    error: source.error,
    reason: state.phase === 'ENDED' ? ((state.reason as EndReason | undefined) ?? null) : null,
    canCall: source.canCall,
    android: Boolean(source.android),
  };
}

/** Rang here and nobody picked up, whether it timed out or the caller gave up. */
export function isMissedCall(call: ServerCall, userId: string | undefined): boolean {
  if (call.callerId === userId || call.answeredAt) return false;
  return (
    call.state === 'MISSED' ||
    call.state === 'CANCELLED' ||
    call.endReason === 'timeout' ||
    call.endReason === 'cancelled'
  );
}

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
  SOUND_SERVER_UNAVAILABLE: 'The audio server (PulseAudio or PipeWire) is unavailable.',
  NO_OUTPUT: 'No speaker output was found.',
};
const supportNotes: Record<string, string> = {
  SOUND_SERVER_UNAVAILABLE: 'voice calls need PulseAudio or PipeWire, and no sound server is reachable.',
  NO_MICROPHONE: 'voice calls need a microphone, and none was found.',
  NO_OUTPUT: 'voice calls need a speaker or output device, and none was found.',
  NATIVE_IPC_UNAVAILABLE: 'voice calls are unavailable: the desktop audio bridge did not respond.',
};
export function supportMessage(code?: string | null): string {
  return (code && supportNotes[code]) || "voice calls don't work on this device yet.";
}
export function callErrorMessage(error: unknown): string {
  if (typeof error === 'string' && callErrors[error]) return callErrors[error];
  const code = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code;
  if (typeof code === 'string' && callErrors[code]) return callErrors[code];
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (callErrors[message]) return callErrors[message];
  return 'Call unavailable. Check your connection and device permissions.';
}
