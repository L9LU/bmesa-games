const test = require('node:test');
const assert = require('node:assert');
const { RULES, playerPoints, validateSquad, scoreSquad, countTransfers } = require('../src/rules');

const stat = (o = {}) => ({ played: true, goals: 0, assists: 0, saves: 0, pen_saved: 0, pen_missed: 0, own_goals: 0, yellow: 0, red: 0, mvp: false, ...o });

test('forward goal + assist + MVP', () => {
  assert.strictEqual(playerPoints(stat({ goals: 2, assists: 1, mvp: true }), 'FWD', 3).total, 2 + 8 + 3 + 3);
});

test('keeper clean sheet and saves', () => {
  assert.strictEqual(playerPoints(stat({ saves: 7 }), 'GK', 0).total, 2 + 4 + 2);
});

test('defender concedes 5', () => {
  assert.strictEqual(playerPoints(stat(), 'DEF', 5).total, 2 - 2);
});

test('did not play scores 0', () => {
  assert.strictEqual(playerPoints(null, 'MID', 0).total, 0);
});

/**
 * 7-a-side squad of 9: slot 1 GK, slots 2-7 outfield starters (2-2-2), slot 8 bench GK, slot 9 bench outfield.
 * Player 9 is the extra outfield player (a DEF here), on the bench.
 */
function squad() {
  const players = new Map();
  const add = (id, position, team_id, price = 60) => players.set(id, { id, name: `P${id}`, position, team_id, price, active: true });
  add(1, 'GK', 1, 45); add(2, 'GK', 2, 45);
  add(3, 'DEF', 1); add(4, 'DEF', 2); add(5, 'MID', 3); add(6, 'MID', 4); add(7, 'FWD', 5); add(8, 'FWD', 3); add(9, 'DEF', 4);
  const picks = [
    { player_id: 1, slot: 1 }, { player_id: 3, slot: 2 }, { player_id: 4, slot: 3 }, { player_id: 5, slot: 4 },
    { player_id: 6, slot: 5 }, { player_id: 7, slot: 6 }, { player_id: 8, slot: 7 }, { player_id: 2, slot: 8 }, { player_id: 9, slot: 9 },
  ].map((p) => ({ ...p, is_captain: p.slot === 6, is_vice: p.slot === 4 }));
  return { players, picks };
}

test('rules are 7-a-side: 7 starters, squad of 9', () => {
  assert.strictEqual(RULES.squadSize, 9);
  assert.strictEqual(RULES.starterSlots.length, 7);
});

test('valid squad passes', () => {
  const { players, picks } = squad();
  assert.deepStrictEqual(validateSquad(picks, players), { ok: true, cost: 2 * 45 + 7 * 60 });
});

test('the extra outfield player can be any position', () => {
  for (const pos of ['DEF', 'MID', 'FWD']) {
    const { players, picks } = squad();
    players.get(9).position = pos;
    assert.ok(validateSquad(picks, players).ok, `extra ${pos} should be allowed`);
  }
});

test('squad shape is enforced', () => {
  let s = squad();
  s.players.get(9).position = 'GK'; // a third goalkeeper in an outfield slot
  assert.match(validateSquad(s.picks, s.players).error, /Goalkeepers can only go/);
  s = squad();
  s.players.get(4).position = 'MID'; // DEFs drop to 2 (3 and extra 9)... make the extra a MID too -> only 1 DEF
  s.players.get(9).position = 'MID';
  assert.match(validateSquad(s.picks, s.players).error, /at least 2 DEFs/);
  s = squad();
  assert.match(validateSquad(s.picks.slice(0, 8), s.players).error, /exactly 9/);
});

test('over budget and team limit fail', () => {
  const { players, picks } = squad();
  for (const id of [3, 4, 5, 6, 7]) players.get(id).price = 150; // 960 > 800
  assert.match(validateSquad(picks, players).error, /budget/);
  const s2 = squad();
  for (const id of [3, 5, 6, 7]) s2.players.get(id).team_id = 9;
  assert.match(validateSquad(s2.picks, s2.players).error, /Max 3/);
  assert.match(validateSquad(s2.picks, s2.players, 3).error, /Max 3/);
  assert.ok(!/Max/.test(validateSquad(s2.picks, s2.players, 4).error || '')); // the final allows up to 5
});

