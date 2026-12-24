import { assert, it } from "@effect/vitest";
import { AuthAccessTokenType } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  EXTERNAL_BROWSER_PROTOCOL_VERSION,
  EXTERNAL_BROWSER_WS_ROUTE,
  ExternalBrowserWsClientMessage,
  type ExternalBrowserWsServerMessage,
} from "@t3tools/contracts/externalBrowser";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";

import { PopupRpcs, type PopupSnapshot } from "../shared/PopupRpc.ts";
import * as Background from "./Background.ts";
import * as DpopKeyStore from "./DpopKeyStore.ts";
import { PageEngine } from "./PageEngine.ts";
import * as PageEngineDom from "./PageEngineDom.ts";
import { networkResourceTypes, privateNetworkRules } from "./PagePolicy.ts";
import * as Storage from "./Storage.ts";
import type { PageCommand } from "./pageAgent.ts";
import type { HudCommand } from "./pageHud.ts";
import type { SecretsCommand } from "./pageSecrets.ts";
import { type MessageSender, PageMessages, WebExtension } from "./WebExtension.ts";

const SERVER = "http://127.0.0.1:3773";
const PAIRING_LINK = `${SERVER}/pair#token=pair-secret`;
const EXTENSION_ID = "fake-extension-id";
const ONE_PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

type ClientMessage = ExternalBrowserWsClientMessage;
type ServerMessage = typeof ExternalBrowserWsServerMessage.Encoded;
type Snapshot = PopupSnapshot;

const decodeClientMessage = Schema.decodeUnknownSync(
  Schema.fromJsonString(ExternalBrowserWsClientMessage),
);

class FakeWebSocket implements Socket.WebSocketLike {
  readyState = 1;
  private requestCount = 0;
  /** Every frame the browser sent, so a wait can match one that arrived before it began. */
  readonly history: Array<ClientMessage> = [];
  private readonly listeners = new Map<string, Set<(event: Socket.WebSocketEvent) => void>>();

  readonly url: URL;
  readonly sent: Queue.Queue<ClientMessage>;

  constructor(url: URL, sent: Queue.Queue<ClientMessage>) {
    this.url = url;
    this.sent = sent;
  }

  addEventListener(type: string, listener: (event: Socket.WebSocketEvent) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Socket.WebSocketEvent) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | Uint8Array<ArrayBuffer>) {
    const text = typeof data === "string" ? data : new TextDecoder().decode(data);
    const message = decodeClientMessage(text);
    this.history.push(message);
    Queue.offerUnsafe(this.sent, message);
  }

  close(code = 1000, reason?: string) {
    this.serverClose(code, reason);
  }

  nextRequestId() {
    return `request-${++this.requestCount}`;
  }

  serverSend(message: ServerMessage) {
    this.dispatch("message", { data: JSON.stringify(message) });
  }

  serverClose(code: number, reason?: string) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatch("close", reason === undefined ? { code } : { code, reason });
  }

  private dispatch(type: string, event: Socket.WebSocketEvent) {
    for (const listener of Array.from(this.listeners.get(type) ?? [])) listener(event);
  }
}

interface FakeTab {
  id: number;
  windowId: number;
  url: string;
  title: string;
  status: "loading" | "complete";
  active: boolean;
}

const makeEvent = <Args extends ReadonlyArray<unknown>>() => {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener: (listener: (...args: Args) => void) => void listeners.add(listener),
    removeListener: (listener: (...args: Args) => void) => void listeners.delete(listener),
    hasListener: (listener: (...args: Args) => void) => listeners.has(listener),
    fire: (...args: Args) => {
      for (const listener of Array.from(listeners)) listener(...args);
    },
  };
};

const notFaked = (api: string) => () => Promise.reject(new Error(`${api} is not faked`));

