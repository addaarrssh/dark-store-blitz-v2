// Copyright (c) 2026 Adarsh Sahu (@addaarrssh). All rights reserved.
// DARK STORE BLITZ - casual rooms (friends + AI). Completely separate from the live competition in server.js:
// its own Map, its own keys (they start with "r"), its own clock, nothing saved to disk. It never reads S,
// blitz-save.json, HOST_PIN or ROUNDS_B64. Rooms close by themselves when idle or finished (Render free tier).
'use strict';
const crypto = require('crypto');
const Arcade = require('./public/arcade-engine.js');

const MAX_ROOMS = 80, PER_ADDRESS = 4, IDLE_MS = 20 * 60000, FINAL_MS = 10 * 60000;
const CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ACTIONS = new Set(['rcreate', 'rjoin', 'rstate', 'ract', 'rctl', 'rleave']);
const rooms = new Map();             // code -> { code, m, ip, last, keys:Set }
const keys = new Map();              // key  -> { room, team }
let timers = [];

const handles = a => typeof a === 'string' && ACTIONS.has(a);
const fail = (err, extra) => JSON.stringify(Object.assign({ ok: false, err }, extra || {}));
function newCode() {
  for (let i = 0; i < 60; i++) {
    let c = '';
    for (const x of crypto.randomBytes(4)) c += CODE_CH[x % CODE_CH.length];
    if (!rooms.has(c)) return c;
  }
  return null;
}
function reply(room, team, k) {
  room.last = Date.now();
  const v = room.m.viewFor(team);
  if (k) v.k = k;
  return JSON.stringify(v);
}
function enter(room, name) {
  const t = room.m.addHuman(name);
  if (typeof t === 'string') return fail(t);
  const k = 'r' + crypto.randomBytes(16).toString('hex');
  keys.set(k, { room, team: t }); room.keys.add(k);
  return reply(room, t, k);
}
function drop(room) {
  rooms.delete(room.code);
  for (const k of room.keys) keys.delete(k);
}

function act(b, ip) {
  const a = b.a;
  if (a === 'rcreate') {
    let mine = 0;
    for (const r of rooms.values()) if (r.ip === ip) mine++;
    if (mine >= PER_ADDRESS) return fail('This phone already has ' + mine + ' open rooms. Finish one first.');
    const code = rooms.size < MAX_ROOMS ? newCode() : null;
    if (!code) return fail('The server is busy. Try again in a few minutes, or play solo.');
    const m = new Arcade.Match({ code, size: b.size, diff: b.diff, rounds: b.rounds, layoutSecs: b.layoutSecs, orderSecs: b.orderSecs, auto: b.auto !== false,
                                 pack: b.pack === 'classic' ? 'classic' : undefined, map: b.map });      // map: the warehouse (the engine falls back to classic)
    const room = { code, m, ip, last: Date.now(), keys: new Set() };
    const out = enter(room, b.name);
    if (JSON.parse(out).ok) rooms.set(code, room);
    return out;
  }
  if (a === 'rjoin') {
    const room = rooms.get(String(b.code == null ? '' : b.code).toUpperCase().replace(/[^A-Z0-9]/g, ''));
    if (!room) return fail('No room has that code. Check it with your friend.');
    return enter(room, b.name);
  }
  const e = typeof b.k === 'string' ? keys.get(b.k) : null;
  if (!e || !rooms.has(e.room.code)) return fail('That game has closed. Start a new one.', { gone: true });
  const { room, team } = e;
  if (a === 'rstate') { room.m.tick(); return reply(room, team); }
  if (a === 'ract') {
    const err = room.m.act(team, { a: b.op, cell: b.cell, p: b.p, l: b.l, round: b.round, route: b.route, route2: b.route2, mode: b.mode });
    return err ? fail(err) : reply(room, team);
  }
  if (a === 'rctl') { const err = room.m.control(team, b.op); return err ? fail(err) : reply(room, team); }
  if (a === 'rleave') {
    keys.delete(b.k); room.keys.delete(b.k); room.last = Date.now();
    team.gone = true;                                    // a player who left no longer holds up the order
    if (!room.keys.size) drop(room);
    else if (team.id === room.m.hostId) {
      // the player who made the room has left: the controls go to somebody who is still in
      const next = keys.get(room.keys.values().next().value);
      if (next && next.team) { room.m.hostId = next.team.id; room.m.touch(); }
    }
    return JSON.stringify({ ok: true });
  }
  return fail('Unknown action.');
}

function cleanup() {
  const now = Date.now();
  for (const r of Array.from(rooms.values())) {
    if (now - r.last > IDLE_MS || (r.m.phase === 'final' && now - r.m.finalAt > FINAL_MS)) drop(r);
  }
}
function start() {
  if (timers.length) return;
  timers = [
    setInterval(() => { for (const r of rooms.values()) { try { r.m.tick(); } catch (e) { console.error(e); } } }, 500),
    setInterval(cleanup, 60000)
  ];
  for (const t of timers) if (t.unref) t.unref();
}
function stop() { for (const t of timers) clearInterval(t); timers = []; }
function _reset() { rooms.clear(); keys.clear(); }

module.exports = { handles, act, start, stop, cleanup, _reset, rooms };