test('captain doubles, auto-sub and vice fallback', () => {
  const { picks } = squad();
  const info = new Map([
    [1, { points: 6, played: true, done: true }],
    [3, { points: 2, played: true, done: true }],
    [4, { points: 0, played: false, done: true }],   // missed → bench outfield (9) comes on
    [5, { points: 5, played: true, done: true }],
    [6, { points: 2, played: true, done: true }],
    [7, { points: 0, played: false, done: true }],   // captain missed → vice (5) doubles
    [8, { points: 3, played: true, done: true }],
    [2, { points: 9, played: true, done: true }],    // bench GK not needed
    [9, { points: 4, played: true, done: true }],
  ]);
  const r = scoreSquad(picks, info, 4);
  // 6 + 2 + 5*2 + 2 + 3 + 4 (sub) - 4 hit
  assert.strictEqual(r.total, 23);
  assert.ok(r.lineup.find((l) => l.slot === 9).subIn);
  assert.ok(!r.lineup.find((l) => l.slot === 8).subIn);
});

test('bench goalkeeper comes on when the starter misses out', () => {
  const { picks } = squad();
  const info = new Map([...Array(9)].map((_, i) => [i + 1, { points: 2, played: true, done: true }]));
  info.set(1, { points: 0, played: false, done: true });
  const r = scoreSquad(picks, info);
  assert.ok(r.lineup.find((l) => l.slot === 8).subIn);
  assert.strictEqual(r.total, 2 * 7 + 2); // 6 outfield starters + bench GK, captain (slot 6) doubled
});

test('no auto-sub while matches pending', () => {
  const { picks } = squad();
  const info = new Map([1, 2, 3, 5, 6, 7, 8, 9].map((id) => [id, { points: 2, played: true, done: true }]));
  info.set(4, { points: 0, played: false, done: false });
  assert.ok(!scoreSquad(picks, info).lineup.find((l) => l.slot === 9).subIn);
});

test('countTransfers', () => {
  assert.strictEqual(countTransfers([1, 2, 3], [1, 4, 5]), 2);
});

test('starting seven must include every position', () => {
  const saved = RULES.composition;
  // A squad shape where benching a whole position is possible: min 3 DEF, 1 MID (+1 extra outfield)
  RULES.composition = { GK: 2, DEF: 3, MID: 1, FWD: 2 };
  try {
    const players = new Map();
    const add = (id, position, team_id) => players.set(id, { id, name: `P${id}`, position, team_id, price: 50, active: true });
    add(1, 'GK', 1); add(2, 'GK', 2); add(3, 'DEF', 1); add(4, 'DEF', 2); add(5, 'DEF', 3); add(6, 'MID', 4); add(7, 'FWD', 5); add(8, 'FWD', 3); add(9, 'FWD', 4);
    const lineup = (starters, benchOut) => [
      { player_id: 1, slot: 1 }, ...starters.map((id, i) => ({ player_id: id, slot: i + 2 })),
      { player_id: 2, slot: 8 }, { player_id: benchOut, slot: 9 },
    ].map((p) => ({ ...p, is_captain: p.slot === 6, is_vice: p.slot === 5 }));
    // Only midfielder on the bench -> rejected
    assert.match(validateSquad(lineup([3, 4, 5, 7, 8, 9], 6), players).error, /at least 1 midfielder/);
    // Midfielder starts, a defender on the bench -> fine
    assert.ok(validateSquad(lineup([3, 4, 6, 7, 8, 9], 5), players).ok);
  } finally {
    RULES.composition = saved;
  }
});

