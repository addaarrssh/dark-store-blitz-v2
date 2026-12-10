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

// ---------------------------------------------------------------- three warehouses (casual matches only)
const MAP_IDS = Game.MAPS.map(m => m.id);
const ALL = [];
for (let r = 0; r < 10; r++) for (let c = 1; c <= 10; c++) ALL.push(Game.cid(r, c));
// every kind of trouble the engine can put on an order (see CRISES and the final boss in arcade-engine.js)
const TROUBLE = [{}, { oneWay: true }, { blocked: ['B4', 'B5'] }, { blocked: ['B4', 'B5', 'B7', 'B8'] }, { oneWay: true, blocked: ['B4', 'B5'] }];

test('warehouses: classic is the default and unknown names fall back to it', () => {
  assert.deepStrictEqual(MAP_IDS, ['classic', 'crossroads', 'galley']);
  for (const m of Game.MAPS) assert.ok(m.name && m.note);
  assert.strictEqual(Game.mapId(), 'classic');
  assert.strictEqual(Game.mapId('nope'), 'classic');
  assert.strictEqual(Game.mapId('constructor'), 'classic');
  assert.strictEqual(Game.mapId(2), 'classic');
  assert.strictEqual(Game.mapId('galley'), 'galley');
  assert.strictEqual(Game.mapNow(), 'classic');
  for (const id of ALL) {
    assert.strictEqual(Game.kindOf(id), Game.kindOf(id, 'classic'), id);
    assert.strictEqual(Game.kindOf(id, 'nope'), Game.kindOf(id), id);
    assert.strictEqual(Game.placeable(id), Game.placeable(id, 'classic'), id);
  }
  assert.strictEqual(Game.kindOf('E4'), 'shelf');
  assert.strictEqual(Game.kindOf('E4', 'crossroads'), 'walk');
  assert.strictEqual(Game.kindOf('C3'), 'walk');
  assert.strictEqual(Game.kindOf('C3', 'galley'), 'shelf');
  assert.deepStrictEqual(ALL.filter(Game.placeable).length, 29);          // used as a callback (extra arguments) it still means classic
});

test('warehouses: the fixed parts are the same everywhere, and each has 20 shelves and 29 squares to stock', () => {
  for (const map of MAP_IDS) {
    const kinds = {};
    for (const id of ALL) { const k = Game.kindOf(id, map); kinds[k] = (kinds[k] || 0) + 1; }
    assert.strictEqual(kinds.start, 1, map); assert.strictEqual(Game.kindOf(Game.START, map), 'start');
    assert.strictEqual(kinds.shelf, 20, map); assert.strictEqual(kinds.cold, 3, map); assert.strictEqual(kinds.chem, 3, map);
    assert.strictEqual(kinds.spare, 3, map); assert.strictEqual(kinds.gap, 1, map);
    assert.strictEqual(ALL.filter(id => Game.placeable(id, map)).length, 29, map);
    for (let c = 1; c <= 10; c++) {
      for (const row of 'ABIJ') assert.strictEqual(Game.kindOf(row + c, map), Game.kindOf(row + c, 'classic'), map + ' ' + row + c);
    }
    for (const row of 'BCDEFGHI') assert.strictEqual(Game.kindOf(row + 6, map), 'walk', map + ' aisle 6 at ' + row);
    for (const id of ALL) assert.ok(['start', 'counter', 'dock', 'walk', 'shelf', 'closed', 'cold', 'spare', 'gap', 'chem'].includes(Game.kindOf(id, map)));
  }
});

test('warehouses: every square can be picked and every walkway leads home, whatever trouble an order brings', () => {
  for (const map of MAP_IDS) for (const t of TROUBLE) {
    const R = Object.assign({ map }, t), tag = map + ' ' + JSON.stringify(t);
    const walks = ALL.filter(id => { const k = Game.kindOf(id, map); return (k === 'walk' || k === 'start') && !Game.isBlocked(R, id); });
    for (const w of walks) {
      const there = Game.pathTo(Game.START, w, R);
      if (!t.blocked && !t.oneWay) assert.ok(there, tag + ': nobody can walk to ' + w);
      if (there) assert.ok(Game.pathTo(w, Game.START, R), tag + ': stuck at ' + w);
    }
    for (const cell of ALL.filter(id => Game.placeable(id, map))) {
      const ok = Game.spots(cell, R).some(s => Game.pathTo(Game.START, s, R) && Game.pathTo(s, Game.START, R));
      assert.ok(ok, tag + ': ' + cell + ' cannot be picked');
      const one = Arcade.solve({ [cell]: { p: 1, l: 'M' } }, [1], R);
      assert.ok(one && one.meters >= 2, tag + ': no route for ' + cell);
      assert.strictEqual(Game.checkRoute({ [cell]: { p: 1, l: 'M' } }, [1], one.path, R), null, tag + ' ' + cell);
    }
  }
});