const makeFakeBrowser = () => {
  const tabs = new Map<number, FakeTab>();
  /** What the worker drew of its badge, by the browser's tab id. */
  const hud: Array<{ readonly tabId: number; readonly command: HudCommand }> = [];
  let nextTabId = 100;
  const onUpdated = makeEvent<[number, { status?: string; url?: string }, FakeTab]>();
  const onRemoved = makeEvent<[number, { windowId: number; isWindowClosing: boolean }]>();

  // A load finishes at once: the returned tab already reads "complete", and the event follows
  // in a microtask, as Chrome reports it after the call that started it.
  const load = (tab: FakeTab, url: string) => {
    tab.url = url;
    tab.title = `Page at ${url}`;
    tab.status = "complete";
    queueMicrotask(() => onUpdated.fire(tab.id, { status: "complete", url }, { ...tab }));
  };

  const getTab = (tabId: number) => {
    const tab = tabs.get(tabId);
    return tab === undefined
      ? Promise.reject(new Error(`No tab with id: ${tabId}.`))
      : Promise.resolve({ ...tab });
  };

  const api = {
    tabs: {
      create: (props: { url?: string; active?: boolean; windowId?: number }) => {
        const tab: FakeTab = {
          id: nextTabId++,
          windowId: props.windowId ?? 1,
          url: "about:blank",
          title: "",
          status: "complete",
          active: props.active ?? true,
        };
        tabs.set(tab.id, tab);
        if (props.url !== undefined) load(tab, props.url);
        return Promise.resolve({ ...tab });
      },
      update: (tabId: number, props: { url?: string; active?: boolean }) => {
        const tab = tabs.get(tabId);
        if (tab === undefined) return Promise.reject(new Error(`No tab with id: ${tabId}.`));
        if (props.active !== undefined) tab.active = props.active;
        if (props.url !== undefined) load(tab, props.url);
        return Promise.resolve({ ...tab });
      },
      get: getTab,
      query: (_query: object) => Promise.resolve([...tabs.values()].map((tab) => ({ ...tab }))),
      remove: (tabId: number) => {
        const tab = tabs.get(tabId);
        tabs.delete(tabId);
        if (tab !== undefined) {
          onRemoved.fire(tabId, { windowId: tab.windowId, isWindowClosing: false });
        }
        return Promise.resolve();
      },
      onUpdated,
      onRemoved,
      onActivated: makeEvent<[{ tabId: number; windowId: number }]>(),
    },
    windows: {
      update: (windowId: number, _props: { focused?: boolean }) =>
        Promise.resolve({ id: windowId, focused: true }),
    },
    runtime: {
      id: EXTENSION_ID,
      getURL: (path: string) => `chrome-extension://${EXTENSION_ID}/${path.replace(/^\//, "")}`,
      getManifest: () => ({ name: "T3 Code", version: "0.1.0", manifest_version: 3 }),
      getPlatformInfo: () => Promise.resolve({ os: "linux", arch: "x86-64" }),
      onConnect: makeEvent<[unknown]>(),
      onMessage: makeEvent<[unknown, MessageSender]>(),
      onInstalled: makeEvent<[unknown]>(),
      onStartup: makeEvent<[]>(),
    },
    scripting: {
      executeScript: (injection: {
        readonly target: { readonly tabId: number };
        readonly args: ReadonlyArray<unknown>;
      }) => {
        // The badge takes its command as an object. Nothing else that is injected here does.
        const [command] = injection.args;
        if (typeof command === "object") {
          hud.push({ tabId: injection.target.tabId, command: command as HudCommand });
        }
        return Promise.resolve([]);
      },
    },
    debugger: {
      attach: notFaked("debugger.attach"),
      detach: notFaked("debugger.detach"),
      sendCommand: notFaked("debugger.sendCommand"),
      onEvent: makeEvent<[unknown, string, unknown]>(),
      onDetach: makeEvent<[unknown, string]>(),
    },
    declarativeNetRequest: {
      updateSessionRules: (_options: object) => Promise.resolve(),
      getSessionRules: () => Promise.resolve([]),
    },
  };

  return { api, hud, tabs: () => [...tabs.values()].map((tab) => ({ ...tab })) };
};

interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const bodyText = (body: { readonly _tag: string }): string => {
  if (body._tag === "Uint8Array") {
    return new TextDecoder().decode((body as unknown as { readonly body: Uint8Array }).body);
  }
  if (body._tag === "Raw") return String((body as unknown as { readonly body: unknown }).body);
  return "";
};

