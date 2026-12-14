// One-time data migrations for databases that already exist (e.g. the live Neon one).
// Each runs once, in order, and is recorded in the `migrations` table. Runs inside the
// startup database lock (see ready() in app.js), so parallel cold starts can't run one twice.
// Add new ones to the END of the list; never edit or reorder ones that have shipped.

const MIGRATIONS = [
  {
    name: '2026-11-25-squad-of-9',
    // Fantasy moved from 6-a-side (6 start, 2 bench; slots 1-8) to 7-a-side (7 start, 2 bench; slots 1-9).
    // Keep everyone's saved players: bench GK 7 -> 8, bench outfield 8 -> 9. Slot 7 (a new outfield
    // starter place) is left empty, so managers add one more player before the next deadline.
    async up(q) {
      await q('ALTER TABLE gw_picks DROP CONSTRAINT IF EXISTS gw_picks_slot_check');
      await q('ALTER TABLE gw_picks ADD CONSTRAINT gw_picks_slot_check CHECK (slot BETWEEN 1 AND 9)');
      await q('UPDATE gw_picks SET slot = 9 WHERE slot = 8'); // two steps: (user, gameweek, slot) is unique
      await q('UPDATE gw_picks SET slot = 8 WHERE slot = 7');
    },
  },
  {
    name: '2026-11-25-male-football-7-a-side',
    async up(q) {
      await q("UPDATE events SET players_info = $1 WHERE slug = 'male-football'", ['7-a-side (1 keeper + 6 outfield), plus substitutes and 1 coach']);
    },
  },
  {
    name: '2026-11-28-football-league',
    // Men's football: knockout -> round robin of Year 2-5 (Year 1 not taking part), top two to the final.
    // Women's football: moves to the final day as Ravens vs Atlas, 15 minutes each way.
    // Rewrites the 8 existing football fixtures in place (nothing is deleted); only untouched ones match.
    async up(q) {
      const move = (slug, round, day, to) => q(
        `UPDATE fixtures SET event_id = (SELECT id FROM events WHERE slug = $4), round = $5,
                home_team_id = (SELECT id FROM teams WHERE name = $6), away_team_id = (SELECT id FROM teams WHERE name = $7),
                home_label = $8, away_label = $9, gameweek_id = (SELECT id FROM gameweeks WHERE sort = $10)
          WHERE event_id = (SELECT id FROM events WHERE slug = $1) AND round = $2 AND day = $3
            AND status = 'scheduled' AND home_score IS NULL AND away_score IS NULL`,
        [slug, round, day, to.slug || 'male-football', to.round, to.home || null, to.away || null, to.homeLabel || null, to.awayLabel || null, to.gw || null]);
      await q("UPDATE teams SET name = 'Atlas', short = 'ATL' WHERE name = 'Angels' AND NOT EXISTS (SELECT 1 FROM teams WHERE name = 'Atlas')");
      await move('male-football', 'Playoff', 1, { round: 'League · Matchday 1', home: 'Year 2', away: 'Year 3', gw: 1 });
      await move('male-football', 'Semi-final 1 · Leg 1', 1, { round: 'League · Matchday 1', home: 'Year 4', away: 'Year 5', gw: 1 });
      await move('male-football', 'Semi-final 2 · Leg 1', 2, { round: 'League · Matchday 2', home: 'Year 2', away: 'Year 4', gw: 2 });
      await move('male-football', 'Semi-final 1 · Leg 2', 2, { round: 'League · Matchday 2', home: 'Year 3', away: 'Year 5', gw: 2 });
      await move('male-football', 'Semi-final 2 · Leg 2', 3, { round: 'League · Matchday 3', home: 'Year 2', away: 'Year 5', gw: 3 });
      // The women's old Day 3 slot becomes Year 3 v Year 4; the 3rd-place slot becomes the women's match
      await move('female-football', 'Final', 3, { round: 'League · Matchday 3', home: 'Year 3', away: 'Year 4', gw: 3 });
      await move('male-football', '3rd place', 6, { slug: 'female-football', round: 'Final', home: 'Ravens', away: 'Atlas' });
      await move('male-football', 'Final', 6, { round: 'Final', homeLabel: '1st in table', awayLabel: '2nd in table', gw: 4 });
      await q("UPDATE events SET format = $1 WHERE slug = 'male-football'", ['League (Year 2–5 play each other once), top two to the final. 2 × 25-minute halves.']);
      await q("UPDATE events SET format = $1 WHERE slug = 'female-football'", ['Final, 2 × 15-minute halves']);
    },
  },
  {
    name: '2026-11-28-womens-team-is-angels',
    // "Atlas" was a mistake: the women's final is Angels vs Ravens
    async up(q) {
      await q("UPDATE teams SET name = 'Angels', short = 'ANG' WHERE name = 'Atlas' AND NOT EXISTS (SELECT 1 FROM teams WHERE name = 'Angels')");
      await q(`UPDATE fixtures SET home_team_id = (SELECT id FROM teams WHERE name = 'Angels'), away_team_id = (SELECT id FROM teams WHERE name = 'Ravens')
                WHERE event_id = (SELECT id FROM events WHERE slug = 'female-football') AND round = 'Final' AND status = 'scheduled' AND home_score IS NULL`);
    },
  },
  {
    name: '2026-11-28-table-tennis',
    // New event: 2 reps per level (any gender), same day, time and room as Ludo
    async up(q) {
      await q(`INSERT INTO events (slug, name, category, format, awards, players_info, venue, sort)
               SELECT 'table-tennis', 'Table Tennis', 'Indoor', 'TBC', '2 Gold, 2 Silver, 2 Bronze', '2 reps per level, any gender', 'BME Year 5 Class',
                      COALESCE((SELECT sort FROM events WHERE slug = 'connect-4'), 0)
                WHERE NOT EXISTS (SELECT 1 FROM events WHERE slug = 'table-tennis')`);
      await q(`INSERT INTO fixtures (event_id, round, day, starts_at, venue, home_label)
               SELECT e.id, 'Competition', COALESCE(l.day, 3), COALESCE(l.starts_at, '2026-12-08T12:00:00+01:00'), COALESCE(l.venue, 'BME Year 5 Class'), 'All levels'
                 FROM events e LEFT JOIN LATERAL (SELECT f.day, f.starts_at, f.venue FROM fixtures f JOIN events x ON x.id = f.event_id WHERE x.slug = 'ludo' ORDER BY f.id LIMIT 1) l ON true
                WHERE e.slug = 'table-tennis' AND NOT EXISTS (SELECT 1 FROM fixtures WHERE event_id = e.id)`);
    },
  },
  {
    name: '2026-12-09-year-3-disqualified-table-tennis-cancelled',
    // Planning Committee statement, 8 Dec 2026: Year 3 disqualified from men's football; Year 4 goes to the
    // final and Year 2 takes bronze. Year 3's players can't be picked for the final gameweek.
    // Table tennis was cancelled: removed, but only if no medals were recorded for it.
    async up(q) {
      const Y3 = "(SELECT id FROM teams WHERE name = 'Year 3')", Y4 = "(SELECT id FROM teams WHERE name = 'Year 4')", MF = "(SELECT id FROM events WHERE slug = 'male-football')";
      await q(`INSERT INTO disqualifications (event_id, team_id, note)
               SELECT ${MF}, ${Y3}, 'Disqualified by the BMESA Games Planning Committee, 8 Dec 2026'
                WHERE ${MF} IS NOT NULL AND ${Y3} IS NOT NULL ON CONFLICT DO NOTHING`);
      for (const side of ['home', 'away']) {
        await q(`UPDATE fixtures SET ${side}_team_id = ${Y4}
                  WHERE event_id = ${MF} AND round = 'Final' AND status = 'scheduled' AND home_score IS NULL
                    AND ${side}_team_id = ${Y3} AND ${Y4} NOT IN (coalesce(home_team_id, 0), coalesce(away_team_id, 0))`);
      }
      await q(`UPDATE players SET active = false WHERE team_id = ${Y3}`);
      await q(`UPDATE events SET notes = 'Year 3 were disqualified by the Planning Committee on 8 Dec 2026. Their league matches no longer count.'
                WHERE slug = 'male-football' AND notes IS NULL`);
      await q(`DELETE FROM events WHERE slug = 'table-tennis'
                AND NOT EXISTS (SELECT 1 FROM placements p WHERE p.event_id = events.id)`);
    },
  },
  {
    name: '2026-12-09-committee-statement-update',
    // The Planning Committee's statement of 8 Dec 2026, posted on the Updates feed (organisers can delete it in Admin)
    async up(q) {
      const title = 'Official statement: Year 3 disqualified from Male Football';
      const body = `BMESA Games Planning Committee · 8th December, 2026
Re: Disqualification of Year 3 Male Football Team and Further Disciplinary Actions

The BMESA Games Planning Committee is disappointed to address yet another disciplinary incident at BMESA Games '27.

Today, AKANDE Samson, a Year 3 student, threatened FAWOLE Bolaji, a Year 5 student. This is the second serious incident involving Year 3 in consecutive days. It follows the violent conduct in the Year 5 vs Year 3 match on 7th December, 2026.

The Committee has made it clear, more than once, that violence, intimidation and disrespect will not be tolerated at these Games. Since this behaviour has continued, the Committee has unanimously decided on the following sanctions:

• Year 3 is disqualified from the Male Football Tournament with immediate effect.
• As a result, Year 4 progresses to the final, and Year 2 is awarded the bronze medal.
• AKANDE Samson is banned from all sporting activities for the rest of BMESA Games '27.
• ABDULWAHAB Satar, who was already serving a two-game ban, supported Samson's actions today and showed dissent towards the organisers. His ban has therefore been extended, and he is now banned from all sporting activities for the rest of BMESA Games '27. His suspension from the BME Male Football Team for the 2026/2027 session still stands.

We do not take the decision to disqualify a whole class lightly. We know it affects players who have done nothing wrong, and we regret that. However, the Committee has a duty to protect the safety of every participant. We cannot let a pattern of threats and violence carry on unchecked.

No student should feel unsafe or intimidated while taking part in the BMESA Games. These Games exist to unite our department, and we will act firmly against anything that threatens that.

We thank the teams, officials and supporters who have kept to the spirit of fair play throughout the tournament. We urge everyone to do the same for the rest of the Games.

No individual, and no class, is bigger than the tournament.

Signed,
Clement Micheal
Chairman, BMESA Games Planning Committee`;
      await q(`INSERT INTO announcements (title, body) SELECT $1::text, $2::text WHERE NOT EXISTS (SELECT 1 FROM announcements WHERE title = $1::text)`, [title, body]);
    },
  },
  {
    name: '2026-12-14-football-finals-moved-to-15-dec',
    // Both football finals moved from Fri 11 Dec to Tue 15 Dec: women 12:00, men 12:45 (WAT).
    // The fantasy deadline follows: 1 hour before the first kick-off, so squads reopen until 11:00.
    async up(q) {
      for (const [slug, start] of [['female-football', '2026-12-15T12:00:00+01:00'], ['male-football', '2026-12-15T12:45:00+01:00']]) {
        await q(`UPDATE fixtures SET starts_at = $2 WHERE event_id = (SELECT id FROM events WHERE slug = $1)
                   AND round = 'Final' AND status = 'scheduled' AND home_score IS NULL`, [slug, start]);
      }
      await q('UPDATE gameweeks SET deadline = $1 WHERE sort = 4', ['2026-12-15T11:00:00+01:00']);
    },
  },
  {
    name: '2026-12-14-finals-update-post',
    // Updates feed post about the new final times (organisers can delete it in Admin)
    async up(q) {
      const title = 'Football finals: Tuesday 15 December';
      const body = `Both football finals will now be played on Tuesday 15 December at the UNILAG Staff School pitch.

• Female final: Ravens vs Angels, 12:00 pm
• Male final: Year 5 vs Year 4, 12:45 pm

Fantasy managers: squads are open again until 11:00 am on Tuesday. Transfers are free and unlimited for the final, and you can pick up to 5 players from one class.`;
      await q(`INSERT INTO announcements (title, body) SELECT $1::text, $2::text WHERE NOT EXISTS (SELECT 1 FROM announcements WHERE title = $1::text)`, [title, body]);
    },
  },
];

/** q: query function (text, params) => result, already inside a transaction/lock. */
async function migrate(q) {
  await q('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const { rows } = await q('SELECT name FROM migrations');
  const done = new Set(rows.map((r) => r.name));
  for (const m of MIGRATIONS) {
    if (done.has(m.name)) continue;
    await m.up(q);
    await q('INSERT INTO migrations (name) VALUES ($1)', [m.name]);
    console.log(`Migration applied: ${m.name}`);
  }
}

module.exports = { migrate, MIGRATIONS };