test('warehouses: the AI stocks a clean, complete store in each one', () => {
  for (const map of MAP_IDS) for (let seed = 1; seed <= 40; seed++) for (const mess of [0, .5, 1]) {
    const L = Arcade.goodLayout(Arcade.rng(seed), mess, map), cells = Object.keys(L), tag = map + ' seed ' + seed;
    assert.strictEqual(cells.length, 24, tag);
    assert.strictEqual(new Set(cells.map(c => L[c].p)).size, 24, tag);
    for (const c of cells) assert.ok(Game.placeable(c, map), tag + ': ' + c + ' cannot hold a product here');
    assert.deepStrictEqual(Game.penalties(L, { map }), [], tag);
    const R = Arcade.randomLayout(Arcade.rng(seed), map);
    assert.strictEqual(Object.keys(R).length, 24, tag);
    for (const c of Object.keys(R)) assert.ok(Game.placeable(c, map), tag + ': random ' + c);
  }
  assert.deepStrictEqual(Arcade.goodLayout(Arcade.rng(3), 0), Arcade.goodLayout(Arcade.rng(3), 0, 'classic'));
});

test('warehouses: penalties are judged on the floor of the match', () => {
  const why = (layout, set) => Game.penalties(layout, set).map(x => x.pts).sort((a, b) => a - b);
  assert.deepStrictEqual(why({ C3: { p: 15, l: 'M' } }, { map: 'galley' }), [75]);                 // a cold item on an ordinary galley shelf
  assert.deepStrictEqual(why({ J2: { p: 15, l: 'M' } }, { map: 'galley' }), []);
  assert.deepStrictEqual(why({ J9: { p: 1, l: 'M' } }, { map: 'crossroads' }), [50]);              // food in the chemical zone
  assert.deepStrictEqual(why({ C2: { p: 6, l: 'M' }, C3: { p: 9, l: 'B' } }, { map: 'galley' }), [30]);
  assert.ok(Game.penalties({ C2: { p: 6, l: 'M' }, C3: { p: 9, l: 'B' } }, { map: 'galley' }).some(x => x.why === 'Eggs are next to Atta'));
});

test('warehouses: generated orders name their floor and can be delivered on it', () => {
  for (const map of MAP_IDS) for (let seed = 1; seed <= 40; seed++) {
    const m = new Arcade.Match({ seed, rounds: 16, offline: true, map }), layout = Arcade.goodLayout(Arcade.rng(seed), 0, map);
    assert.strictEqual(m.map, map);
    for (const R of m.rounds) {
      assert.strictEqual(R.map, map);
      const best = Arcade.solve(layout, R.items, R);
      assert.ok(best, map + ' seed ' + seed + ' ' + R.id);
      assert.strictEqual(Game.checkRoute(layout, R.items, best.path, R, m.set), null, map + ' seed ' + seed + ' ' + R.id);
    }
  }
  assert.strictEqual(new Arcade.Match({ seed: 1, offline: true, map: 'no-such-place' }).map, 'classic');
  assert.strictEqual(new Arcade.Match({ seed: 1, offline: true }).map, 'classic');
});

test('warehouses: a solo match on each floor, from stocking to the final', () => {
  for (const map of MAP_IDS) {
    let now = 1000;
    const m = new Arcade.Match({ seed: 11, size: 5, diff: 'hard', rounds: 3, layoutSecs: 30, orderSecs: 20, offline: true, map, now: () => now });
    const t = m.addHuman('Floor Testers');
    assert.strictEqual(m.viewFor(t).set.map, undefined, map + ': the lobby is drawn on the classic floor');
    assert.strictEqual(m.start(), '');
    let v = m.viewFor(t);
    assert.strictEqual(v.phase, 'layout'); assert.strictEqual(v.set.map, map); assert.strictEqual(v.arc.map, map);
    for (const bot of m.teams.filter(x => !x.human)) {
      assert.strictEqual(Object.keys(bot.layout).length, 24, map);
      for (const c of Object.keys(bot.layout)) assert.ok(Game.placeable(c, map), map + ': an AI team stocked ' + c);
    }
    const wall = ALL.find(id => !Game.placeable(id, map) && Game.kindOf(id, map) !== 'start');
    assert.strictEqual(m.act(t, { a: 'place', cell: wall, p: 1, l: 'M' }), 'That square cannot hold a product.');
    const layout = Arcade.goodLayout(Arcade.rng(11), 0, map);
    for (const cell of Object.keys(layout)) assert.strictEqual(m.act(t, { a: 'place', cell, p: layout[cell].p, l: layout[cell].l }), '', map + ' ' + cell);
    assert.strictEqual(m.control(t, 'lock'), '');
    assert.deepStrictEqual(m.viewFor(t).team.penList, [], map);
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(m.control(t, 'next'), '');
      v = m.viewFor(t);
      assert.strictEqual(v.phase, 'order'); assert.strictEqual(v.round.map, map);
      const best = Arcade.solve(t.layout, v.round.items, v.round);
      assert.ok(best, map + ' order ' + (i + 1));
      assert.strictEqual(m.act(t, { a: 'submit', round: v.round.id, route: best.path }), '', map + ' order ' + (i + 1));
      now += 5000; m.tick();
      v = m.viewFor(t);
      assert.strictEqual(v.phase, 'reveal'); assert.strictEqual(v.mine.meters, best.meters); assert.strictEqual(v.mine.perfect, 20);
    }
    assert.strictEqual(m.control(t, 'next'), '');
    assert.strictEqual(m.viewFor(t).phase, 'final');
  }
  // the classic products on another floor: the phones still learn the floor, and penalties still use it
  const c = new Arcade.Match({ seed: 2, offline: true, pack: 'classic', map: 'galley' }), ct = c.addHuman('Old School');
  assert.strictEqual(c.viewFor(ct).set, null);
  c.start();
  assert.deepStrictEqual(c.viewFor(ct).set, { id: 'm-galley', map: 'galley' });
  assert.strictEqual(c.act(ct, { a: 'place', cell: 'C3', p: 15, l: 'M' }), '');
  c.lock();
  assert.ok(c.viewFor(ct).team.penList.some(x => x.pts === 75));
});

