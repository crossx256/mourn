/**
 * Bounded, local call stage codes for support and media diagnosis.
 *
 * Only fixed stage names, attempt numbers and sanitized enum-like codes are
 * retained. Never put SDP, addresses, device labels, credentials or audio here.
 */
export type CallStage =
  | 'NATIVE_SUPPORT_REPROBE'
  | 'NATIVE_SUPPORT_READY'
  | 'NATIVE_SUPPORT_IPC_UNAVAILABLE'
  | 'NATIVE_SUPPORT_SOUND_SERVER_UNAVAILABLE'
  | 'NATIVE_SUPPORT_NO_MICROPHONE'
  | 'NATIVE_SUPPORT_NO_OUTPUT'
  | 'NATIVE_SUPPORT_UNAVAILABLE'
  | 'BROWSER_SUPPORT_READY'
  | 'BROWSER_SUPPORT_UNAVAILABLE'
  | 'BROWSER_FALLBACK_READY'
  | 'SUPPORT_UNAVAILABLE'
  | 'NATIVE_OPEN_REQUESTED'
  | 'NATIVE_OPEN_READY'
  | 'NATIVE_OPEN_FAILED'
  | 'NATIVE_OFFER_SENT'
  | 'NATIVE_ACCEPT_SENT'
  | 'NATIVE_ANSWER_APPLIED'
  | 'NATIVE_RESTART'
  | 'NATIVE_MUTE'
  | 'NATIVE_MUTE_FAILED'
  | 'NATIVE_CLOSE'
  | 'MEDIA_EVENT_ERROR'
  | 'OFFER_SENT'
  | 'OFFER_RECEIVED'
  | 'ANSWER_SENT'
  | 'ANSWER_RECEIVED'
  | 'MEDIA_CONNECTED'
  | 'MEDIA_DISCONNECTED'
  | 'MEDIA_FAILED'
  | 'MEDIA_ERROR'
  | 'MEDIA_AUDIO_RECEIVED'
  | 'MEDIA_ROUTE_DIRECT'
  | 'MEDIA_ROUTE_RELAY'
  | 'CALL_ENDED';

export interface CallDiagnostic {
  stage: CallStage;
  attempt?: number;
  code?: string;
  at: number;
}

const LIMIT = 64;
const entries: CallDiagnostic[] = [];

export function recordCallStage(
  stage: CallStage,
  detail: { attempt?: number; code?: string } = {},
): void {
  const entry: CallDiagnostic = { stage, at: Date.now() };
  if (typeof detail.attempt === 'number' && Number.isInteger(detail.attempt) && detail.attempt >= 0 && detail.attempt <= 1_000_000) {
    entry.attempt = detail.attempt;
  }
  if (detail.code && /^[A-Z][A-Z0-9_]{0,47}$/.test(detail.code)) {
    entry.code = detail.code;
  }
  entries.push(entry);
  if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT);
  const mode = (import.meta as { env?: { MODE?: string } }).env?.MODE;
  if (mode !== 'test' && typeof console !== 'undefined' && typeof console.debug === 'function') {
    const details = [
      entry.attempt === undefined ? '' : `attempt=${entry.attempt}`,
      entry.code ? `code=${entry.code}` : '',
    ].filter(Boolean);
    console.debug('[CallStage]', stage, ...details);
  }
}

export function callDiagnostics(): readonly CallDiagnostic[] {
  return entries.map(entry => ({ ...entry }));
}

export function clearCallDiagnostics(): void {
  entries.length = 0;
}
