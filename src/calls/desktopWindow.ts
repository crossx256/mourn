import type { ClientCallState, EndReason, QualityBucket } from 'src/calls/types';
import type { Appearance } from 'src/theme/preferences';

/** Serializable call state mirrored from the main window into the Tauri call window. */
export interface DesktopCallSnapshot {
  phase: ClientCallState;
  role: 'caller' | 'callee' | null;
  incoming: boolean;
  peerName: string;
  initials: string;
  avatarUrl: string;
  callId: string | null;
  linkId: string | null;
  answeredAt: string | null;
  muted: boolean;
  speaker: boolean;
  sessionRelay: boolean;
  relayed: boolean | null;
  qualityBucket: QualityBucket | null;
  /** How loud the other person is right now, 0..1. */
  level: number;
  error: string | null;
  reason: EndReason | null;
  canCall: boolean;
  android: boolean;
  /** Validated device appearance only; never the full theme store. */
  appearance?: Appearance;
}

/** Commands the call window may send back to the window that owns the call engine. */
export const CALL_WINDOW_COMMANDS = ['accept', 'decline', 'hangup', 'mute', 'speaker'] as const;
export type CallWindowCommand = (typeof CALL_WINDOW_COMMANDS)[number];