const makeFakeEnvironmentHttp = (requests: Array<RecordedRequest>) =>
  HttpClient.make((request, url) => {
    requests.push({
      method: request.method,
      path: url.pathname,
      headers: request.headers,
      body: bodyText(request.body),
    });
    const respond = (body: unknown, status = 200) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(body, { status })));
    switch (url.pathname) {
      case "/.well-known/t3/environment":
        return respond({
          environmentId: "env-work",
          label: "Work laptop",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.1",
          capabilities: { repositoryIdentity: false, accessTokenRenewal: true },
        });
      case "/oauth/token":
        return respond({
          access_token: "access-1",
          issued_token_type: AuthAccessTokenType,
          token_type: "DPoP",
          expires_in: 3600,
          scope: "browser-host:serve",
        });
      case "/api/auth/websocket-ticket/browser-host":
        return respond({ ticket: "ws-ticket-1", expiresAt: "2026-12-11T13:00:00.000Z" });
      default:
        return respond({ error: "not_found" }, 404);
    }
  });

const startWorkerIn = Effect.fnUntraced(function* (browser: ReturnType<typeof makeFakeBrowser>) {
  const requests: Array<RecordedRequest> = [];
  const sockets = yield* Queue.unbounded<FakeWebSocket>();
  // Every socket's frames land here; a test only reads them while one socket is open.
  const sent = yield* Queue.unbounded<ClientMessage>();
  const dials: Array<FakeWebSocket> = [];
  const webSocketConstructor = Layer.succeed(Socket.WebSocketConstructor)((url) => {
    const socket = new FakeWebSocket(new URL(url), sent);
    dials.push(socket);
    Queue.offerUnsafe(sockets, socket);
    return socket;
  });
  const context = yield* Layer.build(
    Background.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(WebExtension)(browser.api),
          Layer.succeed(PageMessages)(browser.api.runtime.onMessage),
          KeyValueStore.layerMemory,
          Storage.layerSessionMemory,
          DpopKeyStore.layerMemory,
          Layer.succeed(HttpClient.HttpClient)(makeFakeEnvironmentHttp(requests)),
          webSocketConstructor,
        ),
      ),
    ),
  );
  const popup = yield* RpcTest.makeClient(PopupRpcs).pipe(Effect.provideContext(context));
  return { browser, requests, sockets, dials, popup };
});
const startWorker = Effect.suspend(() => startWorkerIn(makeFakeBrowser()));

type Worker = Effect.Success<typeof startWorker>;

const nextMessage = <T extends ClientMessage["type"]>(
  socket: FakeWebSocket,
  type: T,
  matches: (message: Extract<ClientMessage, { readonly type: T }>) => boolean = () => true,
) =>
  Effect.gen(function* () {
    const isMatch = (
      message: ClientMessage,
    ): message is Extract<ClientMessage, { readonly type: T }> =>
      message.type === type && matches(message as Extract<ClientMessage, { readonly type: T }>);
    const seen = socket.history.find(isMatch);
    if (seen !== undefined) return seen;
    for (;;) {
      const message = yield* Queue.take(socket.sent);
      if (isMatch(message)) return message;
    }
  });

const responseTo = (socket: FakeWebSocket, requestId: string) =>
  nextMessage(socket, "response", (message) => message.requestId === requestId);

const snapshotWhere = (worker: Worker, matches: (snapshot: Snapshot) => boolean) =>
  worker.popup
    .Snapshot({})
    .pipe(Stream.filter(matches), Stream.runHead, Effect.map(Option.getOrThrow));

const connectionOf = (snapshot: Snapshot) => snapshot.environments[0]?.connection;

/** Pairs through the popup and answers the browser's `hello` the way the gateway does. */
const pairAndConnect = (worker: Worker) =>
  Effect.gen(function* () {
    yield* worker.popup.PairFromLink({ link: PAIRING_LINK });
    const socket = yield* Queue.take(worker.sockets);
    const hello = yield* nextMessage(socket, "hello");
    socket.serverSend({
      type: "welcome",
      protocolVersion: EXTERNAL_BROWSER_PROTOCOL_VERSION,
      environmentId: "env-work",
      sessionId: "session-1",
    });
    yield* snapshotWhere(worker, (snapshot) => connectionOf(snapshot) === "connected");
    return { socket, hello };
  });

const request = (
  socket: FakeWebSocket,
  fields: {
    readonly threadId: string;
    readonly operation: "open" | "navigate" | "close" | "handoff" | "type" | "snapshot";
    readonly input: unknown;
    readonly tabId?: string;
  },
) => {
  const requestId = socket.nextRequestId();
  socket.serverSend({ type: "request", request: { requestId, timeoutMs: 15_000, ...fields } });
  return requestId;
};

