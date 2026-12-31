# T3 Code

T3 Code is a minimal GUI for coding agents. A Node WebSocket server connects web, desktop, and mobile clients to provider CLIs and SDKs.

You can think of T3 Code as an open source "bring-your-own-subscription" alternative to apps like Claude Desktop, Codex App, Cursor Glass and Conductor.

## What makes T3 Code special?

We have over 500,000 users who love T3 Code. It's important we maintain the things they love as we continue to iterate on the product. Here's a brief list of the things we can never compromise on.

### 1. Open at the core

T3 Code is truly open. We share our roadmap, we share how we think about things, and of course we share all our code. A large number of our users run forks (our MIT license covers source code only, not T3 Code's trademarks or branding; see [TRADEMARK.md](TRADEMARK.md)). We work in the open, and should strive to stay that way.

### 2. Performance without compromise

Lots of apps have gotten bogged down with bad tech decisions and "slop". We have not, and we're proud of the performance of T3 Code. We regularly audit for performance regressions, often caused by sending too much data over websockets, css animations causing gpu spikes, lists being hard to render, and more. Make sure all changes are considerate of performance impact.

### 3. Remote ready

The architecture of T3 Code's websocket layer (`t3`) enables a lot of awesome remote features. These have become core to the product. Whether users are connecting directly over their local network, using Tailscale, or leaning in fully with T3 Connect (our tunnel solution, also in this repo), we need to make sure new features are properly supported.

### 4. Multi-surface

T3 Code has 3 key app surfaces: **web**, **desktop**, and **mobile**.

**Web** is kind of two surfaces, as we have the public facing "app.t3.codes" as well as locally hosting the web app through the `t3` command. Both need to be supported by all new features where reasonable.

**Desktop** is the main surface most users install first. It's a full Electron app that bundles the server runner as well. The desktop app can also be used as the host server, allowing remote connections from app.t3.codes or the mobile app.

**Mobile** is a React Native app for both iOS and Android, available on the App Store and Google Play. The mobile app allows for connecting to any T3 Code server to control work remotely.

## A note from Theo

I like ambitious ideas, simple systems, and software that feels obvious. Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then fight for the smallest model that makes the correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's intent in both a minimal and realistic fashion.

The rest of this document is meant to help you navigate the codebase and make changes effectively. Think of these instructions less as "hard rules", more as "good defaults". The developer's preferences should be able to override anything here.

Of note: Most T3 Code contributions will come from T3 Code itself, often controlled remotely. This means you should be careful about accessing data, killing dev servers, and other things that may damage the T3 Code instance that the contributor is using.

## Before you propose or ship

- **Fix the cause before adding UI.** Try a better default, automatic detection, or removing the confusing state. Don't propose new steps, settings, warnings or badges unless asked. Honest errors and a warning before deleting data are fine. Never make the everyday view worse for a rare case.
- **Protect the core paths:** startup, opening a thread, sending a message, starting a turn, streaming. If the normal case now waits on anything new, time it before and after in a repo the size of this one and put both numbers in the PR. A rare bug does not justify a delay on every message.
- **Protect mobile updates and GitHub quota.** Before you call a PR ready, check whether it changes the `apps/mobile` native fingerprint or makes more GitHub requests. If it does, say so first.
- **Don't kill the user's work.** Restarting a provider session can kill dev servers, databases and jobs. Before a restart the user didn't ask for (compaction, suggestions, updates, cleanup), check for them and skip it if any are running.
- **Don't bury the cost.** Right after the problem and fix, say what gets slower, restarts, disappears, changes by default, or went untested on a main path. Use plain words. If there is nothing, add nothing.
- **Trust the model.** Give agents the goal, context and tools, and try the simplest instruction first. Add prompt rules, output repair or restrictions only for a failure you have seen in a current model.
- **Keep the diff the size of the ask.** If it doubles, stop, look for a simpler design, and tell the developer. Fix review findings a real user would hit, plus data loss and your own regressions. Decline the rest with a reason. Never edit review rules to pass review.
- **Don't rewrite Theo's words.** If `git blame` shows Theo last touched any copy (docs, FAQ, descriptions), warn the contributor and get Theo's approval before changing it. Removals are usually fine, but be careful.
- **Finish the job.** "Revert it" includes opening the PR, with no screenshots. If it isn't clear what to revert, ask first. Say "fixed" only after you saw it fail and then pass. If a change touches saved data or sign-in, test it on a copy of an existing install.

## Protect the running app

Use your judgment on defaults. If the developer's request conflicts with a rule here, follow the request and say which rule you broke. Still ask before losing data, opening a security hole, touching the live install, publishing a release, or changing other people's PRs.

- Keep `~/.t3/userdata` read-only. Never serve from it, clean it up or symlink it into dev. Copy settings or secrets only when needed. Linked worktrees seed automatically from small databases.
- For fresh history, stop the target dev server and check disk space first. Migration replaces the destination database with a filtered snapshot of `statev2.sqlite`. In a linked worktree, run `vp run migrate-dev-db`. In a plain clone or main checkout, run `vp run migrate-dev-db --base-dir .t3` then `vp run dev --home-dir .t3` from the repo root.
- Keep servers, Metro and builds attached to your shell unless asked otherwise. Use the harness stop command (`vp` may leave children running). Never kill by name, path or pattern. Only kill a PID captured at launch or, on Linux, the owner of your port from `ss -H -ltnp` after verifying `/proc/<pid>/cwd` is your worktree.
- Bound ad hoc build, bundle and replay loops. On Linux use `systemd-run --user --scope --quiet --collect --slice-inherit -p MemoryMax=4G -p MemorySwapMax=0 -- timeout -k 10 300 <command>`. Where unavailable, cap item count and runtime. After exit 137, shrink the job before retrying.

## Working locally

- Wait while `.t3/setup-running` names a live PID. Never race installs. Check `.t3/setup-failed` for errors. If no `.t3/setup-*` marker exists, run `vp i`. Put extra worktrees next to this one and remove them when done.
- [Dev setup, ports and auth](docs/operations/00_development.md). Keep browser dev single-origin for remote users. Leave `VITE_HTTP_URL` and `VITE_WS_URL` unset.
- To share, run `vp run dev --share --home-dir .t3` from the repo root and give the user the full `pairingUrl:` unopened. Never consume their link or configure `tailscale serve` manually. Mint a replacement with `node apps/server/src/bin.ts pair --base-dir .t3` from the same root.

## Hit every surface

The most common defect here is fixing only the path you tested.

- Ship user-visible changes together on web, desktop (Electron wraps web), `apps/mobile` and `apps/mobile-nitro`. Follow [client parity](docs/internals/18_client-parity.md). Only platform-specific work or a missing existing feature excuses an omission. Never defer a client on a new feature. Core shortcuts include iPad hardware keyboards on both mobile clients.
- Check chat, Settings, command palette and keybindings. Every way in needs a way out and a way to see it (snooze, find snoozed threads, unsnooze). Check local, remote, relay and tunnel use across devices and environments.
- Decide support for each [provider adapter](docs/internals/03_providers.md). Gate behavior on capabilities and keep accounts separate by provider instance.
- Put non-rendering client logic in `packages/client-runtime` even for one client. Search the runtime and every app for copies and fix them together.
- Add each command field to both the wire schema in `packages/contracts` and the matching MCP input. Expose user commands through a shared service reachable by MCP and scheduled tasks.
- [Translate UI changes](docs/internals/14_i18n.md). Run `vp run i18n:generate` in each affected app (`apps/web`, `apps/desktop`, or `apps/mobile` for both mobile clients). Translate the catalogs and run `vp run i18n:check` at the root. Marketing uses `apps/marketing/src/i18n`.

## Taste

Consult the [internal docs](docs/README.md#internals) for unfamiliar constraints or when crossing a trust boundary.

- Complexity belongs at the adapter boundary. Orchestration stays pure, UI stays dumb. Prefer inferred types. Avoid `any`.
- Keep contracts to schemas and small derived helpers. Use `packages/shared` subpath exports for server/client utilities. No barrel exports in `packages/shared`.
- In `apps/server`, keep transport handlers thin. Use [Effect services](docs/internals/02_effect-services.md) with `Effect.fn("Service.operation")`. For Effect API questions see `.repos/effect/LLMS.md`. Never edit or import vendored `.repos/` references. For sparse checkouts use `git show origin/main:.repos/<path>`.
- Client mutations use `createEnvironmentRpcCommand`. Declare protected methods in `CLIENT_GUARDED_RPC_SCOPES`, gate UI with `permissionAtom` and enforce access on the server. Keep raw RPC clients inside `rpc/`.
- [Web UI primitives](docs/internals/10_web-ui.md) own their styling. Derive state during render and act in handlers. Reserve effects for external synchronization and explain each with `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <why>`. Avoid continuously repainting animations. They peg the GPU on high-refresh displays.
- Read [SECURITY.md](SECURITY.md) before audits or report triage. For auth, MCP, guest links and assets, check the [trust boundaries](docs/internals/04_environment-auth.md).
- When asked whether something is a known or upstream issue, search `pingdotgg/t3code` issues, pull requests (open and merged), and discussions before answering. Say which of the three you searched, and link every issue, PR, and discussion you cite by its full URL, not just its number.

## Build and installer completion gate

- For implementation work that changes a shipped client, build the matching installable artifact before handoff and include its path in the final report. This applies even when the request sounds like a small patch or focused checks pass. On Apple Silicon macOS, use `vp run dist:desktop:dmg:arm64`; use the matching `dist:desktop:*` target for other desktop platforms and architectures.
- Build user-facing installers with T3 Connect enabled against the official T3 Code Clerk instance and relay. Patched-nightly builds take their public values from `.env.example` in the checked-out upstream source; do not inject a personal Clerk instance or relay. Verify `T3CODE_CLERK_PUBLISHABLE_KEY`, `T3CODE_CLERK_JWT_TEMPLATE`, `T3CODE_CLERK_CLI_OAUTH_CLIENT_ID`, and `T3CODE_RELAY_URL` resolve through `scripts/lib/public-config.ts`. Never copy telemetry tokens or other credentials into build files or the environment.
- Mobile JS-only changes ship over the air. The `patched-nightly` workflow publishes an EAS Update to the `testflight` channel, and TestFlight builds use the `fingerprint` runtime policy. If the PR's "Native fingerprint diff" check passes (native fingerprint unchanged), use the OTA update and do not build or upload a TestFlight build. Reach for `force_testflight` or a manual build only when native code, config plugins, or native dependencies changed, or the last build is near its 90-day expiry. Say in the handoff which path applies.
- GitHub Actions `CI` runs `Lint` for every pull request, but `.github/scripts/ci-changes.cjs` treats root Markdown files such as `AGENTS.md` as inert, so a docs-only change skips `Build and Typecheck`. When build verification is requested for a docs-only change, run `vp run build:desktop` locally and report that result separately from GitHub Actions.
- Before merging source changes, wait for the GitHub Actions `Check` gate and the relevant `Build and Typecheck` job. A green docs-only `Check` does not prove the app builds.

## Patched nightly commits

- `.github/workflows/patched-nightly.yml` builds main itself. Main is upstream nightly `PATCH_BASE` plus the fork's commits, and `.github/workflows/upstream-sync.yml` merges each newer upstream nightly into it through a PR (merge commit, never squash or rebase) and moves `PATCH_BASE` / `PATCH_BASE_SHA` with it. Conflicts are resolved once, in the sync PR; see [upstream sync](docs/operations/upstream-sync.md). Use `patch: short description` for a self-contained product change meant for the fork build; the prefix is a label, not a selector.
- For pull requests that change product source, choose exactly one Patched nightly option in the PR template. CI requires `patch: description` in both the PR title and every commit subject when the change should ship in patched nightlies.
- Fork changes reach upstream separately: branch from `upstream/main`, never from main, cherry-pick the change over with ordinary commit subjects, and open the PR against `pingdotgg/t3code`. Keep fork-only CI and workflow changes in `ci:` commits. Once upstream lands a change, drop the fork copy on the next sync.
- Every `patch:` commit that changes what users see must end its message with one `Release-Note: <Mobile|Desktop|Server>: <one user-facing sentence>` trailer, in the same final trailer block as `Co-Authored-By` (no blank line between them, or git ignores it). Write the sentence as the benefit, not the implementation. Omit the trailer for CI, fixes to unreleased work, tests and fork-only plumbing; without it the change stays out of the patched nightly notes. Notes are built by `.github/scripts/fork-release-notes.cjs` from fork commits not yet in `PATCH_BASE`, so a feature drops out once upstream lands it.
- Fork-only database migrations go at the end of the manifest, must be idempotent, and are listed in `FORK_MIGRATION_NAMES` (`apps/server/src/persistence/Migrations.ts`); CI fails when one is missing. On an id collision with upstream, move the fork entry to the next free id and never touch an upstream id. Never remove a name from the list. When upstream lands an equivalent migration, make upstream's safe for databases that already have the change, in the sync PR.
- Include code, tests, and fixtures a fork change needs in the same PR; a sync PR that conflicts with one is fixed in the sync PR, not by rewriting main.
- Never ship a change the user has explicitly reverted or excluded; revert it on main and keep the release notes accurate.
- Every fork build and installer, local or CI, across web, desktop, and mobile, includes disconnected-environment thread filtering. The historical commit `6611d52bdf24eb30ae3708f8fc7718334d1892d5` conflicts with current upstream; maintain its port and coverage in the `patch: hide threads from disconnected environments and target fork updates` commit and keep the release-note entry. Never exclude the behavior from a fork build.
- The workflow's `resolve` job needs the repository secret `PATCHED_NIGHTLY_RELEASE_TOKEN` to push release tags whose upstream source history adds workflow files. `upstream-sync.yml` uses it too, to push its branch and open the PR. Use a fine-grained token limited to this repository with Contents, Workflows and Pull requests write access; pass it only to the `resolve` checkout/tag push and the sync job. Keep installer asset uploads on `GITHUB_TOKEN`, and never print or commit the token.
- Patched macOS nightlies must pass `--signed` and require the GitHub Actions secrets `MACOS_CSC_LINK`, `MACOS_CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, and `APPLE_API_ISSUER`. Export `.p12` files with OpenSSL's `-legacy` mode for runner compatibility, base64-encode them for `MACOS_CSC_LINK`, and validate with macOS Security.framework before storing; OpenSSL-only validation does not prove Apple's importer will accept it. Use a noninteractive `SecPKCS12Import` check so validation does not open a password prompt. Store `APPLE_API_KEY` as the raw `.p8` text; the macOS build step writes it to a mode-600 runner temp file for notarization. Map secrets only into that step and fail closed when any are missing. Developer ID signing/notarization does not need a provisioning profile; passkey entitlements are included only when one is configured. Squirrel.Mac requires an update to satisfy the current app's designated code requirement, so bootstrap users from an unsigned or invalidly signed fork build with one manual install of the signed DMG; never disable update signature validation.

## Verifying

- Run `vp test run <files>` and `vp run check <paths>`. Omitting paths checks the entire workspace (~12 GB RAM). Plain `vp lint` and `vp check` fail on the `effecttsgo` plugin. Run Effect snippets from the owning package. Before pushing run `vp run check:changed`. Leave repo-wide checks to CI unless asked.
- Prove every fix. Keep tests only for [realistic, consequential regressions](docs/internals/15_testing.md#what-to-test) missed by existing checks. Extend existing coverage at one layer. Avoid standalone test files for single fixes. Cosmetic polish needs captures only. Keep focused coverage for orchestration, persistence, auth, git safety and provider protocols. Drain async work without sleeps or polling. Use [browser tests](docs/internals/15_testing.md#web-browser-tests) only for behavior that needs a browser. For real-app proof see [Scenarios](docs/internals/15_testing.md#scenarios).
- For visible changes the primary agent walks the integrated flow in a real client, inspects layout and interactions, and fixes rough edges. Use `test-t3-app` or `test-t3-mobile`. Subagents never launch dev servers. Run `vp run mobile:install <ios|android> [device-id]` before Metro. Use free Replay (dev) unless the behavior requires a real provider, then choose its cheapest suitable model.
- Before changing model-facing instructions, MCP descriptions or schemas, or generated titles, read [evals/README.md](evals/README.md) and run the relevant evals. For behavior bugs add a case that fails before the fix and passes afterward.

## Pull requests

- Fork fixes that change application behavior or improve a feature carried in the patched-nightly build always get a PR in `louisefindlay23/t3code`; do not leave this work only on a local branch or wait for a separate PR request. Keep these contributions fork-only unless Louise explicitly asks for an upstream PR.
- This checkout has `gh repo set-default louisefindlay23/t3code` set, and T3 Code's PR tools read it. Without it they rank `upstream` over `origin` and target `pingdotgg/t3code`, where the fork's token gets a 403. For an upstream PR, run `gh pr create --repo pingdotgg/t3code` explicitly instead of the T3 PR tools. A fresh clone needs the default set once.
- Run the relevant build for the exact patched source before opening the PR. After the PR is merged, trigger the matching build or release workflow and verify its result and published artifacts. Merge only after required checks and reviews pass, and only when Louise has asked to ship the change. "Merge" or "auto merge" means turn on GitHub auto-merge and let the checks decide. Never merge with `--admin`, add a ruleset bypass, or edit "Protect Main" unless Louise explicitly asks for that in the current thread, and remove any bypass straight after the merge.
- One request, one PR unless asked to split. Check `git remote get-url origin` before forge commands and use the matching tools. See [contribution policy](CONTRIBUTING.md#one-problem).
- Use a plain conventional title and the [PR template](.github/pull_request_template.md), including **Surfaces**, verification and model/harness credit. Capture before/after images for UI changes, except reverts, and a short video for motion or timing. Upload PR evidence to GitHub. Never commit PR-only assets.
- End commit messages with all `Co-authored-by` lines together: no blank line between them, nothing after them. GitHub drops the credit of any line outside the last paragraph.
- When babysitting, call `watch_pull_request` and end the turn. Never poll. Verify findings against source, fix real ones and explain dismissals. Stay quiet until something changes. Stop when bots are green on the latest commit.

## Documentation

Correct outdated guidance in place. Most changes need no new docs.

- Keep `docs/internals/` for durable decisions, cross-component constraints and traps the code can't explain. Link to source. Skip field lists, control flow, file catalogs and PR summaries. Comment only on a constraint the code cannot show (1–4 lines).
- `docs/user/` helps users accomplish tasks. Maintainer runbooks belong in `docs/operations/`. Track work in issues or project items. Keep plans, research and scratch files outside the worktree.
