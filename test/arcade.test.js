'use strict';
// Casual modes: the AI engine and the rooms. None of this touches the live game in server.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Game = require('../game.js');
const A = require('../public/arcade-engine.js');
const Rooms = require('../rooms.js');

test('arcade: every generated order can be delivered', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rounds = A.makeRounds(16, A.rng(seed), 60), L = A.goodLayout(A.rng(seed), 0);
    for (const R of rounds) assert.ok(A.solve(L, R.items, R), 'seed ' + seed + ' ' + R.id);
  }
});

test('arcade: a careful AI store follows every placing rule', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const L = A.goodLayout(A.rng(seed), 0);
    assert.equal(Object.keys(L).length, 24);
    assert.deepEqual(Game.penalties(L), []);
  }
});

test('arcade: solo match fills with AI, scores a human by the game rules and reaches the final', () => {
  let now = 1e6;
  const m = new A.Match({ size: 6, diff: 'hard', rounds: 3, seed: 42, now: () => now, layoutSecs: 30, orderSecs: 30 });
  const me = m.addHuman('Tester');
  assert.equal(typeof me, 'object');
  assert.equal(m.control(me, 'start'), '');
  assert.equal(m.teams.length, 6);
  const L = A.goodLayout(A.rng(9), 0);
  for (const cell of Object.keys(L)) assert.equal(m.act(me, { a: 'place', cell, p: L[cell].p, l: L[cell].l }), '');
  assert.equal(m.control(me, 'lock'), '');
  assert.equal(m.control(me, 'next'), '');
  assert.equal(m.phase, 'order');
  const R = m.rounds[m.ri], s = A.solve(me.layout, R.items, R);
  assert.equal(m.act(me, { a: 'submit', round: R.id, route: s.path }), '');
  assert.equal(me.res[R.id].perfect, Game.SCORE.perfectBonus);
  for (let i = 0; i < 4000 && m.phase !== 'final'; i++) { now += 500; m.tick(); }
  assert.equal(m.phase, 'final');
  const v = m.viewFor(me);
  assert.equal(v.board.length, 6);
  assert.ok(v.team.rank >= 1);
  assert.ok(m.teams.filter(t => !t.human).every(t => Object.keys(t.res).length > 0), 'every AI team delivered something');
});

test('rooms: friends + AI room has its own keys and only its creator controls it', () => {
  const c = JSON.parse(Rooms.act({ a: 'rcreate', name: 'Host Team', size: 4, diff: 'easy', rounds: 5 }, '10.0.0.1'));
  assert.equal(c.ok, true);
  assert.match(c.k, /^r[0-9a-f]{32}$/);
  assert.match(c.arc.code, /^[A-Z2-9]{4}$/);
  const j = JSON.parse(Rooms.act({ a: 'rjoin', code: c.arc.code.toLowerCase(), name: 'Friend' }, '10.0.0.2'));
  assert.equal(j.ok, true);
  assert.equal(j.arc.host, false);
  assert.equal(JSON.parse(Rooms.act({ a: 'rctl', k: j.k, op: 'start' }, '10.0.0.2')).ok, false);
  const s = JSON.parse(Rooms.act({ a: 'rctl', k: c.k, op: 'start' }, '10.0.0.1'));
  assert.equal(s.phase, 'layout');
  assert.equal(s.teamCount, 4);
  assert.equal(JSON.parse(Rooms.act({ a: 'rstate', k: 'rnope' }, '10.0.0.1')).gone, true);
  assert.equal(Rooms.handles('join'), false);
  assert.equal(Rooms.handles('replay'), false);
  assert.equal(Rooms.handles('remove'), false);
  Rooms._reset();
});