/** Waits until the user is asked about `origin`. */
const askedAbout = (socket: FakeWebSocket, origin: string) =>
  nextMessage(socket, "state", (message) =>
    message.pendingApprovals.some((approval) => approval.origin === origin),
  ).pipe(
    Effect.map(({ pendingApprovals }) =>
      pendingApprovals.find((approval) => approval.origin === origin),
    ),
  );

/** Answers for the user, as T3 Code relays it, once they are asked about `origin`. */
const answer = (socket: FakeWebSocket, origin: string, decision: "allow-thread" | "deny") =>
  Effect.map(askedAbout(socket, origin), (approval) =>
    socket.serverSend({
      type: "originDecision",
      approvalId: approval?.approvalId ?? "",
      decision,
    }),
  );

const openTab = (socket: FakeWebSocket, threadId: string, url: string) =>
  Effect.gen(function* () {
    const requestId = request(socket, { threadId, operation: "open", input: { url } });
    yield* answer(socket, new URL(url).origin, "allow-thread");
    const response = yield* responseTo(socket, requestId);
    assert.isTrue(response.ok, JSON.stringify(response.error));
    const tabId = (response.result as { readonly tabId: string }).tabId;
    assert.isTrue(tabId.startsWith("ext:"), `tab id ${tabId}`);
    return tabId;
  });

it.effect("pairs, says hello, and opens and navigates the agent's own tab", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket, hello } = yield* pairAndConnect(worker);

    const tokenRequest = worker.requests.find((r) => r.path === "/oauth/token");
    assert.isDefined(tokenRequest?.headers["dpop"]);
    assert.match(tokenRequest?.body ?? "", /browser-host(:|%3A)serve/);
    assert.strictEqual(socket.url.protocol, "ws:");
    assert.strictEqual(socket.url.pathname, EXTERNAL_BROWSER_WS_ROUTE);
    assert.strictEqual(socket.url.searchParams.get("wsTicket"), "ws-ticket-1");
    assert.isNotNull(socket.url.searchParams.get("dpop"));
    assert.strictEqual(hello.protocolVersion, EXTERNAL_BROWSER_PROTOCOL_VERSION);
    assert.includeMembers([...hello.supportedOperations], ["open", "navigate"]);

    const tabId = yield* openTab(socket, "thread-a", "https://example.com/");
    const state = yield* nextMessage(socket, "state", (message) =>
      message.tabs.some((tab) => tab.tabId === tabId),
    );
    assert.strictEqual(state.tabs.find((tab) => tab.tabId === tabId)?.threadId, "thread-a");

    const navigated = yield* responseTo(
      socket,
      request(socket, {
        threadId: "thread-a",
        tabId,
        operation: "navigate",
        input: { url: "https://example.com/pricing" },
      }),
    );
    assert.isTrue(navigated.ok, JSON.stringify(navigated.error));
    assert.deepStrictEqual(
      worker.browser.tabs().map((tab) => tab.url),
      ["https://example.com/pricing"],
    );
  }),
);

it.effect("refuses another thread's tab and pages no agent may open", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);
    const tabId = yield* openTab(socket, "thread-a", "https://example.com/");

    const otherThread = yield* responseTo(
      socket,
      request(socket, {
        threadId: "thread-b",
        tabId,
        operation: "navigate",
        input: { url: "https://evil.example/" },
      }),
    );
    assert.isFalse(otherThread.ok);
    assert.isDefined(otherThread.error);

    for (const url of [
      "chrome://settings",
      "file:///etc/passwd",
      `chrome-extension://${EXTENSION_ID}/popup.html`,
    ]) {
      const opened = yield* responseTo(
        socket,
        request(socket, { threadId: "thread-a", operation: "open", input: { url } }),
      );
      assert.isFalse(opened.ok, `open ${url}`);
      const navigated = yield* responseTo(
        socket,
        request(socket, { threadId: "thread-a", tabId, operation: "navigate", input: { url } }),
      );
      assert.isFalse(navigated.ok, `navigate to ${url}`);
    }

    assert.deepStrictEqual(
      worker.browser.tabs().map((tab) => tab.url),
      ["https://example.com/"],
    );
  }),
);