test('warehouses: rooms take the choice, and the live game stays on the classic floor', () => {
  Rooms._reset();
  const g = JSON.parse(Rooms.act({ a: 'rcreate', name: 'Galley Crew', size: 3, map: 'galley' }, '10.0.1.1'));
  assert.ok(g.ok && g.k);
  assert.strictEqual(g.arc.map, 'galley');
  const s = JSON.parse(Rooms.act({ a: 'rctl', k: g.k, op: 'start' }, '10.0.1.1'));
  assert.strictEqual(s.phase, 'layout'); assert.strictEqual(s.set.map, 'galley');
  assert.strictEqual(JSON.parse(Rooms.act({ a: 'ract', k: g.k, op: 'place', cell: 'C3', p: 1, l: 'M' }, '10.0.1.1')).ok, true);     // a shelf in the galley
  assert.strictEqual(JSON.parse(Rooms.act({ a: 'ract', k: g.k, op: 'place', cell: 'D2', p: 2, l: 'M' }, '10.0.1.1')).ok, false);    // a walkway in the galley
  const odd = JSON.parse(Rooms.act({ a: 'rcreate', name: 'Odd Lot', map: 'no-such-place' }, '10.0.1.2'));
  assert.strictEqual(odd.arc.map, 'classic');
  const plain = JSON.parse(Rooms.act({ a: 'rcreate', name: 'Plain' }, '10.0.1.3'));
  assert.strictEqual(plain.arc.map, 'classic');
  // nothing a casual match does moves the floor the live event plays on
  assert.strictEqual(Game.mapNow(), 'classic');
  assert.strictEqual(Game.kindOf('C3'), 'walk'); assert.strictEqual(Game.kindOf('D2'), 'shelf');
  assert.strictEqual(Game.placeable('C3'), false);
  assert.deepStrictEqual(Game.penalties({ D2: { p: 15, l: 'M' } }).map(x => x.pts), [75]);
  Rooms._reset();
});

test('warehouses: the copy of game.js on a phone follows the floor of its match', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
  const out = src.replace(/\/\*<server-only (\w+)>\*\/[\s\S]*?\/\*<\/server-only>\*\//g, (m, name) => 'function ' + name + '() { return null; }');
  assert.ok(!/frontier|<\/?server-only/.test(out));
  const box = {};
  box.self = box;
  vm.runInNewContext(out, box);
  const G = box.Game, set = Arcade.pickSet(Arcade.rng(3), 3);
  G.use({ id: set.id, products: set.products, apart: set.apart, map: 'galley' });
  assert.strictEqual(G.mapNow(), 'galley'); assert.strictEqual(G.kindOf('C3'), 'shelf'); assert.strictEqual(G.placeable('D2'), false);
  assert.deepStrictEqual(Array.from(G.steps('B3')).sort(), ['A3', 'B2', 'B4']);       // C3 is a rack here
  assert.strictEqual(G.kindOf('C3', 'classic'), 'walk');                              // a named floor always wins
  G.use({ id: 'm-crossroads', map: 'crossroads' });
  assert.strictEqual(G.current(), null); assert.strictEqual(G.product(1).name, 'Milk'); assert.strictEqual(G.kindOf('E4'), 'walk');
  G.use({ id: set.id, products: set.products, apart: set.apart });
  assert.strictEqual(G.mapNow(), 'classic');
  G.use(null);
  assert.strictEqual(G.mapNow(), 'classic'); assert.strictEqual(G.kindOf('E4'), 'shelf');
  assert.strictEqual(Game.mapNow(), 'classic');            // the server's own copy was never switched
});