test('migration moves saved 8-player squads to the 9-slot layout once', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { migrate } = require('../src/migrations');
  const db = new PGlite(); // in-memory
  // Old schema: slots 1-8 (7 = bench GK, 8 = bench outfield)
  await db.exec(`CREATE TABLE events (slug TEXT, players_info TEXT);
    INSERT INTO events VALUES ('male-football', '6-a-side');
    ALTER TABLE events ADD COLUMN id SERIAL, ADD COLUMN format TEXT, ADD COLUMN name TEXT, ADD COLUMN category TEXT, ADD COLUMN awards TEXT, ADD COLUMN venue TEXT, ADD COLUMN sort INT;
    ALTER TABLE events ADD COLUMN notes TEXT;
    CREATE TABLE teams (id INT, name TEXT, short TEXT);
    CREATE TABLE gameweeks (id INT, sort INT, deadline TIMESTAMPTZ);
    CREATE TABLE players (id SERIAL, team_id INT, active BOOLEAN DEFAULT true);
    CREATE TABLE placements (event_id INT, position INT, team_id INT);
    CREATE TABLE disqualifications (event_id INT, team_id INT, note TEXT, PRIMARY KEY (event_id, team_id));
    CREATE TABLE announcements (id SERIAL, title TEXT, body TEXT);
    CREATE TABLE fixtures (id SERIAL, event_id INT, round TEXT, day INT, starts_at TIMESTAMPTZ, venue TEXT, status TEXT, home_team_id INT, away_team_id INT, home_label TEXT, away_label TEXT, home_score INT, away_score INT, gameweek_id INT);
    CREATE TABLE gw_picks (user_id INT, gameweek_id INT, player_id INT, slot INT NOT NULL CHECK (slot BETWEEN 1 AND 8), PRIMARY KEY (user_id, gameweek_id, slot));
    INSERT INTO gw_picks SELECT 1, 1, s * 10, s FROM generate_series(1, 8) s;`);
  const q = (t, p) => db.query(t, p);
  await migrate(q);
  await migrate(q); // second run must do nothing
  const { rows } = await db.query('SELECT player_id, slot FROM gw_picks ORDER BY slot');
  assert.deepStrictEqual(rows.map((r) => [r.slot, r.player_id]), [[1, 10], [2, 20], [3, 30], [4, 40], [5, 50], [6, 60], [8, 70], [9, 80]]);
  const ev = await db.query("SELECT players_info FROM events WHERE slug = 'male-football'");
  assert.match(ev.rows[0].players_info, /7-a-side/);
  const tt = await db.query("SELECT (SELECT count(*)::int FROM events WHERE slug = 'table-tennis') AS e, (SELECT count(*)::int FROM fixtures f JOIN events e ON e.id = f.event_id WHERE e.slug = 'table-tennis') AS f");
  assert.deepStrictEqual(tt.rows[0], { e: 0, f: 0 }); // added, then removed when it was cancelled
  await db.close();
});

const { leagueTable, finalists } = require('../src/league');
const match = (h, a, hs, as) => ({ round: 'League · Matchday 1', home_team_id: h, away_team_id: a, home_score: hs, away_score: as, status: hs == null ? 'scheduled' : 'finished' });
const order = (fx) => leagueTable(fx).table.map((r) => r.team_id);

test('league table: points, and unplayed or live matches do not count', () => {
  const fx = [match(2, 3, 2, 0), match(4, 5, 1, 1), match(2, 4), { ...match(3, 5, 4, 0), status: 'live' }];
  const { table, complete } = leagueTable(fx);
  assert.strictEqual(complete, false);
  assert.deepStrictEqual(table.map((r) => [r.team_id, r.p, r.pts, r.gd]), [[2, 1, 3, 2], [4, 1, 1, 0], [5, 1, 1, 0], [3, 1, 0, -2]]);
  assert.strictEqual(finalists(fx), null);
});

test('league tiebreakers: goal difference, then goals scored, then head to head', () => {
  assert.deepStrictEqual(order([match(2, 4, 1, 0), match(3, 5, 3, 0)]).slice(0, 2), [3, 2]); // goal difference
  assert.deepStrictEqual(order([match(2, 4, 1, 0), match(3, 5, 3, 2)]).slice(0, 2), [3, 2]); // goals scored
  // 2 and 3 finish level on points, goal difference and goals scored; 3 beat 2
  const h2h = [match(2, 3, 0, 1), match(2, 4, 2, 0), match(2, 5, 1, 0), match(3, 4, 2, 0), match(3, 5, 0, 1), match(4, 5, 5, 0)];
  const t = leagueTable(h2h).table;
  const [a, b] = [t.find((r) => r.team_id === 2), t.find((r) => r.team_id === 3)];
  assert.deepStrictEqual([a.pts, a.gd, a.gf], [b.pts, b.gd, b.gf]);
  assert.ok(b.rank < a.rank);
  assert.deepStrictEqual(finalists(h2h), [3, 2]);
});