it.effect("only the tab's own badge takes it back, and the agent is told why it is gone", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);
    const tabId = yield* openTab(socket, "thread-a", "https://example.com/");
    const [tab] = worker.browser.tabs();
    const shown = worker.browser.hud.findLast((drawn) => drawn.command.kind === "show");
    assert.strictEqual(shown?.tabId, tab?.id);
    const nonce = shown?.command.kind === "show" ? shown.command.nonce : "";
    const takeBack = (sender: MessageSender, sent = nonce) =>
      worker.browser.api.runtime.onMessage.fire(
        { type: "t3-agent-hud:take-back", nonce: sent },
        sender,
      );
    const goTo = (url: string, operation: "navigate" | "open" = "navigate") =>
      request(socket, { threadId: "thread-a", tabId, operation, input: { url } });
    const navigate = (url: string) => responseTo(socket, goTo(url));

    // Another tab's script, another extension, and a guess at the nonce.
    takeBack({ id: EXTENSION_ID, tab: { id: 7 } });
    takeBack({ id: "another-extension", ...(tab === undefined ? {} : { tab }) });
    takeBack({ id: EXTENSION_ID, ...(tab === undefined ? {} : { tab }) }, "guess");
    assert.isTrue((yield* navigate("https://example.com/pricing")).ok);

    // An agent still waiting to go somewhere in the tab hears of it too, and goes nowhere.
    const waiting = goTo("https://other.example/", "open");
    yield* askedAbout(socket, "https://other.example");
    takeBack({ id: EXTENSION_ID, ...(tab === undefined ? {} : { tab }) });
    const ended = yield* responseTo(socket, waiting);
    assert.include(ended.error?.message, "The user took this tab back.");
    yield* snapshotWhere(worker, (snapshot) => snapshot.environments[0]?.tabs.length === 0);
    const refused = yield* navigate("https://example.com/");
    assert.include(refused.error?.message, "The user took this tab back.");
    // The tab stays open as the user's own, where it was, without the badge.
    assert.deepStrictEqual(
      worker.browser.tabs().map((open) => open.url),
      ["https://example.com/pricing"],
    );
    assert.strictEqual(worker.browser.hud.at(-1)?.command.kind, "remove");
  }),
);

it.effect("a handoff keeps the agent out of the tab until the tab's own badge hands it back", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);
    const tabId = yield* openTab(socket, "thread-a", "https://example.com/login");
    const [tab] = worker.browser.tabs();
    const handoff = () =>
      request(socket, {
        threadId: "thread-a",
        tabId,
        operation: "handoff",
        input: { reason: "Sign in to Example." },
      });
    const act = (operation: "navigate" | "close", input: object) =>
      request(socket, { threadId: "thread-a", tabId, operation, input });
    const navigate = () =>
      responseTo(socket, act("navigate", { url: "https://example.com/account" }));
    const handBack = (nonce: string) =>
      worker.browser.api.runtime.onMessage.fire(
        { type: "t3-agent-hud:hand-back", nonce },
        { id: EXTENSION_ID, ...(tab === undefined ? {} : { tab }) },
      );

    const begun = act("navigate", { url: "https://other.example/" });
    yield* askedAbout(socket, "https://other.example");
    const first = handoff();
    const waiting = yield* nextMessage(socket, "state", (message) =>
      message.tabs.some((known) => known.controller === "you"),
    );
    // What the agent had begun ends with the tab in the user's hands, allowed or not.
    assert.include((yield* responseTo(socket, begun)).error?.message, "The user has this tab");
    yield* answer(socket, "https://other.example", "allow-thread");
    assert.strictEqual(waiting.tabs[0]?.handoffReason, "Sign in to Example.");
    const shown = worker.browser.hud.findLast((drawn) => drawn.command.kind === "show");
    assert.strictEqual(shown?.command.kind === "show" && shown.command.state.owner, "you");
    assert.include((yield* navigate()).error?.message, "The user has this tab");
    assert.isFalse((yield* responseTo(socket, act("close", {}))).ok);

    // The request answers before it would time out, and the tab stays the user's.
    yield* TestClock.adjust("12 seconds");
    assert.deepInclude((yield* responseTo(socket, first)).result, { resumed: false });
    handBack("guess");
    assert.isFalse((yield* navigate()).ok);

    const second = handoff();
    handBack(shown?.command.kind === "show" ? shown.command.nonce : "");
    assert.deepInclude((yield* responseTo(socket, second)).result, {
      resumed: true,
      url: "https://example.com/login",
    });
    assert.isTrue((yield* navigate()).ok);
  }),
);

