import type { CapabilityState } from '@cleo/shared';
import type { CartoucheButton } from './cartouche.js';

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

/**
 * A message Cleopatra starts, rather than one she answers.
 *
 * This is what makes her proactive at all: a digest, a due reminder, and an
 * approval cartouche are all things she has to say when nobody asked. Without it
 * the scheduler has nowhere to deliver, which is exactly why the scheduler sat
 * unwired — a cron job whose output has no destination is a cron job with no
 * reason to exist.
 */
export interface OutboundCard {
  text: string;
  /** Rendered as an inline keyboard where the platform has one. */
  buttons?: CartoucheButton[];
}

/**
 * A handle on a card that has been delivered, so it can be edited in place once
 * it is decided. Chat history that shows an approval as pending forever is a
 * history that lies (Design §9).
 */
export interface DeliveredCard {
  channel: ChannelId;
  ref: string;
}

/** Returns the card's replacement text, or null to leave it alone. */
export type DecisionHandler = (value: string) => Promise<string | null>;

export interface ChannelAdapter {
  readonly id: ChannelId;
  /** Owner-facing name (Design §10). */
  readonly label: string;
  /** Never throws when unconfigured — that is a state, not an error (D-36). */
  capability(): CapabilityState;
  start(onMessage: (msg: InboundMessage) => Promise<void>): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;

  /**
   * Delivers a message the owner did not ask for. Returns a handle when the
   * platform can edit it later, null when it cannot — and null when the channel
   * is not running, which is a state rather than a failure (D-36).
   */
  notifyOwner(card: OutboundCard): Promise<DeliveredCard | null>;

  /** Replaces a delivered card's text and removes its buttons. */
  resolveCard(ref: string, text: string): Promise<void>;

  /** Registers the button handler. Called once, before start(). */
  onDecision(handler: DecisionHandler): void;
}
