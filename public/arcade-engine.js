/* Copyright (c) 2026 Adarsh Sahu (@addaarrssh). All rights reserved. */
/* DARK STORE BLITZ - arcade-engine.js : a self-contained match for the casual modes (solo vs AI, friends + AI rooms).
   Runs in the browser (solo, offline) AND on the server (rooms.js). It never touches the live competition.
   Orders are GENERATED here (never rounds.js / ROUNDS_B64). Scoring uses the shared rules in game.js.
   It carries its own route solver because the copy of game.js sent to phones has it removed. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../game.js'));
  else root.ArcadeEngine = factory(root.Game);
})(typeof self !== 'undefined' ? self : this, function (Game) {
  'use strict';

  var BOUNTY = 15;
  var BOT_NAMES = ['Aisle Ninjas', 'Cart Blanche', 'Turbo Pickers', 'Rack Raiders', 'Night Shift', 'Barcode Bandits', 'Pick Pack Pros',
    'Zone Rangers', 'Shelf Life', 'Last Mile Legends', 'SKU Slayers', 'Dock Stars', 'Pallet Jackals', 'Speedy Hawks', 'Basket Cases',
    'Fresh Fleet', 'Ten Minute Club', 'Bin There', 'Scan Masters', 'Crate Expectations', 'Order Up', 'Rapid Rakshaks', 'Kirana Kings', 'Dash Mart Duo'];
  var TITLES = ['Breakfast Rush', 'Midnight Munchies', 'Monthly Grocery', 'Cleaning Day', 'Cold Chain', 'Office Snack', 'Emergency', 'Party Rush',
    'Heavy & Fragile', 'Gourmet', 'Weekend Stock-up', 'Movie Night', 'Exam Week', 'Picnic Pack', 'Late Shift', 'Sunday Brunch'];
  var CRISES = [
    { oneWay: true, crisis: 'Oil spill! Aisle 6 is one-way: enter at B6, walk down to I6. Nobody walks back up it.' },
    { blocked: ['B4', 'B5'], crisis: 'A pallet fell over! Squares B4 and B5 are blocked. Walk around.' },
    { blocked: ['B4', 'B5', 'B7', 'B8'], crisis: 'More pallets down! B4, B5, B7 and B8 are all blocked.' }
  ];
  // How the AI plays. t = when it hands in (share of the order time), extra = meters wasted, perfect = chance of the best route.
  var DIFF = {
    easy:   { layout: 'random', mess: 1,  miss: 0.12, extra: [6, 22], perfect: 0.05, t: [0.45, 0.95] },
    medium: { layout: 'good',   mess: .5, miss: 0.04, extra: [2, 10], perfect: 0.2,  t: [0.3, 0.8] },
    hard:   { layout: 'good',   mess: 0,  miss: 0,    extra: [0, 4],  perfect: 0.55, t: [0.15, 0.55] }
  };

  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clampInt(v, lo, hi, d) { v = Math.round(Number(v)); if (!isFinite(v)) v = d; return Math.max(lo, Math.min(hi, v)); }
  function shuffle(a, rand) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
  function tidy(s) { return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f\u200b-\u200f\u2028-\u202e\ufeff]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function adjacent(x, y) { var p = Game.rc(x), q = Game.rc(y); return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) === 1; }

  // Shortest legal trip from START through every item and back: {meters, path} or null.
  function solve(layout, items, rule) {
    var pick = {}, i, j, cell, sp, full = (1 << items.length) - 1, S0 = Game.START;
    for (i = 0; i < items.length; i++) {
      cell = Game.where(layout, items[i]);
      if (!cell) return null;
      sp = Game.spots(cell, rule);
      for (j = 0; j < sp.length; j++) pick[sp[j]] = (pick[sp[j]] || 0) | (1 << i);
    }
    var m0 = pick[S0] || 0, k0 = S0 + '|' + m0, parent = {}, ring = [[S0, m0, k0]], d = 0, next, f, ns, n, m, k, out;
    parent[k0] = '';
    while (ring.length) {
      next = [];
      for (i = 0; i < ring.length; i++) {
        f = ring[i];
        if (f[0] === S0 && f[1] === full && d > 0) {
          out = []; k = f[2];
          while (k) { out.unshift(k.split('|')[0]); k = parent[k]; }
          return { meters: d, path: out };
        }
        ns = Game.steps(f[0], rule);
        for (j = 0; j < ns.length; j++) {
          n = ns[j]; m = f[1] | (pick[n] || 0); k = n + '|' + m;
          if (parent[k] === undefined) { parent[k] = f[2]; next.push([n, m, k]); }
        }
      }
      ring = next; d++;
    }
    return null;
  }

  // ---------- AI store layouts ----------
  // Every warehouse (MAPS in game.js) has its own squares to stock. They are worked out once per warehouse, always with the
  // warehouse named: this file also runs in the browser, where game.js may be showing another one.
  var FLOORS = {};
  function floorOf(map) {
    map = Game.mapId(map);
    if (FLOORS[map]) return FLOORS[map];
    var rule = { map: map }, place = [], far = {}, r, c, id;
    for (r = 0; r < 10; r++) for (c = 1; c <= 10; c++) { id = Game.cid(r, c); if (Game.placeable(id, map)) place.push(id); }
    place.forEach(function (cell) {
      var best = 999;
      Game.spots(cell, rule).forEach(function (s) { var p = Game.pathTo(Game.START, s, rule); if (p && p.length < best) best = p.length; });
      far[cell] = best;
    });
    var shelves = place.filter(function (cell) { var k = Game.kindOf(cell, map); return k === 'shelf' || k === 'spare'; })
      .sort(function (a, b) { return far[a] - far[b] || (a < b ? -1 : 1); });
    return (FLOORS[map] = { place: place, shelves: shelves });
  }
  function levelFor(p, rand) {
    var t = Game.product(p).tag;
    if (t === 'HEAVY') return 'B';
    if (t === 'FRAGILE') return rand() < 0.5 ? 'M' : 'T';
    return ['B', 'M', 'T'][Math.floor(rand() * 3)];
  }
  // A rule-abiding store: best sellers (low product numbers) nearest to START. mess 0..1 shuffles that order.
  function goodLayout(rand, mess, map) {
    var SH = floorOf(map).shelves, L = {}, cold = [15, 17, 24], chem = [13, 16, 22], rest = [], p, i;
    shuffle(['J1', 'J2', 'J3'], rand).forEach(function (id, n) { L[id] = { p: cold[n], l: levelFor(cold[n], rand) }; });
    shuffle(['J8', 'J9', 'J10'], rand).forEach(function (id, n) { L[id] = { p: chem[n], l: levelFor(chem[n], rand) }; });
    for (p = 1; p <= 24; p++) if (cold.indexOf(p) < 0 && chem.indexOf(p) < 0) rest.push(p);
    var swaps = Math.round((mess || 0) * rest.length);
    for (i = 0; i < swaps; i++) { var a = Math.floor(rand() * rest.length), b = Math.floor(rand() * rest.length), x = rest[a]; rest[a] = rest[b]; rest[b] = x; }
    rest.forEach(function (q, n) { L[SH[n]] = { p: q, l: levelFor(q, rand) }; });
    var e = Game.where(L, 6), at = Game.where(L, 9);
    if (e && at && adjacent(e, at)) {
      for (i = rest.length; i < SH.length; i++) if (!adjacent(e, SH[i])) { L[SH[i]] = L[at]; delete L[at]; break; }
    }
    return L;
  }
  function randomLayout(rand, map) {
    var L = {}, cells = shuffle(floorOf(map).place.slice(), rand);
    for (var p = 1; p <= 24; p++) L[cells[p - 1]] = { p: p, l: ['B', 'M', 'T'][Math.floor(rand() * 3)] };
    return L;
  }

  // ---------- the product pool ----------
  // Every casual match stocks 24 products drawn from this pool. The store keeps the classic shape: product numbers 1..24,
  // the same kind at the same number as the original 24 (3 cold, 3 chemical, 1 heavy, 4 fragile, 4 other non-food, 9 food),
  // and inside each kind the best seller gets the lowest number. So layouts, routes, scoring and the AI work unchanged.
  // [name, emoji, kind, how well it sells (orders the products inside a kind), the baskets it belongs in]
  //   kinds:   FOOD (plain food), FRAGILE, HEAVY, CARE (not food, no label), CHEMICAL, COLD
  //   baskets: bf breakfast, sn snacks, st staples, dr drinks, fr fresh, tr treats, cl cleaning, pc personal care
  var POOL = [
    ['Milk', '🥛', 'FOOD', 100, 'bf st'], ['Maggi', '🍜', 'FOOD', 92, 'sn'], ['Water Bottle', '💧', 'FOOD', 90, 'dr'],
    ['Coke', '🥤', 'FOOD', 85, 'dr sn'], ['Biscuits', '🍪', 'FOOD', 82, 'sn bf'], ['Potato & Onion', '🥔', 'FOOD', 80, 'fr st'],
    ['Tomatoes', '🍅', 'FOOD', 78, 'fr'], ['Tea', '🍵', 'FOOD', 75, 'bf dr'], ['Sunflower Oil', '🌻', 'FOOD', 60, 'st'],
    ['Juice', '🧃', 'FOOD', 58, 'dr bf'], ['Toor Dal', '🥘', 'FOOD', 55, 'st'], ['Ketchup', '🥫', 'FOOD', 52, 'sn st'],
    ['Salt', '🧂', 'FOOD', 50, 'st'], ['Namkeen', '🥨', 'FOOD', 48, 'sn'], ['Apples', '🍎', 'FOOD', 45, 'fr bf'],
    ['Mangoes', '🥭', 'FOOD', 44, 'fr tr'], ['Cornflakes', '🌽', 'FOOD', 42, 'bf'], ['Coffee', '☕', 'FOOD', 40, 'bf dr'],
    ['Carrots', '🥕', 'FOOD', 39, 'fr'], ['Dairy Milk', '🍫', 'FOOD', 38, 'tr sn'], ['Pasta', '🍝', 'FOOD', 36, 'st'],
    ['Bananas', '🍌', 'FOOD', 35, 'fr bf'], ['Poha', '🍛', 'FOOD', 34, 'bf st'], ['Popcorn', '🍿', 'FOOD', 33, 'sn'],
    ['Peanuts', '🥜', 'FOOD', 30, 'sn'], ['Lemons', '🍋', 'FOOD', 29, 'fr dr'], ['Green Chillies', '🌶️', 'FOOD', 28, 'fr'],
    ['Honey', '🍯', 'FOOD', 20, 'bf'], ['Gulab Jamun', '🍮', 'FOOD', 18, 'tr'], ['Almonds', '🌰', 'FOOD', 15, 'sn'],

    ['Bread', '🍞', 'FRAGILE', 95, 'bf'], ['Eggs', '🥚', 'FRAGILE', 75, 'bf'], ['Chips', '🍟', 'FRAGILE', 55, 'sn'],
    ['Grapes', '🍇', 'FRAGILE', 38, 'fr'], ['Croissant', '🥐', 'FRAGILE', 28, 'bf'], ['Cake', '🍰', 'FRAGILE', 24, 'tr'],
    ['Strawberries', '🍓', 'FRAGILE', 20, 'fr tr'], ['Pickle Jar', '🥒', 'FRAGILE', 18, 'st'], ['Mushrooms', '🍄', 'FRAGILE', 16, 'fr'],
    ['Olive Oil', '🍾', 'FRAGILE', 12, 'st'],

    ['Atta 5kg', '🌾', 'HEAVY', 45, 'st'], ['Rice 5kg', '🍚', 'HEAVY', 44, 'st'], ['Water Can 20L', '🚰', 'HEAVY', 40, 'dr'],
    ['Oil Tin 5L', '🛢️', 'HEAVY', 32, 'st'], ['Watermelon', '🍉', 'HEAVY', 30, 'fr'], ['Sugar 5kg', '🍬', 'HEAVY', 28, 'st'],

    ['Tissue Roll', '🧻', 'CARE', 45, 'cl pc'], ['Handwash', '🧼', 'CARE', 40, 'pc cl'], ['Colgate', '🦷', 'CARE', 35, 'pc'],
    ['Shampoo', '🧴', 'CARE', 30, 'pc'], ['Paracetamol', '💊', 'CARE', 26, 'pc'], ['Sponge', '🧽', 'CARE', 20, 'cl'],
    ['Batteries', '🔋', 'CARE', 15, 'pc'], ['Face Mask', '😷', 'CARE', 14, 'pc'], ['Charger Cable', '🔌', 'CARE', 13, 'pc'],
    ['Razor', '🪒', 'CARE', 12, 'pc'], ['Light Bulb', '💡', 'CARE', 11, 'pc'], ['Candles', '🕯️', 'CARE', 9, 'pc'],
    ['Band-Aid Kit', '🩹', 'CARE', 8, 'pc'],

    ['Dish Wash', '🍽️', 'CHEMICAL', 30, 'cl'], ['Harpic', '🚽', 'CHEMICAL', 25, 'cl'], ['Surf Excel', '🧺', 'CHEMICAL', 22, 'cl'],
    ['Floor Cleaner', '✨', 'CHEMICAL', 18, 'cl'], ['Phenyl', '🧪', 'CHEMICAL', 14, 'cl'], ['Glass Cleaner', '💦', 'CHEMICAL', 12, 'cl'],
    ['Air Freshener', '🌬️', 'CHEMICAL', 11, 'cl'], ['Bleach', '⚗️', 'CHEMICAL', 9, 'cl'], ['Mosquito Refill', '🦟', 'CHEMICAL', 8, 'cl pc'],
    ['Ant Spray', '🐜', 'CHEMICAL', 7, 'cl'],

    ['Butter', '🧈', 'COLD', 40, 'bf'], ['Paneer', '🧀', 'COLD', 35, 'st'], ['Chicken', '🍗', 'COLD', 28, 'st'],
    ['Ice Cream Tub', '🍨', 'COLD', 22, 'tr'], ['Lassi', '🍶', 'COLD', 20, 'dr'], ['Cornetto', '🍦', 'COLD', 18, 'tr'],
    ['Frozen Pizza', '🍕', 'COLD', 16, 'sn'], ['Fish', '🐟', 'COLD', 14, 'st'], ['Frozen Peas', '🧊', 'COLD', 12, 'st'],
    ['Kulfi', '🍡', 'COLD', 10, 'tr'], ['Greek Yogurt', '🥣', 'COLD', 6, 'bf']
  ];
  // sold per hour, by product number (1 sells most). Shown to players, and used to decide what gets ordered.
  var SLOT_SOLD = [120, 110, 95, 85, 80, 75, 60, 55, 45, 40, 38, 35, 25, 20, 18, 15, 12, 10, 8, 5, 4, 3, 2, 2];
  // [order title, the kinds / baskets it draws from]
  var THEMES = [
    ['Breakfast Rush', 'bf'], ['Midnight Munchies', 'sn tr'], ['Monthly Grocery', 'st'], ['Cleaning Day', 'cl'],
    ['Cold Chain', 'COLD'], ['Office Snack', 'sn dr'], ['Emergency', 'pc'], ['Party Rush', 'sn dr tr'],
    ['Heavy & Fragile', 'HEAVY FRAGILE'], ['Fresh Basket', 'fr'], ['Weekend Stock-up', 'st cl'], ['Movie Night', 'sn dr tr'],
    ['Exam Week', 'sn dr pc'], ['Picnic Pack', 'fr sn dr'], ['Late Shift', 'dr pc sn'], ['Sunday Brunch', 'bf fr']
  ];
  function kindOfSlot(n) { var t = Game.PRODUCTS[n - 1].tag; return t || (Game.NOT_FOOD.indexOf(n) < 0 ? 'FOOD' : 'CARE'); }
  // The 24 products of one match: {id, products:[{n,name,tag,emoji,food}], apart:[6,9], keys, sold}. Same rand = same store.
  function pickSet(rand, id) {
    var by = {}, slots = {}, products = [], keys = [], sold = {}, ok = true, n, g;
    POOL.forEach(function (x) { (by[x[2]] = by[x[2]] || []).push(x); });
    for (n = 1; n <= Game.PRODUCTS.length; n++) { g = kindOfSlot(n); (slots[g] = slots[g] || []).push(n); sold[n] = SLOT_SOLD[n - 1] || 1; }
    Object.keys(slots).forEach(function (kind) {
      var want = slots[kind], have = shuffle((by[kind] || []).slice(), rand).slice(0, want.length);
      if (have.length < want.length) { ok = false; return; }
      have.sort(function (a, b) { return b[3] - a[3] || (a[0] < b[0] ? -1 : 1); });      // best seller of the kind gets the lowest number
      want.forEach(function (num, i) {
        var x = have[i];
        products[num - 1] = { n: num, name: x[0], tag: kind === 'FOOD' || kind === 'CARE' ? '' : kind, emoji: x[1], food: kind !== 'CARE' && kind !== 'CHEMICAL' };
        keys[num - 1] = [kind].concat(x[4].split(' '));
      });
    });
    return ok ? { id: 's' + id, products: products, apart: [6, 9], keys: keys, sold: sold } : null;
  }

  // ---------- generated orders ----------
  function hits(keys, want) { for (var i = 0; i < keys.length; i++) if (want.indexOf(keys[i]) >= 0) return true; return false; }
  function drawW(list, weight, rand) {         // take one out of the list; heavier ones come out more often
    var tot = 0, i, x;
    for (i = 0; i < list.length; i++) tot += weight(list[i]);
    x = rand() * tot;
    for (i = 0; i < list.length; i++) { x -= weight(list[i]); if (x < 0) return list.splice(i, 1)[0]; }
    return list.pop();
  }
  // With a set: themed orders, best sellers ordered more often. Without one: the original uniform orders, unchanged.
  function makeRounds(n, rand, secs, set, map) {
    var out = [], from = Math.max(1, Math.ceil(n * 0.6)), all = [], where = Game.mapId(map), i, p;
    for (p = 1; p <= 24; p++) all.push(p);
    var themes = set ? shuffle(THEMES.slice(), rand) : null, ti = 0;
    function themed(size) {
      var w = function (num) { return set.sold[num] + 4; }, total = set.products.length;
      var th = null, match = [], rest = [], items = [], j, t, want, num, take;
      for (j = 0; j < themes.length && !th; j++) {           // the next theme this store can fill
        t = themes[(ti + j) % themes.length]; want = t[1].split(' '); match = [];
        for (num = 1; num <= total; num++) if (hits(set.keys[num - 1], want)) match.push(num);
        if (match.length >= 2) { th = t; ti = ti + j + 1; }
      }
      if (!th) match = [];
      take = Math.min(match.length, size >= 4 ? size - 1 : size);     // bigger orders get one add-on from the whole store
      while (items.length < take) items.push(drawW(match, w, rand));
      for (num = 1; num <= total; num++) if (items.indexOf(num) < 0) rest.push(num);
      while (items.length < size) items.push(drawW(rest, w, rand));
      return { title: th ? th[0] : 'Mixed Basket', items: items.sort(function (a, b) { return a - b; }) };
    }
    for (i = 0; i < n; i++) {
      var k = 3 + Math.floor(rand() * (i < n / 2 ? 2 : 3));
      var o = set ? themed(k) : null;
      var R = { id: 'a' + (i + 1), stage: i >= from ? 3 : 2, label: 'Order ' + (i + 1), title: o ? o.title : TITLES[i % TITLES.length],
                items: o ? o.items : shuffle(all.slice(), rand).slice(0, k).sort(function (a, b) { return a - b; }), secs: secs,
                map: where };                 // the warehouse this order is walked in: routing in game.js reads it from here
      if (R.stage === 3) {
        var c = CRISES[Math.floor(rand() * CRISES.length)];
        if (c.oneWay) R.oneWay = true;
        if (c.blocked) R.blocked = c.blocked.slice();
        R.crisis = c.crisis;
      }
      if (n >= 3 && i === n - 1) {
        R.stage = 3; R.label = 'Final boss'; R.title = 'Festival Rush'; R.oneWay = true; R.blocked = ['B4', 'B5']; R.mult = 2;
        R.crisis = 'Everything at once: oil spill in aisle 6 AND pallets on B4 and B5. This order is worth DOUBLE points.';
      }
      out.push(R);
    }
    return out;
  }

  // ---------- one match ----------
  function Match(o) {
    o = o || {};
    this.now = typeof o.now === 'function' ? o.now : Date.now;
    this.size = clampInt(o.size, 2, 20, 8);
    this.diff = DIFF[o.diff] ? o.diff : 'medium';
    this.layoutSecs = clampInt(o.layoutSecs, 30, 1800, 180);
    this.orderSecs = clampInt(o.orderSecs, 20, 300, 60);
    this.auto = o.auto !== false;
    this.code = o.code ? String(o.code) : '';
    this.offline = !!o.offline;
    this.seed = clampInt(o.seed, 1, 2147483646, 1 + Math.floor(Math.random() * 2147483645));
    this.rand = rng(this.seed);
    // every match stocks 24 products drawn from the pool. pack:'classic' keeps the original 24.
    this.map = Game.mapId(o.map);                 // which warehouse (MAPS in game.js). Anything unknown is the classic one.
    this.set = o.pack === 'classic' ? null : pickSet(this.rand, this.seed);
    if (this.set) this.set.map = this.map;
    // what layout penalties are judged on: the products of the match and its warehouse
    this.zone = this.set || (this.map === 'classic' ? null : { map: this.map });
    // The phones learn the warehouse when Round 1 starts. In the lobby they get the products only: the how-to demo
    // on the lobby screen is drawn on the classic floor.
    this.setLobby = this.set ? { id: this.set.id, products: this.set.products, apart: this.set.apart } : null;
    this.setView = this.set ? { id: this.set.id, products: this.set.products, apart: this.set.apart, map: this.map }
                 : this.zone ? { id: 'm-' + this.map, map: this.map } : null;
    this.rounds = makeRounds(clampInt(o.rounds, 1, 16, 5), this.rand, this.orderSecs, this.set, this.map);
    this.teams = []; this.phase = 'lobby'; this.ri = -1; this.endsAt = 0; this.startedAt = 0; this.nextAt = 0;
    this.done = []; this.hunt = {}; this.ver = 1; this.hostId = ''; this.bestC = {}; this.rush = false; this.finalAt = 0; this.n = 0;
  }
  var P = Match.prototype;
  P.touch = function () { this.ver++; };
  P.humans = function () { return this.teams.filter(function (t) { return t.human; }); };
  P.find = function (id) { for (var i = 0; i < this.teams.length; i++) if (this.teams[i].id === id) return this.teams[i]; return null; };
  P.started = function () { return this.phase !== 'lobby' && this.phase !== 'layout'; };

  P.addHuman = function (name) {
    name = tidy(name);
    if (Array.from(name).length < 2) return 'Team name is too short. Use at least 2 letters.';
    if (Array.from(name).length > 24) return 'Team name is too long. Use 24 letters at most.';
    if (this.phase !== 'lobby') return 'This game has already started.';
    if (this.humans().length >= this.size) return 'This room is full.';
    var low = name.toLowerCase();
    if (this.teams.some(function (t) { return t.name.toLowerCase() === low; })) return 'That team name is taken in this room. Pick another one.';
    var t = { id: 'h' + (++this.n), name: name, human: true, layout: {}, res: {}, adj: [] };
    this.teams.push(t);
    if (!this.hostId) this.hostId = t.id;
    this.touch();
    return t;
  };
  P.fillBots = function () {
    var d = DIFF[this.diff], need = this.size - this.teams.length, used = {}, names = shuffle(BOT_NAMES.slice(), this.rand), i = 0, k, nm;
    this.teams.forEach(function (t) { used[t.name.toLowerCase()] = 1; });
    for (k = 0; k < need; k++) {
      do { nm = names[i % names.length] + (i >= names.length ? ' ' + (Math.floor(i / names.length) + 1) : '') + ' 🤖'; i++; } while (used[nm.toLowerCase()]);
      used[nm.toLowerCase()] = 1;
      this.teams.push({ id: 'b' + (++this.n), name: nm, human: false, res: {}, adj: [], due: 0, miss: false,
                        layout: d.layout === 'random' ? randomLayout(this.rand, this.map) : goodLayout(this.rand, d.mess, this.map) });
    }
  };

  // ---------- flow ----------
  P.start = function () {
    if (this.phase !== 'lobby') return 'The game has already started.';
    if (!this.humans().length) return 'Nobody is in the room.';
    this.fillBots();
    this.phase = 'layout'; this.endsAt = this.now() + this.layoutSecs * 1000;
    this.touch(); return '';
  };
  P.lock = function () {
    if (this.phase !== 'layout') return 'Round 1 is not running.';
    this.phase = 'locked'; this.endsAt = 0; this.bestC = {}; this.nextAt = this.auto ? this.now() + 6000 : 0;
    this.touch(); return '';
  };
  P.next = function () {
    if (this.phase !== 'locked' && this.phase !== 'reveal') return 'Wait until this order is over.';
    if (this.ri + 1 >= this.rounds.length) { this.phase = 'final'; this.finalAt = this.now(); this.nextAt = 0; this.touch(); return ''; }
    this.openOrder(this.ri + 1); return '';
  };
  P.openOrder = function (i) {
    var R = this.rounds[i], now = this.now(), top = this.standings()[0], d = DIFF[this.diff], self = this;
    // bounty: on the leader, once an order was played, the leader has points and the room has 3+ teams (same as the live game)
    this.hunt[R.id] = top && this.done.length > 0 && top.pts > 0 && this.teams.length >= 3 ? top.t.id : '';
    this.ri = i; this.phase = 'order'; this.startedAt = now; this.endsAt = now + R.secs * 1000; this.nextAt = 0; this.rush = false;
    this.teams.forEach(function (t) {
      if (t.human) return;
      t.miss = self.rand() < d.miss;
      t.due = now + R.secs * 1000 * (d.t[0] + self.rand() * (d.t[1] - d.t[0]));
    });
    this.touch();
  };
  P.endOrder = function () {
    var R = this.rounds[this.ri];
    this.phase = 'reveal'; this.endsAt = 0;
    if (this.done.indexOf(R.id) < 0) this.done.push(R.id);
    this.nextAt = this.auto ? this.now() + 9000 : 0;
    this.touch();
  };
  P.tick = function () {
    var now = this.now(), self = this;
    if (this.phase === 'layout' && now >= this.endsAt) this.lock();
    if (this.phase === 'order') {
      var R = this.rounds[this.ri];
      // every human handed in: the AI hurries up and the order closes a few seconds later
      if (!this.rush && this.humans().every(function (t) { return t.gone || t.res[R.id]; })) {
        this.rush = true;
        this.endsAt = Math.min(this.endsAt, now + 4000);
        this.teams.forEach(function (t) { if (!t.human && !t.res[R.id] && t.due > now) t.due = now + 300 + self.rand() * 2500; });
        this.touch();
      }
      this.teams.forEach(function (t) { if (!t.human && !t.miss && !t.res[R.id] && now >= t.due && now < self.endsAt) self.botSubmit(t, R, now); });
      if (now >= this.endsAt) this.endOrder();
    }
    if ((this.phase === 'locked' || this.phase === 'reveal') && this.nextAt && now >= this.nextAt) this.next();
    return this.ver;
  };

  // ---------- scoring ----------
  P.best = function (t, R) {
    var k = t.id + '|' + R.id;
    if (!Object.prototype.hasOwnProperty.call(this.bestC, k)) {
      var s = solve(t.layout, R.items, R);
      this.bestC[k] = s ? { meters: s.meters, score: Game.pts(s.meters) * (R.mult || 1), path: s.path } : null;
    }
    return this.bestC[k];
  };
  P.bonusFor = function (R) {
    var earlier = 0;
    this.teams.forEach(function (t) { if (t.res[R.id]) earlier++; });
    return earlier < Math.max(3, Math.ceil(this.teams.length * 0.1)) ? Game.SCORE.speedBonus : 0;
  };
  P.botSubmit = function (t, R, now) {
    var b = this.best(t, R), d = DIFF[this.diff];
    if (!b) { t.miss = true; return; }
    var extra = this.rand() < d.perfect ? 0 : 2 * Math.floor(d.extra[0] / 2 + this.rand() * ((d.extra[1] - d.extra[0]) / 2 + 1));
    var m = b.meters + extra, score = Game.pts(m) * (R.mult || 1);
    t.res[R.id] = { meters: m, score: score, bonus: this.bonusFor(R), perfect: score >= b.score ? Game.SCORE.perfectBonus : 0,
                    mode: null, at: now, route: null, route2: null };
    this.touch();
  };
  P.orderPts = function (r) { return r ? r.score + r.bonus + r.perfect : 0; };
  P.bountyOf = function (t, id) {
    var lead = this.hunt[id];
    if (!lead || lead === t.id || !t.res[id] || this.done.indexOf(id) < 0) return 0;
    var L = this.find(lead);
    return L && this.orderPts(t.res[id]) > this.orderPts(L.res[id]) ? BOUNTY : 0;
  };
  P.totals = function (t) {
    var p = 0, m = 0, bty = 0, id, pen = 0;
    for (id in t.res) if (Object.prototype.hasOwnProperty.call(t.res, id)) { p += this.orderPts(t.res[id]); m += t.res[id].meters; bty += this.bountyOf(t, id); }
    var penList = this.started() ? Game.penalties(t.layout, this.zone) : [];
    penList.forEach(function (x) { pen += x.pts; });
    return { pts: p + bty - pen, meters: m, pen: pen, penList: penList, bounty: bty };
  };
  P.standings = function () {
    var self = this;
    return this.teams.map(function (t) { var x = self.totals(t); x.t = t; return x; })
      .sort(function (a, b) { return b.pts - a.pts || a.meters - b.meters || (a.t.name < b.t.name ? -1 : a.t.name > b.t.name ? 1 : 0); });
  };

  // ---------- actions ----------
  P.act = function (t, b) {
    b = b || {};
    var a = b.a;
    this.tick();
    if (a === 'state') return '';
    if (a === 'place' || a === 'remove') {
      if (this.phase !== 'layout') return this.phase === 'lobby' ? 'Round 1 has not started yet.' : 'Layouts are locked.';
      var cell = b.cell;
      if (!Game.validCell(cell) || !Game.placeable(cell, this.map)) return 'That square cannot hold a product.';
      if (a === 'remove') { if (t.layout[cell]) { delete t.layout[cell]; this.touch(); } return ''; }
      var p = b.p, l = b.l;
      if (typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > 24 || (l !== 'T' && l !== 'M' && l !== 'B')) return 'Pick a product and a level.';
      var old = Game.where(t.layout, p);
      if (old) delete t.layout[old];
      t.layout[cell] = { p: p, l: l };
      this.touch(); return '';
    }
    if (a === 'submit') {
      var R = this.rounds[this.ri];
      if (this.phase !== 'order' || !R || b.round !== R.id) return 'Too late, this order is closed.';
      if (t.res[R.id]) return 'You already handed this one in.';
      var out = Game.scoreSubmission(R, t.layout, { route: b.route, route2: b.route2, mode: b.mode }, this.set);
      if (!out || out.err) return (out && out.err) || 'That route did not work.';
      var best = this.best(t, R);
      t.res[R.id] = { meters: out.meters, score: out.score, bonus: this.bonusFor(R), perfect: best && out.score >= best.score ? Game.SCORE.perfectBonus : 0,
                      mode: out.mode, at: this.now(), route: out.route, route2: out.route2 };
      this.touch(); this.tick(); return '';
    }
    return 'Unknown action.';
  };
  P.control = function (t, op) {
    if (!t || t.id !== this.hostId) return 'Only the player who made this game can do that.';
    this.tick();
    if (op === 'start') return this.start();
    if (op === 'lock') return this.lock();
    if (op === 'next') return this.next();
    if (op === 'auto') {
      this.auto = !this.auto;
      if (!this.auto) this.nextAt = 0;
      else if ((this.phase === 'locked' || this.phase === 'reveal') && !this.nextAt) this.nextAt = this.now() + 5000;
      this.touch(); return '';
    }
    return 'Unknown action.';
  };

  // ---------- the view: exactly the shape player.js already draws (see playerBody in server.js), plus "arc" ----------
  P.viewFor = function (t) {
    var R = (this.phase === 'order' || this.phase === 'reveal') ? this.rounds[this.ri] : null, reveal = this.phase === 'reveal', fin = this.phase === 'final';
    var rows = this.standings(), tot = null, rank = null, i, lay = {}, k;
    for (i = 0; i < rows.length; i++) if (rows[i].t === t) { tot = rows[i]; rank = i + 1; }
    for (k in t.layout) if (Object.prototype.hasOwnProperty.call(t.layout, k)) lay[k] = { p: t.layout[k].p, l: t.layout[k].l };
    var showBoard = reveal || fin, showRank = this.phase === 'locked' || showBoard, stats = null;
    if (reveal) {
      var sub = 0, perf = 0, sum = 0, bm = null;
      this.teams.forEach(function (x) { var r = x.res[R.id]; if (!r) return; sub++; sum += r.meters; if (r.perfect) perf++; if (bm === null || r.meters < bm) bm = r.meters; });
      stats = { submitted: sub, perfect: perf, avgMeters: sub ? Math.round(sum / sub) : null, bestMeters: bm };
    }
    var lead = R ? this.hunt[R.id] : '', L = lead ? this.find(lead) : null, r = R ? t.res[R.id] : null, best = null;
    if (R && reveal) { var b = this.best(t, R); if (b) best = { meters: b.meters, score: b.score, mode: null, path: b.path, path2: null }; }
    var humans = this.humans(), host = this.find(this.hostId);
    return {
      ok: true, now: this.now(), phase: this.phase, endsAt: this.endsAt, pausedLeft: 0, timer: true, demo: false, msg: null,
      ri: this.ri, roundCount: this.rounds.length, podium: fin ? 3 : 0, round: R, sa: R ? this.startedAt : 0, sales: this.set ? this.set.sold : null, set: this.phase === 'lobby' ? this.setLobby : this.setView,
      team: { name: t.name, layout: lay, pts: tot.pts, meters: tot.meters, pen: tot.pen, penList: tot.penList, adj: [],
              rank: showRank ? rank : null, top3: false, devices: 1, bounty: tot.bounty },
      mine: r ? { meters: r.meters, score: r.score, bonus: r.bonus, perfect: r.perfect, mode: r.mode, route: r.route, route2: r.route2 } : null,
      best: best,
      board: showBoard ? rows.slice(0, 10).map(function (x) { return { name: x.t.name, pts: x.pts, meters: x.meters }; }) : null,
      teamCount: this.phase === 'lobby' ? humans.length : this.teams.length,
      stats: stats,
      rules: { bounty: BOUNTY, bountyCounts: true, showdown: null, duelSize: 4, orders: this.rounds.length },
      hunt: L ? { target: L.name, me: lead === t.id, got: reveal ? this.bountyOf(t, R.id) : 0 } : null,
      duel: null,
      arc: { code: this.code, offline: this.offline, host: t.id === this.hostId, hostName: host ? host.name : '',
             humans: humans.map(function (h) { return h.name; }), size: this.size, bots: Math.max(0, this.size - humans.length),
             diff: this.diff, map: this.map, rounds: this.rounds.length, done: this.done.length, auto: this.auto, nextAt: this.nextAt,
             submitted: R ? this.teams.filter(function (x) { return x.res[R.id]; }).length : 0 }
    };
  };

  return { Match: Match, solve: solve, makeRounds: makeRounds, goodLayout: goodLayout, randomLayout: randomLayout, rng: rng, DIFF: DIFF, BOT_NAMES: BOT_NAMES,
           pickSet: pickSet, POOL: POOL, THEMES: THEMES };
});
