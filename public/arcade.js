/* Copyright (c) 2026 Adarsh Sahu (@addaarrssh). All rights reserved. */
/* DARK STORE BLITZ - arcade.js : the home screen and the casual modes (solo vs AI, friends + AI rooms).
   The live event is untouched: "Join live event" opens the old join form. Casual games feed the SAME phone screen
   (player.js) through a small connection adapter, so stocking, walking, hand-in, results and the podium look identical.
   Solo runs fully in this browser (arcade-engine.js, loaded only when needed). Rooms run on the server (rooms.js). */
(function () {
  'use strict';
  var K = window.Kit;
  if (!K) return;
  var esc = K.esc;
  var roomStore = K.store('dsb_room'), prefStore = K.store('dsb_arcade');
  var cur = null, V = null, mode = '', barHtml = '';
  function $(id) { return document.getElementById(id); }
  function show(id, on) { var e = $(id); if (e) e.hidden = !on; }
  function note(t) { var n = $('homeNote'); if (!n) return; n.textContent = t || ''; n.hidden = !t; }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  function loadEngine() {
    return new Promise(function (ok, no) {
      if (window.ArcadeEngine) return ok(window.ArcadeEngine);
      var s = document.createElement('script');
      s.src = '/arcade-engine.js';
      s.onload = function () { if (window.ArcadeEngine) ok(window.ArcadeEngine); else no(); };
      s.onerror = no;
      document.head.appendChild(s);
    });
  }

  // ------------------------------------------------------------------ home
  function stop() {
    if (cur) { try { cur.close(); } catch (e) {} }
    cur = null; V = null; barHtml = '';
    var b = $('arcBar'); if (b) { b.innerHTML = ''; b.hidden = true; }
  }
  function mapName(id) { var M = (window.Game && window.Game.MAPS) || [], i; for (i = 0; i < M.length; i++) if (M[i].id === id) return M[i].name; return ''; }
  function fillForm() {
    var p = prefStore.get() || {}, sel = $('aSize'), ms = $('aMap'), M = (window.Game && window.Game.MAPS) || [], i, h = '';
    if (!sel.options.length) { for (i = 2; i <= 20; i++) h += '<option value="' + i + '">' + i + ' teams</option>'; sel.innerHTML = h; }
    sel.value = String(p.size || 8);
    if (ms) {                         // the warehouses come from game.js, so the menu can never offer one the rules do not know
      if (!ms.options.length) ms.innerHTML = M.map(function (x) { return '<option value="' + esc(x.id) + '" data-h="' + esc(x.note) + '">' + esc(x.name) + '</option>'; }).join('');
      ms.value = p.map || 'classic';
      if (ms.selectedIndex < 0) ms.selectedIndex = 0;
    }
    if (p.diff) $('aDiff').value = p.diff;
    if (p.rounds) $('aRounds').value = String(p.rounds);
    if (p.layoutSecs) $('aLayout').value = String(p.layoutSecs);
    $('aAuto').checked = p.auto !== false;
    if (!$('aName').value) $('aName').value = p.name || '';
  }
  function openMode(m) {
    mode = m;
    show('homeModes', !m); show('arcForm', !!m); show('arcJoin', m === 'friends');
    $('arcTitle').textContent = m === 'friends' ? 'Play with friends + AI' : 'Solo vs AI';
    $('aGo').textContent = m === 'friends' ? 'Make a room' : 'Start solo game';
    note('');
    if (m) { try { $('aName').focus(); } catch (e) {} }
  }
  function home(msg) {
    stop();
    ['join', 'app', 'wait'].forEach(function (id) { show(id, false); });
    show('home', true);
    fillForm(); openMode('');
    note(msg || '');
    try { window.scrollTo(0, 0); history.replaceState(null, '', '/'); } catch (e) {}
  }
  function settings() {
    var s = { name: $('aName').value.replace(/\s+/g, ' ').trim(), size: Number($('aSize').value), diff: $('aDiff').value,
              rounds: Number($('aRounds').value), layoutSecs: Number($('aLayout').value), auto: $('aAuto').checked,
              map: ($('aMap') && $('aMap').value) || 'classic' };
    prefStore.set(s);
    return s;
  }
  function nameOk(s) { if (s.name.length < 2) { note('Type a team name with at least 2 letters.'); return false; } return true; }

  // hand the phone screen over to player.js with an adapter
  function go(name, c) {
    cur = c;
    show('home', false);
    window.PlayerApp.start({ k: 'arc' + Date.now(), name: name, arc: true }, function (cbs) { c.attach(cbs); return c; });
  }

  // ------------------------------------------------------------------ solo: the match runs in this browser
  function soloConn(m, t) {
    var cb = null, last = -1, timer = 0, dead = false;
    function push() { if (dead || !cb) return; var v = m.viewFor(t); last = m.ver; K._syncClock(v.now); cb.onView(v); }
    return {
      attach: function (c) {
        cb = c;
        setTimeout(function () { if (!dead) { cb.onStatus('live'); push(); } }, 0);
        timer = setInterval(function () { if (dead) return; m.tick(); if (m.ver !== last) push(); }, 250);
      },
      send: function (b) {
        var err = m.act(t, b), v = err ? { ok: false, err: err } : m.viewFor(t);
        if (!err && cb) { last = m.ver; K._syncClock(v.now); cb.onView(v); }
        return Promise.resolve(v);
      },
      ctl: function (op) { var err = m.control(t, op); if (err) K.toast(err, 'bad'); else push(); return Promise.resolve(); },
      refresh: function () { push(); return Promise.resolve(true); },
      close: function () { dead = true; clearInterval(timer); },
      leave: function () {},
      view: function () { return null; }, status: function () { return 'live'; }
    };
  }
  function startSolo(s) {
    if (!nameOk(s)) return;
    loadEngine().then(function (E) {
      var m = new E.Match({ size: s.size, diff: s.diff, rounds: s.rounds, layoutSecs: s.layoutSecs, auto: s.auto, map: s.map, offline: true });
      var t = m.addHuman(s.name);
      if (typeof t === 'string') return note(t);
      m.start();
      go(t.name, soloConn(m, t));
    }, function () { note('The game files did not load. Check the connection and reload the page.'); });
  }

  // ------------------------------------------------------------------ rooms: the match runs on the server, this phone asks every second
  function roomConn(k) {
    var cb = null, timer = 0, dead = false, sig = '', lastNow = 0;
    function apply(r) {
      if (dead || !cb || !r) return r;
      if (r.gone) { dead = true; clearTimeout(timer); roomStore.clear(); cb.onGone(); return r; }
      if (r.ok && typeof r.phase === 'string') {
        if (r.now < lastNow) return r;
        lastNow = r.now; K._syncClock(r.now); cb.onStatus('live');
        var s = JSON.stringify(Object.assign({}, r, { now: 0, k: 0 }));
        if (s !== sig) { sig = s; cb.onView(r); }
      } else if (r.net) cb.onStatus('offline');
      return r;
    }
    function poll() {
      if (dead) return;
      K.post({ a: 'rstate', k: k }).then(function (r) { apply(r); if (!dead) timer = setTimeout(poll, document.hidden ? 4000 : 1000); });
    }
    function call(body) { body.k = k; return K.post(body).then(apply); }
    return {
      attach: function (c) { cb = c; poll(); },
      send: function (b) { return call({ a: 'ract', op: b.a, cell: b.cell, p: b.p, l: b.l, round: b.round, route: b.route, route2: b.route2, mode: b.mode }); },
      ctl: function (op) { return call({ a: 'rctl', op: op }).then(function (r) { if (r && !r.ok && !r.gone) K.toast(r.err, 'bad'); }); },
      refresh: function () { return K.post({ a: 'rstate', k: k }).then(apply).then(function () { return true; }); },
      close: function () { dead = true; clearTimeout(timer); },
      leave: function () { K.post({ a: 'rleave', k: k }); roomStore.clear(); },
      view: function () { return null; }, status: function () { return 'live'; }
    };
  }
  function enterRoom(r) {
    roomStore.set({ k: r.k, name: r.team.name, code: r.arc.code });
    try { history.replaceState(null, '', '/?room=' + encodeURIComponent(r.arc.code)); } catch (e) {}
    go(r.team.name, roomConn(r.k));
  }
  function createRoom(s) {
    if (!nameOk(s)) return;
    $('aGo').disabled = true;
    K.post({ a: 'rcreate', name: s.name, size: s.size, diff: s.diff, rounds: s.rounds, layoutSecs: s.layoutSecs, auto: s.auto, map: s.map }).then(function (r) {
      $('aGo').disabled = false;
      if (!r.ok || !r.k) return note(r.err || 'That did not work. Try again.');
      enterRoom(r);
    });
  }
  function joinRoom() {
    var s = settings(), code = $('aCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!nameOk(s)) return;
    if (code.length < 4) return note('Type the 4-letter room code your friend sees on their phone.');
    K.post({ a: 'rjoin', code: code, name: s.name }).then(function (r) {
      if (!r.ok || !r.k) return note(r.err || 'That did not work. Try again.');
      enterRoom(r);
    });
  }

  // ------------------------------------------------------------------ the control strip on the game screen
  function onView(v) { V = v; renderBar(); }
  function btn(act, label, cls) { return '<button type="button" class="' + (cls || 'btn2 small') + '" data-arc="' + act + '">' + label + '</button>'; }
  function renderBar() {
    var b = $('arcBar');
    if (!b) return;
    var a = V && V.arc;
    if (!a || !cur) { b.hidden = true; return; }
    var ph = V.phase, h = '', left = a.nextAt ? Math.max(0, Math.ceil((a.nextAt - K.serverNow()) / 1000)) : 0, lastOne = a.done >= a.rounds;
    h += '<p class="arc-head"><span>' + (a.offline ? '🤖 Solo vs AI' : 'Room <b class="arc-code">' + esc(a.code) + '</b>') + '</span>' +
      '<span class="arc-meta">' + a.size + ' teams · ' + esc(cap(a.diff)) + ' AI · ' + a.rounds + ' orders' +
      (a.map && a.map !== 'classic' ? ' · ' + esc(mapName(a.map)) + ' floor' : '') + '</span></p>';
    if (ph === 'lobby') {
      h += '<p class="arc-people">👥 ' + a.humans.map(esc).join(', ') + (a.bots ? ' <em>+ ' + a.bots + ' AI ' + (a.bots === 1 ? 'team' : 'teams') + '</em>' : '') + '</p>';
      if (!a.offline) h += '<p class="tip">Friends open <b>' + esc(location.host) + '</b>, pick “Play with friends” and type <b>' + esc(a.code) + '</b>.</p>';
    }
    var btns = '';
    if (a.host) {
      if (ph === 'lobby') btns += btn('start', '▶ Start the game', 'btn small');
      else if (ph === 'layout') btns += btn('lock', '🔒 Lock stores now', 'btn small');
      else if (ph === 'locked' || ph === 'reveal') btns += btn('next', lastOne ? '🏁 Final results' : '▶ Next order' + (a.auto && left ? ' (' + left + ' s)' : ''), 'btn small');
      if (ph === 'locked' || ph === 'reveal' || ph === 'order') btns += btn('auto', a.auto ? 'Auto: ON' : 'Auto: OFF');
    } else if (ph === 'lobby') h += '<p class="waitbuzz">Waiting for ' + esc(a.hostName) + ' to start</p>';
    else if ((ph === 'locked' || ph === 'reveal') && a.auto && left) h += '<p class="tip">Next order in ' + left + ' s</p>';
    if (ph === 'order') h += '<p class="tip">' + a.submitted + ' of ' + V.teamCount + ' teams handed in. The order closes early once every player has.</p>';
    if (!a.offline && ph === 'lobby') btns += btn('copy', '🔗 Copy invite link');
    if (ph === 'final') btns += btn('again', a.offline ? '↻ Play again' : '↻ New game', 'btn small');
    btns += btn('leave', 'Leave', 'link');
    h += '<div class="arc-btns">' + btns + '</div>';
    if (h !== barHtml) { barHtml = h; b.innerHTML = h; }
    b.hidden = false;
  }
  setInterval(function () { if (V && cur) renderBar(); }, 500);

  function leave() {
    if (!window.confirm('Leave this game?')) return;
    if (cur && cur.leave) cur.leave();
    roomStore.clear();
    window.PlayerApp.toHome('');
  }

  // ------------------------------------------------------------------ taps
  function handle(x) {
    if (x === 'solo' || x === 'friends') return openMode(x);
    if (x === 'back') return openMode('');
    if (x === 'live') { stop(); show('home', false); window.PlayerApp.showJoin(''); return; }
    if (x === 'joincode') return joinRoom();
    if (x === 'leave') return leave();
    if (x === 'again') {
      var solo = V && V.arc && V.arc.offline;
      if (cur && cur.leave) cur.leave();
      roomStore.clear();
      window.PlayerApp.toHome('');
      if (solo) startSolo(prefStore.get() || {}); else openMode('friends');
      return;
    }
    if (x === 'copy') {
      var url = location.origin + '/?room=' + encodeURIComponent(V.arc.code);
      try { navigator.clipboard.writeText(url).then(function () { K.toast('Invite link copied.', 'ok'); }, function () { K.toast(url); }); }
      catch (e) { K.toast(url); }
      return;
    }
    if (cur && cur.ctl && (x === 'start' || x === 'lock' || x === 'next' || x === 'auto')) { K.sound('pop'); cur.ctl(x); }
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-arc]') : null;
    if (!t || t.disabled) return;
    ev.preventDefault();
    handle(t.getAttribute('data-arc'));
  });

  // called once by player.js when this phone is not in a live-event team
  function boot() {
    if (!$('home') || !window.PlayerApp) return false;
    var f = $('arcForm');
    if (f && !f._on) { f._on = 1; f.addEventListener('submit', function (ev) { ev.preventDefault(); var s = settings(); if (mode === 'friends') createRoom(s); else startSolo(s); }); }
    var s = roomStore.get();
    if (s && s.k) { go(s.name || '', roomConn(s.k)); return true; }        // came back to a room after a refresh
    var q = '';
    try { q = new URLSearchParams(location.search).get('room') || ''; } catch (e) {}
    home('');
    if (q) { openMode('friends'); $('aCode').value = q.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); }
    return true;
  }

  window.Arcade = { boot: boot, home: home, onView: onView, leave: leave, stop: stop };
})();
