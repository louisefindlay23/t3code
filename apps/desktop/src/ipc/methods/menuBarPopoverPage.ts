/**
 * The menu-bar popover's page. It runs sandboxed with no preload: the main process pushes state
 * with `render(...)`, and clicks leave as `t3menubar:` navigations that main intercepts.
 * Every string from outside reaches the DOM through `textContent`.
 */
import { PROVIDER_MARKS } from "@t3tools/shared/providerMarks";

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
  .rings { display: flex; flex-wrap: wrap; row-gap: 10px; padding: 4px 0 2px; }
  .ring { flex: 1; min-width: 72px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
  .ring svg { width: 52px; height: 52px; }
  .pct { font-size: 17px; font-variant-numeric: tabular-nums; }
  .caption { font-size: 11px; color: var(--muted); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ring-ok { stroke: #34c759; } .ring-low { stroke: #ff3b30; }
  @media (prefers-color-scheme: dark) { .ring-ok { stroke: #30d158; } .ring-low { stroke: #ff453a; } }
  a.action { display: block; padding: 4px 6px; margin: 0 -6px; border-radius: 6px; font-size: 14px; }
</style>
<body><div id="root"></div>
<script>
  var ICONS = {
    active: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 1.8h8M4 14.2h8M5 1.8c0 3 3 4.4 3 6.2s-3 3.2-3 6.2M11 1.8c0 3-3 4.4-3 6.2s3 3.2 3 6.2"/></svg>',
    approval: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.3"/><path d="M8 4.6v4M8 11v.1" stroke-linecap="round"/></svg>',
    failed: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5 15 14H1z"/><path d="M8 6v4M8 11.7v.1" stroke="Canvas" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };
  var MARKS = ${JSON.stringify(PROVIDER_MARKS)};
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
      node.textContent = isNaN(at) ? '' : span(now - at);
    });
  }
  function threadRow(thread, iconName, cls, startedAt) {
    var row = el('a', 'row');
    row.href = 't3menubar://open?ref=' + encodeURIComponent(thread.ref);
    row.appendChild(icon(iconName, cls));
    row.appendChild(el('span', 'title', thread.title));
    if (startedAt) { var time = el('span', 'time'); time.dataset.t = startedAt; row.appendChild(time); }
    return row;
  }
  function svg(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var key in attrs) node.setAttribute(key, attrs[key]);
    return node;
  }
  function reset(at) {
    var ms = Date.parse(at) - Date.now();
    return isNaN(ms) || ms <= 0 ? '' : '\\u21bb ' + span(ms).replace(/ \\d+s$/, '');
  }
  // Drawn like the iOS widget: a ring of what is left around the provider's logo.
  function ring(q, w) {
    var column = el('div', 'ring');
    column.title = [q.provider, w.label, w.resetsAt ? reset(w.resetsAt) : ''].filter(Boolean).join(' · ');
    var chart = svg('svg', { viewBox: '0 0 52 52', 'aria-hidden': 'true' });
    var circle = { cx: 26, cy: 26, r: 23, fill: 'none', 'stroke-width': 5 };
    chart.appendChild(svg('circle', Object.assign({ stroke: 'rgba(128,128,128,.28)' }, circle)));
    if (w.remainingPercent > 0) {
      chart.appendChild(svg('circle', Object.assign({
        'class': w.remainingPercent <= 20 ? 'ring-low' : 'ring-ok', 'stroke-linecap': 'round',
        pathLength: 100, 'stroke-dasharray': w.remainingPercent + ' 100', transform: 'rotate(-90 26 26)'
      }, circle)));
    }
    var mark = Object.prototype.hasOwnProperty.call(MARKS, q.driver) ? MARKS[q.driver] : null;
    if (mark) {
      var box = mark.viewBox;
      var logo = svg('svg', { x: 14, y: 14, width: 24, height: 24, viewBox: box[0] + ' ' + box[1] + ' ' + box[2] + ' ' + box[2] });
      // Inline size: the '.ring svg' rule would otherwise stretch the logo to the ring.
      logo.style.width = logo.style.height = '24px';
      logo.appendChild(svg('path', { d: mark.path, 'fill-rule': 'evenodd', fill: q.driver === 'claudeAgent' ? '#d97757' : 'currentColor' }));
      chart.appendChild(logo);
    } else {
      var initial = svg('text', { x: 26, y: 32, 'text-anchor': 'middle', 'font-size': 18, fill: 'currentColor' });
      initial.textContent = q.provider.charAt(0);
      chart.appendChild(initial);
    }
    column.appendChild(chart);
    column.appendChild(el('span', 'pct', w.remainingPercent + '%'));
    column.appendChild(el('span', 'caption', w.label));
    return column;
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
    state.working.forEach(function (t) { root.appendChild(threadRow(t, 'active', '', t.startedAt)); });
    if (state.quotas.length) {
      root.appendChild(el('hr'));
      root.appendChild(el('h2', '', L.quota));
      if (state.banner) {
        var banner = el('div', 'banner'); banner.appendChild(icon('failed')); banner.appendChild(el('span', '', state.banner));
        root.appendChild(banner);
      }
      var rings = el('div', 'rings');
      state.quotas.forEach(function (q) {
        q.windows.forEach(function (w) { rings.appendChild(ring(q, w)); });
      });
      root.appendChild(rings);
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
