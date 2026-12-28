/* Lyra Inject — Phase 00 embed (v1.0.0)
 *
 * Dependency-free presence layer that lets Lyra see and drive this app's UI
 * through the Lyra Inject bridge. An app integrates it with ONE include:
 *
 *   <script type="application/json" id="lyra-inject-config">
 *   {"surface":"my-app","bridge":"http://100.113.87.107:8960","token":"<per-app token>"}
 *   </script>
 *   <script src="/lyra-inject.js" defer></script>
 *
 * Config may also come from window.LYRA_INJECT_CONFIG or data-* attributes on
 * the script tag (data-surface / data-bridge / data-token); the JSON node wins
 * over data attributes, window config wins over both.
 *
 * FAIL-CLOSED: with no token, no bridge, or the local kill switch set
 * (localStorage "lyra-inject-off" === "1"), the embed does nothing at all.
 *
 * App hooks:
 *   window.LyraInject.registerAction(name, fn)  — semantic action; fn(params)
 *                                                 may return a value or Promise
 *   window.LyraInject.setStateHook(fn)          — fn() returns app state merged
 *                                                 into every snapshot
 *   window.LyraInject.kill()                    — disconnect + set kill switch
 *   window.LyraInject.version                   — embed version string
 */
(function () {
  'use strict';
  if (window.__lyraInjectLoaded) return;
  window.__lyraInjectLoaded = true;

  var VERSION = '1.0.0';

  // ---------- config ----------
  var cfg = {};
  try {
    var node = document.getElementById('lyra-inject-config');
    if (node) cfg = JSON.parse(node.textContent || '{}') || {};
  } catch (e) { /* malformed config: stay disabled */ }
  var script = document.currentScript;
  if (script) {
    ['surface', 'bridge', 'token'].forEach(function (k) {
      var v = script.getAttribute('data-' + k);
      if (v && !cfg[k]) cfg[k] = v;
    });
  }
  if (window.LYRA_INJECT_CONFIG) {
    for (var k in window.LYRA_INJECT_CONFIG) cfg[k] = window.LYRA_INJECT_CONFIG[k];
  }
  var SURFACE = cfg.surface, BRIDGE = String(cfg.bridge || '').replace(/\/+$/, ''), TOKEN = cfg.token;
  if (!SURFACE || !BRIDGE || !TOKEN) return; // fail closed
  try { if (localStorage.getItem('lyra-inject-off') === '1') return; } catch (e) {}

  // ---------- tiny xhr helper ----------
  function call(method, path, body, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, BRIDGE + path, true);
      x.setRequestHeader('X-Inject-Surface', SURFACE);
      x.setRequestHeader('X-Inject-Token', TOKEN);
      if (body !== undefined) x.setRequestHeader('Content-Type', 'application/json');
      if (timeoutMs) x.timeout = timeoutMs;
      x.onload = function () {
        var data = null;
        try { data = JSON.parse(x.responseText || 'null'); } catch (e) {}
        if (x.status >= 200 && x.status < 300) resolve(data);
        else reject(new Error('bridge ' + x.status + (data && data.error ? ': ' + data.error : '')));
      };
      x.onerror = function () { reject(new Error('bridge unreachable')); };
      x.ontimeout = function () { reject(new Error('bridge timeout')); };
      x.send(body !== undefined ? JSON.stringify(body) : null);
    });
  }

  // ---------- indicator ----------
  var badge = null;
  function setBadge(mode) {
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'lyra-inject-badge';
      badge.setAttribute('style',
        'position:fixed;right:12px;bottom:12px;z-index:2147483647;' +
        'font:12px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;color:#fff;' +
        'background:rgba(38,24,64,.88);border:1px solid rgba(167,139,250,.65);' +
        'border-radius:999px;padding:4px 10px;pointer-events:none;' +
        'box-shadow:0 2px 10px rgba(0,0,0,.35);display:none');
      (document.body || document.documentElement).appendChild(badge);
    }
    if (mode === 'off') { badge.style.display = 'none'; return; }
    badge.style.display = 'block';
    badge.textContent = mode === 'driving' ? '● Lyra is driving' : '● Lyra connected';
    badge.style.borderColor = mode === 'driving' ? '#f0abfc' : 'rgba(167,139,250,.65)';
  }

  // ---------- snapshot ----------
  function cssPath(el) {
    if (el.id) return '#' + el.id;
    var attrs = ['data-view', 'data-testid', 'data-action', 'name'];
    for (var i = 0; i < attrs.length; i++) {
      var v = el.getAttribute && el.getAttribute(attrs[i]);
      if (v) return el.tagName.toLowerCase() + '[' + attrs[i] + '="' + v.replace(/["\\]/g, '\\$&') + '"]';
    }
    var parts = [], cur = el;
    while (cur && cur !== document.body && parts.length < 6) {
      var tag = cur.tagName.toLowerCase();
      var parent = cur.parentElement;
      if (parent) {
        var sibs = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; });
        if (sibs.length > 1) tag += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(tag);
      cur = parent;
    }
    return parts.join(' > ');
  }
  function visible(el) {
    var r = el.getClientRects();
    if (!r.length) return false;
    var s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  }
  function snapshot() {
    var els = [];
    var found = document.querySelectorAll('a,button,input,select,textarea,[role="button"],[data-view],[tabindex]');
    for (var i = 0; i < found.length && els.length < 150; i++) {
      var el = found[i];
      if (!visible(el)) continue;
      var text = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      els.push({
        tag: el.tagName.toLowerCase(), selector: cssPath(el), text: text,
        disabled: !!el.disabled, value: (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') ? String(el.value || '').slice(0, 80) : undefined
      });
    }
    var app = null;
    if (typeof stateHook === 'function') { try { app = stateHook(); } catch (e) { app = { hookError: String(e && e.message || e) }; } }
    var bodyData = {};
    if (document.body) for (var d = 0; d < document.body.attributes.length; d++) {
      var a = document.body.attributes[d];
      if (a.name.indexOf('data-') === 0) bodyData[a.name.slice(5)] = a.value;
    }
    return {
      surface: SURFACE, url: location.href, path: location.pathname, title: document.title,
      readyState: document.readyState, bodyData: bodyData, app: app,
      text: (document.body ? (document.body.innerText || '').replace(/\s+\n/g, '\n').slice(0, 4000) : ''),
      elements: els, ts: new Date().toISOString()
    };
  }
  function signature(s) { return [s.url, s.title, JSON.stringify(s.bodyData), s.elements.length].join('|'); }

  // ---------- actions ----------
  var registry = Object.create(null);
  var stateHook = null;
  function need(selector) {
    var el = selector ? document.querySelector(selector) : null;
    if (!el) throw new Error('no element matches selector: ' + selector);
    return el;
  }
  function fire(el, type) { el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })); }
  function setValue(el, text) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value');
    if (setter && setter.set) setter.set.call(el, text); else el.value = text;
    fire(el, 'input'); fire(el, 'change');
  }
  function screenshot() {
    return new Promise(function (resolve, reject) {
      try {
        var xml = new XMLSerializer().serializeToString(document.documentElement);
        var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + innerWidth + '" height="' + innerHeight + '"><foreignObject width="100%" height="100%">' + xml + '</foreignObject></svg>';
        var img = new Image();
        img.onload = function () {
          try {
            var c = document.createElement('canvas');
            c.width = innerWidth; c.height = innerHeight;
            c.getContext('2d').drawImage(img, 0, 0);
            resolve({ dataUrl: c.toDataURL('image/png') });
          } catch (e) { reject(new Error('screenshot tainted: ' + e.message)); }
        };
        img.onerror = function () { reject(new Error('screenshot render failed')); };
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      } catch (e) { reject(e); }
    });
  }
  var builtins = {
    snapshot: function () { return snapshot(); },
    click: function (p) { var el = need(p.selector); el.scrollIntoView({ block: 'center' }); el.click(); return { clicked: p.selector }; },
    type: function (p) { var el = need(p.selector); el.focus(); setValue(el, String(p.text || '')); return { typed: p.selector, length: String(p.text || '').length }; },
    select: function (p) { var el = need(p.selector); el.value = p.value; fire(el, 'change'); fire(el, 'input'); return { selected: p.selector, value: el.value }; },
    navigate: function (p) {
      if (p.url) { location.assign(p.url); return { navigating: p.url }; }
      if (p.path) { history.pushState({}, '', p.path); window.dispatchEvent(new PopStateEvent('popstate')); return { navigated: p.path }; }
      throw new Error('navigate needs path or url');
    },
    screenshot: function () { return screenshot(); }
  };
  function runAction(action, params) {
    if (registry[action]) return registry[action](params || {});
    if (builtins[action]) return builtins[action](params || {});
    throw new Error('unknown action: ' + action + ' (registered: ' + Object.keys(registry).concat(Object.keys(builtins)).join(', ') + ')');
  }

  // ---------- events ----------
  var eventQueue = [];
  function pushEvent(kind, detail) {
    eventQueue.push({ kind: kind, detail: String(detail || '').slice(0, 500), ts: new Date().toISOString() });
    if (eventQueue.length > 50) eventQueue.splice(0, eventQueue.length - 50);
  }
  window.addEventListener('error', function (e) { pushEvent('error', e.message || 'window error'); });
  var seenAlerts = new WeakSet();
  function scanAlerts() {
    document.querySelectorAll('[role="alert"], .toast, .toast-message').forEach(function (el) {
      if (!seenAlerts.has(el)) { seenAlerts.add(el); var t = (el.innerText || '').trim(); if (t) pushEvent('toast', t.slice(0, 200)); }
    });
  }

  // ---------- main loop ----------
  var stopped = false, lastSig = '';
  function pushState() {
    var s = snapshot();
    lastSig = signature(s);
    return call('POST', '/api/surface/state', { state: s }).catch(function () {});
  }
  function flushEvents() {
    if (!eventQueue.length) return Promise.resolve();
    var evs = eventQueue.splice(0, eventQueue.length);
    return call('POST', '/api/surface/events', { events: evs }).catch(function () { eventQueue = evs.concat(eventQueue); });
  }
  function execute(actionMsg) {
    setBadge('driving');
    var started = Date.now();
    return Promise.resolve()
      .then(function () { return runAction(actionMsg.action, actionMsg.params); })
      .then(function (result) {
        return call('POST', '/api/surface/result', { id: actionMsg.id, ok: true, result: result === undefined ? null : result });
      })
      .catch(function (err) {
        return call('POST', '/api/surface/result', { id: actionMsg.id, ok: false, error: String(err && err.message || err) });
      })
      .then(function () {
        var wait = Math.max(0, 1200 - (Date.now() - started));
        return new Promise(function (r) { setTimeout(r, wait); });
      })
      .then(pushState)
      .then(function () { setBadge('connected'); });
  }
  function poll() {
    if (stopped) return;
    call('GET', '/api/surface/poll', undefined, 40000)
      .then(function (data) {
        if (data && data.revoked) { stop(); return; }
        var actions = (data && data.actions) || [];
        var chain = Promise.resolve();
        actions.forEach(function (a) { chain = chain.then(function () { return execute(a); }); });
        return chain.then(flushEvents);
      })
      .catch(function () { return new Promise(function (r) { setTimeout(r, 3000); }); })
      .then(function () { if (!stopped) poll(); });
  }
  function stop() {
    stopped = true;
    setBadge('off');
  }
  // debounced change watcher: pushes fresh state when the UI meaningfully changes
  var deb = null;
  function onMutate() {
    scanAlerts();
    if (deb) clearTimeout(deb);
    deb = setTimeout(function () {
      var s = snapshot();
      if (signature(s) !== lastSig) { lastSig = signature(s); call('POST', '/api/surface/state', { state: s }).catch(function () {}); }
    }, 600);
  }
  function start() {
    call('POST', '/api/surface/register', { version: VERSION, url: location.href, title: document.title })
      .then(function (data) {
        if (data && data.revoked) { stop(); return; }
        setBadge('connected');
        return pushState();
      })
      .then(function () {
        if (stopped) return;
        new MutationObserver(onMutate).observe(document.documentElement, { childList: true, subtree: true, attributes: false });
        window.addEventListener('popstate', function () { pushEvent('navigate', location.href); pushState(); });
        poll();
      })
      .catch(function () { /* bridge down: stay invisible, retry on next page load */ });
  }

  window.LyraInject = {
    version: VERSION,
    registerAction: function (name, fn) { registry[name] = fn; pushEvent('register', name); },
    setStateHook: function (fn) { stateHook = fn; },
    registeredActions: function () { return Object.keys(registry).concat(Object.keys(builtins)); },
    kill: function () { try { localStorage.setItem('lyra-inject-off', '1'); } catch (e) {} stop(); },
    revive: function () { try { localStorage.removeItem('lyra-inject-off'); } catch (e) {} if (stopped) { stopped = false; start(); } }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
