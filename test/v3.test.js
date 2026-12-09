// Checks for the v3 add-on: the product pool, themed orders, and that the classic rules did not move.
'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const Game = require('../game.js');
const Arcade = require('../public/arcade-engine.js');
const Rooms = require('../rooms.js');

test('classic rules are unchanged when no set is given', () => {
  assert.strictEqual(Game.PRODUCTS.length, 24);
  assert.strictEqual(Game.product(1).name, 'Milk');
  assert.strictEqual(Game.list(), Game.PRODUCTS);
  assert.deepStrictEqual(Game.apart(), [6, 9]);
  const pen = Game.penalties({ C4: { p: 6, l: 'M' }, C5: { p: 9, l: 'M' }, D4: { p: 15, l: 'M' } });
  assert.strictEqual(pen.reduce((s, x) => s + x.pts, 0), 30 + 75 + 30);
  assert.ok(pen.some(x => x.why === 'Eggs are next to Atta'));
  assert.ok(pen.some(x => x.why === 'Atta 5kg is heavy but not on the bottom level'));
});

test('the pool is big and every name is used once', () => {
  assert.ok(Arcade.POOL.length >= 70);
  assert.strictEqual(new Set(Arcade.POOL.map(x => x[0])).size, Arcade.POOL.length);
});

test('every match draws 24 products with the classic mix', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const set = Arcade.pickSet(Arcade.rng(seed), seed);
    assert.ok(set, 'seed ' + seed);
    assert.strictEqual(set.products.length, 24);
    const count = t => set.products.filter(p => p.tag === t).length;
    assert.strictEqual(count('COLD'), 3);
    assert.strictEqual(count('CHEMICAL'), 3);
    assert.strictEqual(count('HEAVY'), 1);
    assert.strictEqual(count('FRAGILE'), 4);
    assert.strictEqual(set.products.filter(p => p.food === false).length, 7);
    assert.strictEqual(new Set(set.products.map(p => p.name)).size, 24);
    for (let n = 1; n <= 24; n++) {
      assert.strictEqual(set.products[n - 1].n, n);
      assert.strictEqual(set.products[n - 1].tag, Game.PRODUCTS[n - 1].tag);      // same kind at the same number as the classic store
    }
  }
});

test('the same seed gives the same store, other seeds give other stores', () => {
  assert.deepStrictEqual(Arcade.pickSet(Arcade.rng(42), 42).products, Arcade.pickSet(Arcade.rng(42), 42).products);
  const seen = new Set();
  for (let s = 1; s <= 50; s++) seen.add(Arcade.pickSet(Arcade.rng(s), s).products.map(p => p.name).join('|'));
  assert.ok(seen.size > 40);
});

test('penalties use the names of the match, and the classic list is left alone', () => {
  const set = Arcade.pickSet(Arcade.rng(7), 7), name = n => set.products[n - 1].name;
  const ok = { J1: { p: 15, l: 'M' }, J2: { p: 17, l: 'T' }, J3: { p: 24, l: 'B' }, J8: { p: 13, l: 'M' }, J9: { p: 16, l: 'M' }, J10: { p: 22, l: 'M' },
               C2: { p: 9, l: 'B' }, F8: { p: 6, l: 'M' } };
  assert.deepStrictEqual(Game.penalties(ok, set), []);
  const bad = { C4: { p: 6, l: 'M' }, C5: { p: 9, l: 'B' }, D4: { p: 15, l: 'M' }, J8: { p: 1, l: 'M' }, J9: { p: 10, l: 'M' } };
  assert.deepStrictEqual(Game.penalties(bad, set).map(x => x.why).sort(),
    [name(15) + ' is cold but not in J1 to J3', name(1) + ' is food in the chemical zone', name(6) + ' is next to ' + name(9)].sort());
  assert.ok(Game.penalties(bad).some(x => x.why === 'Eggs are next to Atta'));
  assert.strictEqual(Game.current(), null);
});

test('orders are valid and can be delivered', () => {
  const titles = new Set();
  for (let seed = 1; seed <= 100; seed++) {
    const m = new Arcade.Match({ seed, rounds: 16, offline: true }), layout = Arcade.goodLayout(Arcade.rng(seed), 0);
    assert.strictEqual(m.rounds.length, 16);
    for (const R of m.rounds) {
      assert.ok(R.items.length >= 3 && R.items.length <= 5);
      assert.strictEqual(new Set(R.items).size, R.items.length);
      for (const n of R.items) assert.ok(Number.isInteger(n) && n >= 1 && n <= 24);
      assert.ok(typeof R.title === 'string' && R.title.length > 0);
      assert.ok(Arcade.solve(layout, R.items, R), 'seed ' + seed + ' ' + R.id);
      titles.add(R.title);
    }
  }
  assert.ok(titles.size >= 8);
});

