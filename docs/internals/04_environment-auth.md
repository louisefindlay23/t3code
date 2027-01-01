# Environment authentication

[The environment](../../SECURITY.md) owns authorization. Neither a [relay](06_t3-connect.md)
login nor a socket handshake authorizes an RPC. Check each method in
[RpcAuthorization](../../apps/server/src/auth/RpcAuthorization.ts).

## Scoped sessions and delegation

- Exchange can only narrow grants. Ignore retired scopes, reject empty results before consuming
  a link and never expand stored grants on upgrade. Preserve legacy scopes alongside exact permissions.
- Issuing credentials requires `access:write` **and every delegated scope**, including guest reads.
  Revocation and Connect device approval need only `access:write`. Execution scopes already confer
  OS-user authority. Return raw credentials only on creation.
- Device keys group listings across environments but prove nothing about another host.
  Revoke only on confirmed hosts, covering all sessions bound to that key there.
- Invalid DPoP proofs never fall back to bearer. Keep RPC and browser-host tickets proof-bound. Never put
  long-lived credentials in URLs. Only send upgrade headers on verified direct routes when
  pending connections can be cancelled on network change. Start ticket fallback concurrently
  until [headers have worked at that address](../../packages/client-runtime/src/connection/headerAddressStore.ts).
  A later ticket request must check a plain HTTP address again first. Only the connect that made
  a check may rely on it, [before the check expires](../../packages/client-runtime/src/connection/driver.ts)
  (`ATTEMPT_CHECK_TTL_MS`) and on the same network.
  Plain pairings renew in place. CLI and Connect sessions cannot self-renew.
- Saving or using a secret reference requires `providers:manage` in addition to the method grant.
  Hide the picker without it. Plain typed answers need only the method grant.
- Saving project scripts requires both `settings:write` and
  `orchestration:operate` on every path. Keep gate scripts out of MCP scheduling.

## The User's Own Browser

- **`browser-host:serve` is paired, never held.** It lets a browser extension take preview
  requests on its own socket and grants no RPC. No client grant includes it, so a client cannot
  pose as the user's browser by default. A session holding `preview:operate` may put it in a
  pairing link (`authScopeDelegatedBy`), since hosting browser automation is already part of
  operating previews. Its socket takes only a session with a proof key, and only through a
  `browser-host` ticket bound to that key: the upgrade has no token or cookie fallback, so a
  copied credential cannot serve as the user's browser. The id a host is known by is derived
  from its session, not taken from the browser: thread bindings name that id, so no other
  session can take a host's place or the threads bound to it, and a session that ends takes its
  bindings with it. What those browsers have open (tab titles, URLs) is read with
  `preview:operate`, not `orchestration:read`, so a read-only client never sees it.
- **A browser pairs on its own only with T3 Code on its own computer.** Any page can mark itself as
  T3 Code and offer a pairing link, so the extension takes a link only for the page's own server,
  and pairs without asking only when that server is on loopback, where no website can stand one up.
  A link can also name another server (`host=`), and any site can send the browser to a loopback
  page with such a link in its URL, so one that leads anywhere but the page's own address is
  refused; only the user can bring it, by pasting it in the popup. A T3 Code on another machine
  waits for the user's answer in the popup. The `/pair-browser` page never redeems its token: it is
  for the extension, which reads it from the URL, and a sign-in there would hand the browser a
  session it did not ask for. That page may list pairing links for other environments (`also=`),
  which the extension takes without asking only after the page's own one-time token pairs: any site
  can send a browser to a loopback URL with a hash it wrote, and only this computer's T3 Code can
  mint that token.
- **The user's own browser serves only this environment's threads.** A paired browser carries the
  user's signed-in sessions and may run on another machine, so full access to this environment's
  OS user does not imply it. A preview call reaches one only from a turn in a thread of this
  environment, including subagents and turns another agent started: never from an outside MCP
  client, a thread a linked environment started (unless adopted), a workflow, or a scheduled run,
  and never when that cannot be read. Such a turn in a thread bound to the user's browser is refused
  rather than moved to the built-in preview without saying so, and it cannot change where the
  thread's later calls go. The check runs on every call in
  [`browserHost.ts`](../../apps/server/src/mcp/toolkits/preview/browserHost.ts); the broker routes
  to an external browser only when a call names it.