it.effect("a tab the user hands over goes to the first thread that names it, and stays open", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);
    const environmentId = EnvironmentId.make("env-work");
    yield* Effect.promise(() =>
      worker.browser.api.tabs.create({ url: "https://shop.example/cart" }),
    );
    yield* snapshotWhere(worker, (snapshot) => snapshot.environments[0]?.canHandOver === true);

    yield* worker.popup.HandOverActiveTab({ environmentId });
    const offered = yield* nextMessage(socket, "state", (message) =>
      message.tabs.some((tab) => tab.handedOver),
    );
    const tabId = offered.tabs[0]?.tabId ?? "";
    assert.isNull(offered.tabs[0]?.threadId);
    // An agent's tab is not the user's to hand over again.
    yield* Effect.flip(worker.popup.HandOverActiveTab({ environmentId }));

    const navigate = (threadId: string) =>
      responseTo(
        socket,
        request(socket, {
          threadId,
          tabId,
          operation: "navigate",
          input: { url: "https://shop.example/checkout" },
        }),
      );
    // The site the user shared needs no answer from them; the tab is then that thread's alone.
    const taken = yield* navigate("thread-a");
    assert.isTrue(taken.ok, JSON.stringify(taken.error));
    assert.isFalse((yield* navigate("thread-b")).ok);

    const closed = yield* responseTo(
      socket,
      request(socket, { threadId: "thread-a", tabId, operation: "close", input: {} }),
    );
    assert.isTrue(closed.ok, JSON.stringify(closed.error));
    yield* snapshotWhere(worker, (snapshot) => snapshot.environments[0]?.tabs.length === 0);
    assert.deepStrictEqual(
      worker.browser.tabs().map((tab) => tab.url),
      ["https://shop.example/checkout"],
    );
  }),
);

it.effect("holds a new site until the user answers, then goes or refuses", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);

    const open = () =>
      request(socket, {
        threadId: "thread-a",
        operation: "open",
        input: { url: "https://example.com/" },
      });
    const unanswered = open();
    const approval = yield* askedAbout(socket, "https://example.com");
    assert.strictEqual(approval?.threadId, "thread-a");
    // The agent is told what it waits for before its request times out, and asks again.
    yield* TestClock.adjust("12 seconds");
    assert.include(
      (yield* responseTo(socket, unanswered)).error?.message,
      "The user has not answered yet",
    );
    assert.deepStrictEqual(worker.browser.tabs(), []);

    const openId = open();
    yield* answer(socket, "https://example.com", "allow-thread");
    const opened = yield* responseTo(socket, openId);
    assert.isTrue(opened.ok, JSON.stringify(opened.error));
    const tabId = (opened.result as { readonly tabId: string }).tabId;

    const navigateId = request(socket, {
      threadId: "thread-a",
      tabId,
      operation: "navigate",
      input: { url: "https://other.example/" },
    });
    yield* answer(socket, "https://other.example", "deny");
    const refused = yield* responseTo(socket, navigateId);
    assert.isFalse(refused.ok);
    assert.deepStrictEqual(
      worker.browser.tabs().map((tab) => tab.url),
      ["https://example.com/"],
    );
  }),
);

it.effect("turning the local network off closes a tab that was still opening", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);
    const { tabs } = worker.browser.api;
    const create = tabs.create;
    const creating = yield* Deferred.make<void>();
    let letCreate = () => {};
    const held = new Promise<void>((resolve) => {
      letCreate = resolve;
    });
    let created = Promise.resolve<unknown>(undefined);
    tabs.create = (props) => {
      const made = held.then(() => create(props));
      created = made;
      // Last: completing it runs this test on, inside this call.
      Deferred.doneUnsafe(creating, Effect.void);
      return made;
    };

    request(socket, { threadId: "thread-a", operation: "open", input: { url: "about:blank" } });
    yield* Deferred.await(creating);
    const turnedOff = yield* worker.popup
      .SetLocalNetwork({ environmentId: EnvironmentId.make("env-work"), allowed: false })
      .pipe(Effect.forkChild({ startImmediately: true }));
    // The popup's calls are handled in order, so the switch is being turned by now.
    yield* worker.popup.FocusAgentTab({ tabId: "ext:none" });
    letCreate();
    yield* Fiber.join(turnedOff);
    yield* Effect.promise(() => created);

    // Opened while the environment could reach this network, so it has no rules to keep.
    assert.deepStrictEqual(worker.browser.tabs(), []);
  }),
);