test('best sellers are ordered more often than slow sellers', () => {
  const hit = new Array(25).fill(0);
  for (let seed = 1; seed <= 300; seed++) for (const R of new Arcade.Match({ seed, rounds: 16, offline: true }).rounds) for (const n of R.items) hit[n]++;
  const sum = a => a.reduce((s, n) => s + hit[n], 0);
  assert.ok(sum([1, 2, 3, 4, 5]) > sum([20, 21, 22, 23, 24]));
});

test('pack "classic" keeps the original 24 products', () => {
  const m = new Arcade.Match({ seed: 9, rounds: 5, offline: true, pack: 'classic' }), t = m.addHuman('Classic');
  m.start();
  const v = m.viewFor(t);
  assert.strictEqual(v.set, null);
  assert.strictEqual(v.sales, null);
});

test('a solo match plays from stocking to the final with its own products', () => {
  let now = 1000;
  const m = new Arcade.Match({ seed: 5, size: 4, rounds: 3, layoutSecs: 30, orderSecs: 20, offline: true, now: () => now });
  const t = m.addHuman('Testers');
  assert.strictEqual(m.start(), '');
  let v = m.viewFor(t);
  assert.strictEqual(v.phase, 'layout');
  assert.strictEqual(v.set.products.length, 24);
  assert.strictEqual(v.sales[1], 120);
  const layout = Arcade.goodLayout(Arcade.rng(5), 0);
  for (const cell of Object.keys(layout)) assert.strictEqual(m.act(t, { a: 'place', cell, p: layout[cell].p, l: layout[cell].l }), '');
  assert.strictEqual(m.control(t, 'lock'), '');
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(m.control(t, 'next'), '');
    v = m.viewFor(t);
    assert.strictEqual(v.phase, 'order');
    const best = Arcade.solve(t.layout, v.round.items, v.round);
    assert.ok(best);
    assert.strictEqual(m.act(t, { a: 'submit', round: v.round.id, route: best.path }), '');
    now += 5000; m.tick();
    v = m.viewFor(t);
    assert.strictEqual(v.phase, 'reveal');
    assert.strictEqual(v.mine.meters, best.meters);
    assert.strictEqual(v.mine.perfect, 20);
  }
  assert.strictEqual(m.control(t, 'next'), '');
  v = m.viewFor(t);
  assert.strictEqual(v.phase, 'final');
  assert.ok(Array.isArray(v.team.penList));
});

test('room: when the creator leaves, another player gets the controls', () => {
  Rooms._reset();
  const a = JSON.parse(Rooms.act({ a: 'rcreate', name: 'Alpha', size: 4 }, '10.0.0.1'));
  assert.ok(a.ok && a.k);
  const b = JSON.parse(Rooms.act({ a: 'rjoin', code: a.arc.code, name: 'Bravo' }, '10.0.0.2'));
  assert.ok(b.ok && b.k);
  assert.strictEqual(a.arc.host, true);
  assert.strictEqual(b.arc.host, false);
  assert.strictEqual(JSON.parse(Rooms.act({ a: 'rleave', k: a.k }, '10.0.0.1')).ok, true);
  assert.strictEqual(JSON.parse(Rooms.act({ a: 'rstate', k: b.k }, '10.0.0.2')).arc.host, true);
  assert.strictEqual(JSON.parse(Rooms.act({ a: 'rctl', k: b.k, op: 'start' }, '10.0.0.2')).phase, 'layout');
  Rooms._reset();
});

test('the copy of game.js sent to phones still has no route solver, and can switch product sets', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
  let cut = 0;
  const out = src.replace(/\/\*<server-only (\w+)>\*\/[\s\S]*?\/\*<\/server-only>\*\//g, (m, name) => { cut++; return 'function ' + name + '() { return null; }'; });
  assert.strictEqual(cut, 2);
  assert.ok(!/frontier|<\/?server-only/.test(out));
  const box = {};
  box.self = box;
  vm.runInNewContext(out, box);
  const G = box.Game, set = Arcade.pickSet(Arcade.rng(3), 3);
  assert.strictEqual(G.solve(), null);
  G.use({ id: set.id, products: set.products, apart: set.apart });
  assert.strictEqual(G.product(1).name, set.products[0].name);
  assert.strictEqual(G.list().length, 24);
  G.use(null);
  assert.strictEqual(G.product(1).name, 'Milk');
  assert.strictEqual(Game.current(), null);                // the server's own copy was never switched
});