test('finalists are not picked when 2nd and 3rd cannot be separated', () => {
  const allDraws = [match(2, 3, 1, 1), match(4, 5, 1, 1), match(2, 4, 1, 1), match(3, 5, 1, 1), match(2, 5, 1, 1), match(3, 4, 1, 1)];
  assert.ok(leagueTable(allDraws).table.every((r) => r.tied && r.rank === 1));
  assert.strictEqual(finalists(allDraws), null);
});

test('league migration rewrites the old knockout fixtures in place, once', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { migrate } = require('../src/migrations');
  const { seedBase } = require('../src/seed');
  const db = new PGlite();
  await db.exec(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'schema.sql'), 'utf8'));
  const q = (t, p) => db.query(t, p);
  await seedBase(q);
  const show = async () => (await q(`SELECT e.slug, f.round, f.day, coalesce(h.name, f.home_label) AS h, coalesce(a.name, f.away_label) AS a, g.sort AS gw, f.starts_at
      FROM fixtures f JOIN events e ON e.id = f.event_id LEFT JOIN teams h ON h.id = f.home_team_id LEFT JOIN teams a ON a.id = f.away_team_id
      LEFT JOIN gameweeks g ON g.id = f.gameweek_id WHERE e.category = 'Football' ORDER BY f.starts_at`)).rows;
  const fresh = await show(); // what a brand-new database gets

  // Put the football fixtures back to the old knockout programme, as on the live site
  const old = [['male-football', 'Playoff', 'Year 1', 'Year 2', null, null, 1], ['male-football', 'Semi-final 1 · Leg 1', 'Year 3', 'Year 4', null, null, 1],
    ['male-football', 'Semi-final 2 · Leg 1', 'Year 5', null, null, 'Winner Playoff', 2], ['male-football', 'Semi-final 1 · Leg 2', 'Year 4', 'Year 3', null, null, 2],
    ['male-football', 'Semi-final 2 · Leg 2', null, 'Year 5', 'Winner Playoff', null, 3], ['female-football', 'Final', 'Angels', 'Ravens', null, null, null],
    ['male-football', '3rd place', null, null, 'Loser SF1', 'Loser SF2', 4], ['male-football', 'Final', null, null, 'Winner SF1', 'Winner SF2', 4]];
  await q("UPDATE teams SET name = 'Angels', short = 'ANG' WHERE name = 'Atlas'");
  const ids = (await q("SELECT f.id FROM fixtures f JOIN events e ON e.id = f.event_id WHERE e.category = 'Football' ORDER BY f.starts_at")).rows;
  for (const [i, o] of old.entries()) {
    await q(`UPDATE fixtures SET event_id = (SELECT id FROM events WHERE slug = $2), round = $3, home_team_id = (SELECT id FROM teams WHERE name = $4),
      away_team_id = (SELECT id FROM teams WHERE name = $5), home_label = $6, away_label = $7, gameweek_id = (SELECT id FROM gameweeks WHERE sort = $8) WHERE id = $1`, [ids[i].id, ...o]);
  }
  assert.notDeepStrictEqual(await show(), fresh);
  await migrate(q);
  assert.deepStrictEqual(await show(), fresh); // migrated database == brand-new database
  assert.strictEqual((await q('SELECT count(*)::int AS n FROM fixtures')).rows[0].n, 29); // table tennis came and went
  assert.deepStrictEqual(fresh.filter((f) => f.round.startsWith('League')).map((f) => f.h + ' v ' + f.a),
    ['Year 2 v Year 3', 'Year 4 v Year 5', 'Year 2 v Year 4', 'Year 3 v Year 5', 'Year 2 v Year 5', 'Year 3 v Year 4']);
  await migrate(q);
  assert.deepStrictEqual(await show(), fresh);
  await db.close();
});

test('transfers cost points after 2 free ones, except in the final gameweek', () => {
  const { transferHit } = require('../src/rules');
  assert.deepStrictEqual([0, 2, 3, 6].map((n) => transferHit(n, 2)), [0, 0, 4, 16]);
  assert.deepStrictEqual([0, 2, 3, 9].map((n) => transferHit(n, 4)), [0, 0, 0, 0]);
});