it.effect("a revoked session shows as revoked and stops dialing", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const { socket } = yield* pairAndConnect(worker);

    socket.serverClose(4401, "session revoked");
    yield* snapshotWhere(worker, (snapshot) => connectionOf(snapshot) === "revoked");

    // Long past any reconnect backoff.
    yield* TestClock.adjust("1 hour");
    assert.strictEqual(worker.dials.length, 1);
    const after = yield* snapshotWhere(worker, () => true);
    assert.strictEqual(connectionOf(after), "revoked");
  }),
);

it.effect("a pairing page pairs with the server at its own address and with no other", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    const visit = (url: string) =>
      Effect.promise(() => worker.browser.api.tabs.create({ url })).pipe(
        Effect.map(
          (opened) => () => worker.browser.tabs().find((tab) => tab.id === opened.id)?.url,
        ),
      );
    // Any site can send the browser to such an address. Nothing has to answer at the first one,
    // and the second would be offered to the user under the hosted app's name.
    const host = encodeURIComponent("https://attacker.example");
    yield* visit(`https://app.t3.codes/pair-browser?host=${host}#token=stolen`);
    const crafted = yield* visit(`http://localhost:9/pair-browser?host=${host}#token=stolen`);
    const genuine = yield* visit(`${SERVER}/pair-browser#token=pair-secret`);

    yield* Queue.take(worker.sockets);
    assert.lengthOf(
      worker.requests.filter((sent) => sent.path === "/oauth/token"),
      1,
    );
    const { environments, pairingOffers } = yield* snapshotWhere(worker, () => true);
    assert.lengthOf(environments, 1);
    assert.deepStrictEqual(pairingOffers, []);
    assert.match(crafted() ?? "", /^http:\/\/localhost:9\/pair-browser#error=/);
    assert.strictEqual(genuine(), `${SERVER}/pair-browser#paired`);
  }),
);

it.effect("an address that claims a paired environment's name does not take its place", () =>
  Effect.gen(function* () {
    const worker = yield* startWorker;
    yield* pairAndConnect(worker);

    // The fake answers as "env-work" whatever address asks, as a look-alike server would.
    const refused = yield* Effect.flip(
      worker.popup.PairFromLink({ link: "https://look-alike.example/pair#token=other" }),
    );
    assert.include(refused.message, "http://127.0.0.1:3773");
    // No credential went to it, and the environment the user paired is still connected.
    assert.lengthOf(
      worker.requests.filter((sent) => sent.path === "/oauth/token"),
      1,
    );
    assert.strictEqual(worker.dials.length, 1);
    const after = yield* snapshotWhere(worker, () => true);
    assert.deepStrictEqual(
      after.environments.map((paired) => paired.connection),
      ["connected"],
    );
  }),
);

it.effect("a form an agent fills with calls sent together gets each text in its own field", () =>
  Effect.gen(function* () {
    const { api, ...browser } = makeFakeBrowser();
    const { debugger: _debugger, ...scripted } = api;
    const fields: Record<string, string> = {};
    let focused = "";
    const worker = yield* startWorkerIn({
      ...browser,
      api: {
        ...scripted,
        scripting: {
          executeScript: async ({ args }: { readonly args: ReadonlyArray<unknown> }) => {
            const command = args[0] as PageCommand | undefined;
            if (command?.kind === "focus") focused = command.target?.locator ?? "";
            if (command?.kind === "insertText") {
              fields[focused] = (fields[focused] ?? "") + command.text;
            }
            return [
              {
                result: { ok: true, url: "", title: "", width: 1, height: 1, devicePixelRatio: 1 },
              },
            ];
          },
        },
      } as unknown as typeof api,
    });
    const { socket } = yield* pairAndConnect(worker);
    const tabId = yield* openTab(socket, "thread-a", "https://example.com/");

    const form = { "#user": "holmes", "#password": "elementary", "#city": "London" };
    const sent = Object.entries(form).map(([locator, text]) =>
      request(socket, {
        threadId: "thread-a",
        tabId,
        operation: "type",
        input: { locator, text },
      }),
    );
    for (const requestId of sent) {
      const typed = yield* responseTo(socket, requestId);
      assert.isTrue(typed.ok, JSON.stringify(typed.error));
    }
    assert.deepStrictEqual(fields, form);
  }),
);

