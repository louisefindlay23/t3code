// The Live Activity card and home screen widget built without the relay: the
// server builds it for direct APNs pushes, the mobile app for its own widget.
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import type { AgentAwarenessPhase, AgentAwarenessState } from "./agentAwareness.ts";

export const MAX_TEXT_LENGTH = 120;
const MAX_DEEP_LINK_LENGTH = 512;

const isAttentionPhase = (phase: AgentAwarenessPhase) =>
  phase === "waiting_for_approval" || phase === "waiting_for_input";
const isTerminalPhase = (phase: AgentAwarenessPhase) => phase === "completed" || phase === "failed";

export function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength - 3).trimEnd() + "...";
}

// Only in-app thread paths are routable by the mobile client.
export function sanitizeDeepLink(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  return truncateText(trimmed, MAX_DEEP_LINK_LENGTH);
}

// Same short status words as infra/relay's statusForPhase, so a push reads the
// same whether the relay or this server sent it.
export function statusForPhase(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "waiting_for_approval":
      return "Approval";
    case "waiting_for_input":
      return "Input";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
    case "starting":
      return "Connecting";
    case "running":
      return "Working";
    case "stale":
      return "Waiting";
  }
}

export interface AgentActivityRow {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly modelTitle: string;
  readonly phase: AgentAwarenessPhase;
  readonly status: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

// Mirrors the widget's AgentActivityProps in apps/mobile/src/widgets/AgentActivity.tsx.
export interface AgentActivityContent {
  readonly title: string;
  readonly subtitle: string;
  readonly activeCount: number;
  readonly updatedAt: string;
  readonly activities: ReadonlyArray<AgentActivityRow>;
}

const MAX_ROWS = 5;

// Same display rules as the relay's makeAggregateState (infra/relay/src/agentActivity),
// applied to the caller's own threads, so a card reads the same from any sender.
const CARD_TERMINAL_TTL_MS = 15 * 60 * 1_000;
const CARD_RUNNING_TTL_MS = 2 * 60 * 60 * 1_000;
const CARD_WAITING_TTL_MS = 24 * 60 * 60 * 1_000;

const attentionPriority = (phase: AgentAwarenessPhase) => {
  if (isAttentionPhase(phase)) return 0;
  if (phase === "failed") return 1;
  if (phase === "starting" || phase === "running") return 2;
  return 3;
};

const updatedAtMsOf = (state: AgentAwarenessState) => Date.parse(state.updatedAt);

/**
 * The card shows in-flight threads plus recently finished ones. An environment that died mid-run never reports a terminal state, so
 * in-flight rows expire. Null means nothing is worth showing and a running
 * card should end.
 */
export function agentActivityContentForStates(
  states: Iterable<AgentAwarenessState>,
  nowMs: number,
): AgentActivityContent | null {
  const all = [...states];
  const active = all
    .filter((state) => {
      if (isTerminalPhase(state.phase)) return false;
      const ttl =
        state.phase === "running" || state.phase === "starting"
          ? CARD_RUNNING_TTL_MS
          : CARD_WAITING_TTL_MS;
      return nowMs <= updatedAtMsOf(state) + ttl;
    })
    .sort((a, b) => attentionPriority(a.phase) - attentionPriority(b.phase));
  const recentTerminal = all
    .filter(
      (state) =>
        isTerminalPhase(state.phase) && nowMs - updatedAtMsOf(state) <= CARD_TERMINAL_TTL_MS,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const shown = [...active, ...recentTerminal].slice(0, MAX_ROWS);
  if (shown.length === 0) return null;
  const subtitle =
    active.length > 0
      ? "Agent work in progress"
      : recentTerminal[0]!.phase === "failed"
        ? "Agent work failed"
        : "Agent work completed";
  return {
    title: "T3 Code",
    subtitle,
    activeCount: active.length,
    updatedAt: [...active, ...recentTerminal].reduce((latest, state) =>
      state.updatedAt.localeCompare(latest.updatedAt) > 0 ? state : latest,
    ).updatedAt,
    activities: shown.map((state) => ({
      environmentId: state.environmentId,
      threadId: state.threadId,
      projectTitle: truncateText(state.projectTitle, MAX_TEXT_LENGTH),
      threadTitle: truncateText(state.threadTitle, MAX_TEXT_LENGTH),
      modelTitle: truncateText(state.modelTitle, MAX_TEXT_LENGTH),
      phase: state.phase,
      status: statusForPhase(state.phase),
      updatedAt: state.updatedAt,
      deepLink: sanitizeDeepLink(state.deepLink),
    })),
  };
}