- **The browser extension is its own judge of what an agent may load.** The environment asks; the
  extension ([`apps/browser-extension`](../../apps/browser-extension)) decides, because a paired
  browser may belong to a different machine and holds the user's signed-in sessions. It acts only in
  tabs it opened for a thread and in a tab the user handed over from its popup, which the
  environment can list but never ask for: the first thread to name one keeps it, and letting go of
  it never closes it. It refuses in every case a page that is not http(s), T3 Code's own pages (an
  agent there could answer its own approvals), and the browser's loopback and private network,
  tailnets included, unless the user allows that network for the environment
  ([`PagePolicy.ts`](../../apps/browser-extension/src/background/PagePolicy.ts)). That setting is
  the user's, shown in the popup, and starts on only for a pairing through a loopback address: a
  forwarded port looks like a local environment and is not one, so the address alone decides nothing
  for good. It is permission to reach the browser's network and no claim about where the environment
  runs: the extension reports `loopbackShared`, which sends the environment's own `localhost` pages
  to this browser, only when the setting is on and the pairing address is loopback. Each new site is
  the user's to allow on every thread, one with full access included: what an agent may do on the
  environment's machine says nothing about the user's own sessions. The environment relays that
  answer, so the question holds back an agent, not a dishonest environment: a paired one is trusted
  with every public site, and pairing is the decision that grants it. No agent script ever runs
  there: `preview_evaluate` could read a password that was just filled in. What the page's password,
  one-time code and card fields hold stays out of a snapshot too, even once the page shows it, and
  a snapshot goes without its picture unless every frame confirms that they were covered throughout
  ([`pageSecrets.ts`](../../apps/browser-extension/src/background/pageSecrets.ts)). Pairing from an
  open tab believes the hosted app, or a page that offers its own origin, and nothing else.
- **Keeping an agent tab off the local network has two halves, and the second is after the
  fact.** Request rules block by the URL's text before anything is sent. A public name that
  resolves to a private address passes them, and no WebExtension API can refuse a request by the
  address it resolves to. So the extension reads the address each response in a protected tab
  came from and, when it is private, blanks the tab and refuses every later request on it. The
  request was already sent and the page's own script may have read the answer; what is prevented
  is the agent reading it. Responses the worker was not running for go unseen, as do requests a
  page's service or shared worker makes, which belong to no tab and so match neither the rules
  nor the watcher, and behind a local
  proxy Chromium reports the proxy's address, which stops every tab until the user allows the
  local network. A browser without both halves (Safari) serves only an environment the user
  allowed on the local network.
- **What a user allowed belongs to the address they allowed it for.** An environment names
  itself, so the extension refuses to pair an address that claims the id of an environment it
  already holds at another origin, before sending it a credential. Otherwise a look-alike
  server would take over the real one's entry and its "always allow" sites.

## Non-standard principals

- [Guest shares](../../apps/server/src/guest/GuestShareService.ts) never authorize sessions, RPC,
  sockets or MCP. Require the active share and a hostname still served by Connect.
  Closing, replacing or archiving invalidates every token.
- [Outside MCP](../../apps/server/src/auth/McpOAuth.ts) uses PKCE and stateless registration.
  Reject this audience outside `/mcp` except dedicated [peer routes](05_remote.md#peer-links).
  Declare [tool access](../../apps/server/src/mcp/McpToolAccess.ts) and enforce thread-only access
  in handlers. Workflows choose their own modes, so mutations and webhook paths require the
  highest mode allowed here. Narrower callers may read runs.
- Local MCP credentials belong to one current provider session. Worktrees share discovery files.
  Never write credentials, arguments or environment settings there.
- [Layout commands](../../apps/server/src/workspace/TaskFolders.ts) require human approval of
  exact text per project via a `terminal:operate` client. Recheck caller, policy, file and approval
  after waiting. Never run cleanup for a refused creation. Below Full access, agents get neither
  layout nor setup scripts. Missing threads and modes above the administrative ceiling fail closed.
- Below Full access keep Git hooks disabled throughout PR creation except for a human-approved
  push. Cover configured and file hooks, including known shim inputs. Recheck the digest immediately
  before push. Ask again on changes and fail on unreadable inputs. Isolate approved launchers outside
  checkouts and verify executability where supported. Approval covers named inputs only.
- [Elicitation](../../apps/server/src/mcp/McpClientInput.ts) can restart a sessionless tool.
  Consume the reply before side effects. Decline or cancellation always stops the push.
  Where the app asks the person, require their recorded one-use answer for that exact request
  and state. Never accept an adapter's substitute. Without elicitation keep hooks off.

### Desktop frontend selection

Only the [native picker](../../apps/desktop/src/window/DesktopFrontendPicker.ts) may grant bridge access
to a new source. Pin a canonical folder or origin plus worktree key. A port can change hands.
[Verify fresh proofs](../../apps/desktop/src/electron/FrontendServer.ts) for connections and assets.
Keep signing keys outside the served tree. The renderer may restore the bundled frontend.

### Reusable dev credential

The [dev token](../operations/00_development.md#reusable-dev-credential) grants admin access on
web dev servers only. Keep signing and revocation independent per host. Never fall back to it
after another credential fails.

## The environment is the filesystem boundary

`filesystem:read` covers the OS user's readable files. [Writes](../../apps/server/src/workspace/WorkspaceFileSystem.ts)
must stay under the workspace root after resolving symlinks.

[Signed assets](../../apps/server/src/assets/AssetAccess.ts) remain valid until expiry after revocation.
Recheck canonical file identity on serve. Only workspace HTML may load additional files beneath
its folder. Exclude hidden paths and links escaping the folder.