it.effect("a snapshot keeps its picture only if every frame had its passwords covered", () =>
  Effect.gen(function* () {
    const { api, ...browser } = makeFakeBrowser();
    const { debugger: _debugger, ...scripted } = api;
    const steps: Array<string> = [];
    const answers: Record<string, ReadonlyArray<boolean | undefined>> = {};
    const worker = yield* startWorkerIn({
      ...browser,
      api: {
        ...scripted,
        tabs: {
          ...scripted.tabs,
          captureTab: async () => {
            steps.push("picture");
            return `data:image/png;base64,${ONE_PIXEL}`;
          },
        },
        scripting: {
          executeScript: async ({ args }: { readonly args: ReadonlyArray<unknown> }) => {
            const command = args[0] as PageCommand | SecretsCommand | undefined;
            if (command === "cover" || command === "uncover") {
              steps.push(command);
              return (answers[command] ?? [true, true]).map((result) => ({ result }));
            }
            if (typeof command !== "object" || command.kind !== "snapshot") return [];
            steps.push("text");
            const read = { url: "", title: "", width: 1, height: 1, devicePixelRatio: 1 };
            return [{ result: { ok: true, ...read, visibleText: "Sign in" } }];
          },
        },
      } as unknown as typeof api,
    });
    const { socket } = yield* pairAndConnect(worker);
    const tabId = yield* openTab(socket, "thread-a", "https://example.com/");
    const look = Effect.gen(function* () {
      const looked = yield* responseTo(
        socket,
        request(socket, { threadId: "thread-a", tabId, operation: "snapshot", input: {} }),
      );
      const { visibleText, screenshot } = looked.result as {
        readonly visibleText: string;
        readonly screenshot: { readonly data?: string };
      };
      assert.strictEqual(visibleText, "Sign in");
      return screenshot.data;
    });

    assert.strictEqual(yield* look, ONE_PIXEL);
    assert.deepStrictEqual(steps, ["cover", "text", "picture", "uncover"]);
    // A frame the cover did not reach, and one that showed a password before the look was over.
    answers.cover = [true, undefined];
    assert.isUndefined(yield* look);
    answers.cover = [true, true];
    answers.uncover = [true, false];
    assert.isUndefined(yield* look);
  }),
);

it.effect("a command given up on while its page still loads never runs there", () =>
  Effect.gen(function* () {
    let finishLoading = () => {};
    const loaded = new Promise<void>((resolve) => {
      finishLoading = resolve;
    });
    const ran: Array<unknown> = [];
    const { api } = makeFakeBrowser();
    const engine = yield* Effect.service(PageEngine).pipe(
      Effect.provide(
        PageEngineDom.layer({
          ...api,
          scripting: {
            // As browsers do: a script waits for its page unless it asks to run at once.
            executeScript: async ({ args, injectImmediately }) => {
              if (injectImmediately !== true) await loaded;
              ran.push(...args);
              return [];
            },
          },
        }),
      ),
    );
    const typing = yield* engine
      .insertText({ tabId: 7, origin: "https://example.com" }, "typed")
      .pipe(Effect.forkChild({ startImmediately: true }));
    // As happens when the user takes the tab back, or the request times out.
    yield* Fiber.interrupt(typing);
    finishLoading();
    yield* Effect.promise(() => loaded);
    assert.deepStrictEqual(ran, []);
  }),
);

it("blocks an agent tab's own navigation to the local network, not only what its page loads", () => {
  // A rule that names no resource types leaves out `main_frame`. The browser's own list is
  // what the worker passes, and a browser that gives none falls back to the kinds all know.
  const { declarativeNetRequest } = makeFakeBrowser().api;
  for (const netRequest of [
    declarativeNetRequest,
    {
      ...declarativeNetRequest,
      ResourceType: { MAIN_FRAME: "main_frame", SUB_FRAME: "sub_frame" },
    },
  ]) {
    for (const rule of privateNetworkRules([7], networkResourceTypes(netRequest))) {
      assert.includeMembers([...(rule.condition.resourceTypes ?? [])], ["main_frame", "sub_frame"]);
    }
  }
});
