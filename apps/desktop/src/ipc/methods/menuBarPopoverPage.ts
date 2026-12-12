/**
 * The menu-bar popover's page. It runs sandboxed with no preload: the main process pushes state
 * with `render(...)`, and clicks leave as `t3menubar:` navigations that main intercepts.
 * Every string from outside reaches the DOM through `textContent`.
 */
export const MENU_BAR_POPOVER_SCHEME = "t3menubar:";

export const menuBarPopoverPage = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  :root { color-scheme: light dark; --muted: rgba(128,128,128,.9); --track: rgba(128,128,128,.28); --line: rgba(128,128,128,.28); }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: transparent; font: 13px -apple-system, BlinkMacSystemFont, sans-serif; color: CanvasText; user-select: none; cursor: default; }
  body { padding: 10px 12px 8px; }
  h1 { margin: 0 0 6px; font-size: 13px; font-weight: 500; color: var(--muted); }
  h2 { margin: 10px 0 4px; font-size: 12px; font-weight: 600; color: var(--muted); }
  hr { border: 0; border-top: 1px solid var(--line); margin: 8px 0; }
  a { color: inherit; text-decoration: none; }
  .row { display: flex; align-items: center; gap: 8px; padding: 3px 6px; margin: 0 -6px; border-radius: 6px; }
  a.row:hover, a.action:hover { background: rgba(128,128,128,.22); }
  .row svg { flex: none; width: 15px; height: 15px; }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .time { flex: none; color: var(--muted); font-variant-numeric: tabular-nums; }
  .warn { color: #e5a50a; } .bad { color: #e5484d; } .ok { color: #30a46c; }
  .banner { display: flex; gap: 6px; align-items: center; margin: 6px 0; padding: 6px 8px; border-radius: 6px; color: #d9730d; background: rgba(255,149,0,.16); border: 1px solid rgba(255,149,0,.4); font-weight: 500; }
  .banner svg { width: 14px; height: 14px; flex: none; }
  .group { margin-top: 6px; font-weight: 600; color: var(--muted); }
  .quota { display: grid; grid-template-columns: 34px 1fr 40px 62px; gap: 8px; align-items: center; padding: 2px 0; }
  .bar { height: 7px; border-radius: 4px; background: var(--track); overflow: hidden; }
  .fill { height: 100%; border-radius: 4px; }
  .pct { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
  .reset { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  a.action { display: block; padding: 4px 6px; margin: 0 -6px; border-radius: 6px; font-size: 14px; }
</style>
<body><div id="root"></div>
<script>
  var ICONS = {
    bolt: '<svg viewBox="0 0 16 16"><path fill="currentColor" d="M9.3 1 3 9.2h3.9L6.2 15 13 6.4H9z"/></svg>',
    done: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.3"/><path d="m5 8.2 2.1 2.1L11 6"/></svg>',
    approval: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.3"/><path d="M8 4.6v4M8 11v.1" stroke-linecap="round"/></svg>',
    failed: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5 15 14H1z"/><path d="M8 6v4M8 11.7v.1" stroke="Canvas" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };
  var state = null;
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(name, cls) {
    var span = el('span', cls); span.innerHTML = ICONS[name]; span.style.display = 'inline-flex'; return span;
  }
  function span(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + 's';
    var m = Math.floor(s / 60);
    if (m < 60) return m + 'm ' + (s % 60) + 's';
    var h = Math.floor(m / 60);
    return h < 24 ? h + 'h ' + (m % 60) + 'm' : Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
  }
  function tick() {
    var now = Date.now();
    document.querySelectorAll('[data-t]').forEach(function (node) {
      var at = Date.parse(node.dataset.t);
      if (isNaN(at)) { node.textContent = ''; return; }
      var text = span(now - at);
      node.textContent = node.dataset.k === 'ago' ? text + ' ' + state.labels.ago : text;
    });
  }
  function threadRow(thread, iconName, cls, timeKind, timeAt) {
    var row = el('a', 'row');
    row.href = 't3menubar://open?ref=' + encodeURIComponent(thread.ref);
    row.appendChild(icon(iconName, cls));
    row.appendChild(el('span', 'title', thread.title));
    if (timeAt) { var time = el('span', 'time'); time.dataset.t = timeAt; time.dataset.k = timeKind; row.appendChild(time); }
    return row;
  }
  function tone(percent) { return percent <= 5 ? '#e5484d' : percent <= 20 ? '#ff9500' : '#34c759'; }
  function reset(at) {
    var ms = Date.parse(at) - Date.now();
    return isNaN(ms) || ms <= 0 ? '' : '\\u21bb ' + span(ms).replace(/ \\d+s$/, '');
  }
  function render(next) {
    state = next;
    var root = document.getElementById('root');
    root.replaceChildren();
    var L = state.labels;
    root.appendChild(el('h1', '', state.working.length ? L.working : L.idle));
    state.attention.forEach(function (t) {
      root.appendChild(threadRow(t, t.kind === 'failed' ? 'failed' : 'approval', t.kind === 'failed' ? 'bad' : 'warn'));
    });
    state.working.forEach(function (t) { root.appendChild(threadRow(t, 'bolt', '', 'since', t.startedAt)); });
    if (state.recent.length) {
      root.appendChild(el('hr'));
      root.appendChild(el('h2', '', L.recent));
      state.recent.forEach(function (t) { root.appendChild(threadRow(t, 'done', '', 'ago', t.completedAt)); });
    }
    if (state.quotas.length) {
      root.appendChild(el('hr'));
      root.appendChild(el('h2', '', L.quota));
      if (state.banner) {
        var banner = el('div', 'banner'); banner.appendChild(icon('failed')); banner.appendChild(el('span', '', state.banner));
        root.appendChild(banner);
      }
      state.quotas.forEach(function (q) {
        root.appendChild(el('div', 'group', q.provider));
        q.windows.forEach(function (w) {
          var line = el('div', 'quota');
          line.appendChild(el('span', '', w.label));
          var bar = el('div', 'bar'), fill = el('div', 'fill');
          fill.style.width = w.remainingPercent + '%'; fill.style.background = tone(w.remainingPercent);
          bar.appendChild(fill); line.appendChild(bar);
          var pct = el('span', 'pct', w.remainingPercent + '%'); pct.style.color = w.remainingPercent <= 20 ? tone(w.remainingPercent) : '';
          line.appendChild(pct);
          line.appendChild(el('span', 'reset', w.resetsAt ? reset(w.resetsAt) : ''));
          root.appendChild(line);
        });
      });
    }
    root.appendChild(el('hr'));
    [['app', L.open], ['quit', L.quit]].forEach(function (item) {
      var a = el('a', 'action', item[1]); a.href = 't3menubar://' + item[0]; root.appendChild(a);
    });
    tick();
    return document.body.scrollHeight;
  }
  setInterval(function () { if (state && document.visibilityState === 'visible') tick(); }, 1000);
</script>`;