test('final: penalties decide a draw; bronze goes to 3rd in the table', () => {
  const { medalists } = require('../src/league');
  const league = [match(2, 3, 2, 1), match(4, 5, 0, 0), match(2, 4, 1, 1), match(3, 5, 0, 3), match(2, 5, 2, 0), match(3, 4, 1, 2)]; // 2, 4, 5, 3
  const final = (o) => [...league, { round: 'Final', home_team_id: 2, away_team_id: 4, status: 'finished', ...o }];
  assert.deepStrictEqual(medalists(final({ home_score: 1, away_score: 0 })), { 1: 2, 2: 4, 3: 5 });
  assert.deepStrictEqual(medalists(final({ home_score: 1, away_score: 1, home_pens: 3, away_pens: 4 })), { 1: 4, 2: 2, 3: 5 });
  assert.strictEqual(medalists(final({ home_score: 1, away_score: 1 })), null); // level, penalties not entered yet
  assert.strictEqual(medalists(final({ home_score: 1, away_score: 0, status: 'live' })), null);
});

test('a disqualified team leaves the table; its matches stop counting', () => {
  const { leagueTable, finalists, medalists } = require('../src/league');
  // The live results, with Year 3 (id 3) disqualified
  const fx = [match(2, 3, 0, 6), match(4, 5, 2, 2), match(2, 4, 1, 1), match(3, 5, 0, 3), match(2, 5, 0, 2), match(3, 4, 1, 0)];
  assert.deepStrictEqual(finalists(fx), [5, 3]);
  const { table, complete } = leagueTable(fx, [3]);
  assert.deepStrictEqual(table.map((r) => [r.team_id, r.pts, r.p]), [[5, 4, 2], [4, 2, 2], [2, 1, 2]]);
  assert.ok(complete);
  assert.deepStrictEqual(finalists(fx, [3]), [5, 4]);
  const final = [...fx, { round: 'Final', home_team_id: 5, away_team_id: 4, status: 'finished', home_score: 0, away_score: 1 }];
  assert.deepStrictEqual(medalists(final, [3]), { 1: 4, 2: 5, 3: 2 });
});

test('year 3 migration: disqualified, final fixed, players unavailable, table tennis gone', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { migrate, MIGRATIONS } = require('../src/migrations');
  const { seedBase } = require('../src/seed');
  const db = new PGlite();
  await db.exec(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'schema.sql'), 'utf8'));
  const q = (t, p) => db.query(t, p);
  await seedBase(q);
  // The live site: earlier migrations done, table tennis added, final auto-filled Year 5 v Year 3
  await q('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  for (const m of MIGRATIONS.slice(0, MIGRATIONS.findIndex((x) => x.name === '2026-12-09-year-3-disqualified-table-tennis-cancelled'))) await q('INSERT INTO migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [m.name]);
  await MIGRATIONS.find((m) => m.name === '2026-11-28-table-tennis').up(q);
  await q("UPDATE fixtures SET home_team_id = (SELECT id FROM teams WHERE name = 'Year 5'), away_team_id = (SELECT id FROM teams WHERE name = 'Year 3') WHERE round = 'Final' AND event_id = (SELECT id FROM events WHERE slug = 'male-football')");
  await q("INSERT INTO players (name, team_id, position, price) VALUES ('Y3 Player', (SELECT id FROM teams WHERE name = 'Year 3'), 'MID', 50), ('Y4 Player', (SELECT id FROM teams WHERE name = 'Year 4'), 'MID', 50)");
  await migrate(q);
  await migrate(q);
  const row = async (sql) => (await q(sql)).rows[0];
  assert.deepStrictEqual(await row("SELECT h.name AS h, a.name AS a FROM fixtures f JOIN teams h ON h.id = f.home_team_id JOIN teams a ON a.id = f.away_team_id WHERE f.round = 'Final' AND f.event_id = (SELECT id FROM events WHERE slug = 'male-football')"), { h: 'Year 5', a: 'Year 4' });
  assert.deepStrictEqual(await row("SELECT bool_or(p.active) FILTER (WHERE t.name = 'Year 3') AS y3, bool_and(p.active) FILTER (WHERE t.name = 'Year 4') AS y4 FROM players p JOIN teams t ON t.id = p.team_id"), { y3: false, y4: true });
  assert.strictEqual((await row("SELECT count(*)::int AS n FROM events WHERE slug = 'table-tennis'")).n, 0);
  assert.strictEqual((await row('SELECT count(*)::int AS n FROM disqualifications')).n, 1);
  await db.close();
});
