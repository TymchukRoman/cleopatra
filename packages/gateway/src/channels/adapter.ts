import type { CapabilityState } from '@cleo/shared';

/**
 * One interface, two implementations (D-10).
 *
 * Building both adapters from day one is the only way to know the abstraction is
 * real — a channel interface with a single implementation is an untested assumption.
 * Every shared control (allowlist, rate limit, command dispatch) lives in the gate
 * and the router, not in here, so it cannot be implemented for one channel and
 * forgotten for the other.
 */

export interface InboundMessage {
  channel: ChannelId;
  senderId: string;
  username?: string;
  isGroup: boolean;
  text: string;
  /** Stable per-message id, used as the queue dedupe key (Concerns §12). */
  messageId: string;
  replyTo: (text: string) => Promise<void>;
  typing?: () => Promise<void>;
}

export type ChannelId = 'telegram' | 'discord';

export interface ChannelAdapter {
  readonly id: ChannelId;
  /** Owner-facing name (Design §10). */
  readonly label: string;
  /** Never throws when unconfigured — that is a state, not an error (D-36). */
  capability(): CapabilityState;
  start(onMessage: (msg: InboundMessage) => Promise<void>): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
}
