// Men's football league table. Pure functions only, so they are easy to test.
// 3 points for a win, 1 for a draw. Tiebreakers, in order: goal difference, goals scored, head to head.

const isLeagueRound = (f) => (f.round || '').startsWith('League');
const isPlayed = (f) => f.status === 'finished' && f.home_score != null && f.away_score != null;

/** Points / goals for `ids`, counting only finished matches between teams in `ids`. */
function tally(ids, fixtures) {
  const rows = new Map(ids.map((id) => [id, { team_id: id, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, pts: 0 }]));
  for (const f of fixtures.filter(isPlayed)) {
    const h = rows.get(f.home_team_id), a = rows.get(f.away_team_id);
    if (!h || !a) continue;
    for (const [r, mine, theirs] of [[h, f.home_score, f.away_score], [a, f.away_score, f.home_score]]) {
      r.p++; r.gf += mine; r.ga += theirs; r.gd = r.gf - r.ga;
      if (mine > theirs) { r.w++; r.pts += 3; } else if (mine === theirs) { r.d++; r.pts += 1; } else r.l++;
    }
  }
  return rows;
}

/**
 * fixtures: the event's fixtures (non-league rounds are ignored).
 * Returns { table, complete }. Each row has `rank`; `tied` means every tiebreaker is level with
 * another team (they share a rank), so the organisers have to separate them.
 */
function leagueTable(fixtures) {
  const league = fixtures.filter(isLeagueRound);
  const ids = [...new Set(league.flatMap((f) => [f.home_team_id, f.away_team_id]).filter(Boolean))].sort((a, b) => a - b);
  const table = [...tally(ids, league).values()];
  const main = (a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf;

  // Head to head: a mini-table of just the teams level on points, goal difference and goals scored
  const h2h = new Map();
  for (const r of table) {
    const level = table.filter((x) => main(r, x) === 0).map((x) => x.team_id);
    const mini = tally(level, league).get(r.team_id);
    h2h.set(r.team_id, level.length > 1 ? mini : { pts: 0, gd: 0 });
  }
  const cmp = (a, b) => main(a, b) || h2h.get(b.team_id).pts - h2h.get(a.team_id).pts || h2h.get(b.team_id).gd - h2h.get(a.team_id).gd;
  table.sort((a, b) => cmp(a, b) || a.team_id - b.team_id);
  table.forEach((r, i) => { r.rank = i > 0 && cmp(table[i - 1], r) === 0 ? table[i - 1].rank : i + 1; });
  table.forEach((r) => { r.tied = r.p > 0 && table.some((x) => x !== r && x.rank === r.rank); });
  return { table, complete: league.length > 0 && league.every(isPlayed) };
}

/** The two finalists [1st, 2nd], or null while matches remain or 2nd and 3rd can't be separated. */
function finalists(fixtures) {
  const { table, complete } = leagueTable(fixtures);
  if (!complete || table.length < 2) return null;
  if (table[2] && table[2].rank <= 2) return null;
  return [table[0].team_id, table[1].team_id];
}

module.exports = { leagueTable, finalists, isLeagueRound };
