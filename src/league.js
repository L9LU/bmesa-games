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
 * disqualified: team ids thrown out; their matches stop counting and they leave the table.
 * Returns { table, complete, disqualified }. Each row has `rank`; `tied` means every tiebreaker is level with
 * another team (they share a rank), so the organisers have to separate them.
 */
function leagueTable(fixtures, disqualified = []) {
  const out = new Set(disqualified);
  const league = fixtures.filter((f) => isLeagueRound(f) && !out.has(f.home_team_id) && !out.has(f.away_team_id));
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
  return { table, complete: league.length > 0 && league.every(isPlayed), disqualified: [...out] };
}

/** The two finalists [1st, 2nd], or null while matches remain or 2nd and 3rd can't be separated. */
function finalists(fixtures, disqualified = []) {
  const { table, complete } = leagueTable(fixtures, disqualified);
  if (!complete || table.length < 2) return null;
  if (table[2] && table[2].rank <= 2) return null;
  return [table[0].team_id, table[1].team_id];
}

/** [winner, loser] team ids of a finished match, using penalties when the score is level; null if undecided. */
function decided(f) {
  if (!f || !isPlayed(f) || !f.home_team_id || !f.away_team_id) return null;
  const diff = f.home_score - f.away_score || (f.home_pens ?? 0) - (f.away_pens ?? 0);
  if (!diff) return null;
  return diff > 0 ? [f.home_team_id, f.away_team_id] : [f.away_team_id, f.home_team_id];
}

/** Medals: { 1: final winner, 2: runner-up, 3: best league team not in the final }, or null until the final is decided. */
function medalists(fixtures, disqualified = []) {
  const result = decided(fixtures.find((f) => f.round === 'Final'));
  if (!result) return null;
  const rest = leagueTable(fixtures, disqualified).table.filter((r) => !result.includes(r.team_id));
  const bronze = rest.length && !(rest[1] && rest[1].rank === rest[0].rank) ? rest[0].team_id : null; // level on everything: organisers decide
  return { 1: result[0], 2: result[1], 3: bronze };
}

module.exports = { leagueTable, finalists, isLeagueRound, decided, medalists };
