// Ported from infra/relay/src/agentActivity/agentActivityAlerts.ts and
// agentActivityPayloads.ts. The relay decides on aggregates it receives from
// every environment; this server only sees its own threads, so the decision is
// per thread phase transition instead.
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MAX_TEXT_LENGTH,
  sanitizeDeepLink,
  statusForPhase,
  truncateText,
} from "@t3tools/shared/agentActivityAggregate";
import type { AgentAwarenessPhase, AgentAwarenessState } from "@t3tools/shared/agentAwareness";

export interface DirectApnsPreferences {
  readonly notificationsEnabled: boolean;
  readonly notifyOnApproval: boolean;
  readonly notifyOnInput: boolean;
  readonly notifyOnCompletion: boolean;
  readonly notifyOnFailure: boolean;
}

export interface DirectApnsNotification {
  readonly title: string;
  readonly body: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly deepLink: string;
  readonly phase: string;
  readonly updatedAt: string;
}

type Phase = AgentAwarenessPhase;

export const DIRECT_APNS_TERMINAL_FRESHNESS_MS = 2 * 60 * 1_000;

const isAttentionPhase = (phase: Phase) =>
  phase === "waiting_for_approval" || phase === "waiting_for_input";
const isTerminalPhase = (phase: Phase) => phase === "completed" || phase === "failed";

function allowedByPreferences(preferences: DirectApnsPreferences, phase: Phase): boolean {
  if (!preferences.notificationsEnabled) return false;
  switch (phase) {
    case "waiting_for_approval":
      return preferences.notifyOnApproval;
    case "waiting_for_input":
      return preferences.notifyOnInput;
    case "completed":
      return preferences.notifyOnCompletion;
    case "failed":
      return preferences.notifyOnFailure;
    default:
      return false;
  }
}

/**
 * Remembers each thread's last observed phase. The first observation of a
 * thread is a replay (server restart, catch-up), never a transition that
 * should buzz a phone, so it reports `previous: undefined`.
 */
export function makePhaseTracker() {
  const phases = new Map<ThreadId, Phase>();
  return {
    observe(
      threadId: ThreadId,
      state: AgentAwarenessState | null,
    ): { readonly previous: Phase | undefined } {
      const previous = phases.get(threadId);
      // A thread whose activity projects to nothing (settled, interrupted) keeps its last
      // phase, so a re-projected terminal state is not mistaken for a new completion.
      if (state !== null) phases.set(threadId, state.phase);
      return { previous };
    },
    /** Records a startup baseline without overriding anything an event already observed. */
    seed(threadId: ThreadId, state: AgentAwarenessState | null): void {
      if (state !== null && !phases.has(threadId)) phases.set(threadId, state.phase);
    },
    forget(threadId: ThreadId): void {
      phases.delete(threadId);
    },
  };
}

export function alertForTransition(input: {
  readonly previous: Phase | undefined;
  readonly state: AgentAwarenessState;
  readonly preferences: DirectApnsPreferences;
  readonly nowMs: number;
}): boolean {
  const { previous, state } = input;
  if (previous === undefined || previous === state.phase) return false;
  if (!allowedByPreferences(input.preferences, state.phase)) return false;
  if (isAttentionPhase(state.phase)) return !isAttentionPhase(previous);
  if (!isTerminalPhase(state.phase) || isTerminalPhase(previous)) return false;
  const updatedAtMs = Date.parse(state.updatedAt);
  return (
    Number.isFinite(updatedAtMs) && input.nowMs - updatedAtMs <= DIRECT_APNS_TERMINAL_FRESHNESS_MS
  );
}

export function notificationForState(state: AgentAwarenessState): DirectApnsNotification {
  return {
    title: truncateText(state.threadTitle, MAX_TEXT_LENGTH),
    body: truncateText(`${statusForPhase(state.phase)}: ${state.projectTitle}`, MAX_TEXT_LENGTH),
    environmentId: state.environmentId,
    threadId: state.threadId,
    deepLink: sanitizeDeepLink(state.deepLink),
    phase: state.phase,
    updatedAt: state.updatedAt,
  };
}
