import { requireOptionalNativeModule } from "expo";

import { getMessages } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSnapshot,
  type AgentActivityWidgetSource,
} from "./agentActivityWidgetTimeline";

let showingLocal = false;
let last: { readonly source: AgentActivityWidgetSource; readonly publishedAt: number } | null =
  null;

/** The relay's view. Ignored while the app can read threads from its own environments. */
export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve?: MessageResolver,
) {
  if (showingLocal) return;
  await publish(source, resolve);
}

/**
 * The connected environments' own threads, which need no T3 Connect. Null when none is
 * connected: the widget then keeps its last rows until the relay publishes.
 */
export async function publishLocalAgentActivityWidget(local: AgentActivityWidgetSnapshot | null) {
  showingLocal = local !== null;
  if (local !== null) await publish(local);
}

async function publish(source: AgentActivityWidgetSource, resolve?: MessageResolver) {
  const publishedAt = Date.now();
  last = { source, publishedAt };
  await updateTimeline(source, publishedAt, resolve);
}

/** Re-renders the last published state for a UI language switch, keeping its stale deadline. */
export async function republishAgentActivityWidget(resolve: MessageResolver) {
  if (last !== null) await updateTimeline(last.source, last.publishedAt, resolve);
}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver | undefined,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget");
  widget.updateTimeline(
    agentActivityWidgetTimeline(source, publishedAt, resolve ?? (await getMessages())),
  );
}
