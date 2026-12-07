// =============================================================================
// eoy.js — End of Year Summary (home page)
// Reads the existing season_player_<year> / season_team_<year> tables, so no new
// data is needed. computeSummary() is pure (easy to test); render*() draws it.
// =============================================================================

import { getTable, normalizeAvatarSettings, createSmallAvatarHTML } from '/script.js';

const MAX_RACES = 32;

// "12", "12(LS)", "30(aero)" -> number; blank / junk -> null
const num = raw => {
    const n = parseFloat(String(raw ?? '').replace(/\(.*?\)/g, '').trim());
    return isNaN(n) ? null : n;
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Race names live on the row where player_id / team_id === 0
function readSeason(rows, idKey, nameKey) {
    const namesRow = rows.find(r => r[idKey] === 0);
    let lastRace = 0;
    for (let i = 1; i <= MAX_RACES; i++) { if (namesRow?.[`race_${i}`]) lastRace = i; else break; }
    const raceNames = Array.from({ length: lastRace }, (_, i) => namesRow[`race_${i + 1}`]);
    const entries = rows.filter(r => r[idKey] !== 0).map(r => {
        const scores = raceNames.map((_, i) => num(r[`race_${i + 1}`]));
        return { id: r[idKey], name: r[nameKey], scores, total: scores.reduce((a, b) => a + (b ?? 0), 0) };
    });
    return { lastRace, raceNames, entries };
}

// Group entries by finishing position. Ties share a position and the next one is skipped
// (two joint winners -> next group is 3rd). Only positions 1-3 are kept.
function places(entries) {
    const groups = [];
    [...entries].sort((a, b) => b.total - a.total).forEach(e => {
        e.rank = entries.filter(x => x.total > e.total).length + 1;
        const last = groups[groups.length - 1];
        if (last && last[0].total === e.total) last.push(e); else groups.push([e]);
    });
    return groups.filter(g => g[0].rank <= 3);
}

export function computeSummary(playerRows, teamRows, players) {
    const P = readSeason(playerRows, 'player_id', 'player_name');
    const T = readSeason(teamRows, 'team_id', 'team_name');
    if (!P.lastRace || !P.entries.length) return null;

    // Players / teams
    const playerPlaces = places(P.entries);
    const teamPlaces = places(T.entries).map(group => group.map(t => ({
        ...t, members: players.filter(p => p.participant_team_id === t.id).map(p => p.name),
    })));

    // Podiums per player: finish top 3 of a round (ties share the position, same as the season table colouring)
    const podiums = P.entries.map(p => ({ name: p.name, gold: 0, silver: 0, bronze: 0 }));
    for (let r = 0; r < P.lastRace; r++) {
        const scores = P.entries.map(p => p.scores[r]).filter(s => s !== null);
        P.entries.forEach((p, i) => {
            const s = p.scores[r];
            if (s === null) return;
            const rank = scores.filter(x => x > s).length;
            if (rank === 0) podiums[i].gold++; else if (rank === 1) podiums[i].silver++; else if (rank === 2) podiums[i].bronze++;
        });
    }
    // Most golds first, then silvers, then bronzes
    podiums.sort((a, b) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze);

    // Highest scoring individual rounds
    const rounds = [];
    P.entries.forEach(p => p.scores.forEach((s, r) => { if (s !== null) rounds.push({ name: p.name, race: P.raceNames[r], score: s }); }));
    rounds.sort((a, b) => b.score - a.score);

    // Championship leader after each round (a leader keeps the lead through a tie)
    // Championship leader(s) after each round (a draw shows everyone on top)
    const running = Object.fromEntries(P.entries.map(p => [p.id, 0]));
    const leaders = []; let leadChanges = 0, previous = null;
    for (let r = 0; r < P.lastRace; r++) {
        P.entries.forEach(p => { running[p.id] += p.scores[r] ?? 0; });
        const max = Math.max(...Object.values(running));
        const tied = P.entries.filter(p => running[p.id] === max).map(p => p.name);
        // Only a lead change if none of the previous leader(s) are still on top
        if (previous && !tied.some(n => previous.includes(n))) leadChanges++;
        previous = tied;
        leaders.push({ race: P.raceNames[r], names: tied });
    }

    const allScores = rounds.map(r => r.score);
    const stats = {
        races: P.lastRace,
        titleMargin: playerPlaces[0].length > 1 ? 0 : playerPlaces[1] ? playerPlaces[0][0].total - playerPlaces[1][0].total : null,
        leadChanges,
        avgRound: allScores.length ? Math.round((allScores.reduce((a, b) => a + b, 0) / allScores.length) * 10) / 10 : 0,
    };

    return { playerPlaces, teamPlaces, podiums: podiums.filter(p => p.gold + p.silver + p.bronze > 0), topRounds: rounds.slice(0, 5), leaders, stats };
}

// ── Rendering ────────────────────────────────────────────────────────────────

let podiumChart = null, chartData = null;

function drawPodiumChart() {
    const canvas = document.getElementById('eoy-podium-chart');
    if (!canvas || !chartData) return;
    podiumChart?.destroy();
    const t = window.chartTheme || { chartTextColor: '#000', chartGridColor: '#ccc' };
    const d = chartData;
    podiumChart = new Chart(canvas, {
        type: 'bar',
        data: {
            labels: d.map(p => p.name),
            datasets: [
                { label: '1st', data: d.map(p => p.gold),   backgroundColor: '#FFD700' },
                { label: '2nd', data: d.map(p => p.silver), backgroundColor: '#C0C0C0' },
                { label: '3rd', data: d.map(p => p.bronze), backgroundColor: '#CD7F32' },
            ],
        },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            scales: {
                x: { stacked: true, ticks: { precision: 0, stepSize: 1, color: t.chartTextColor }, grid: { color: t.chartGridColor }, title: { display: true, text: 'Podium finishes', color: t.chartTextColor } },
                y: { stacked: true, ticks: { color: t.chartTextColor }, grid: { display: false } },
            },
            plugins: { legend: { labels: { color: t.chartTextColor } } },
        },
    });
}

// Call from the home page's themeChanged handler
export function redrawEndOfYearChart() { drawPodiumChart(); }

const names = group => group.map(e => esc(e.name)).join(' & ');
const teamLine = group => group.map(t => `${esc(t.name)}${t.members.length ? `<div class="eoy-members">${t.members.map(esc).join(', ')}</div>` : ''}`).join('');

const TROPHY_SVG = `<svg class="eoy-trophy" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" fill="currentColor">
    <path d="M18 8h28v14c0 9-6 15-14 15S18 31 18 22V8z"/>
    <path d="M18 12H9c0 9 4 15 11 16M46 12h9c0 9-4 15-11 16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    <path d="M29 37h6v8h-6z"/>
    <path d="M22 45h20l2 6H20z"/>
    <rect x="17" y="51" width="30" height="5" rx="1.5"/>
</svg>`;

const ORDINAL = { 2: '2nd Place', 3: '3rd Place' };

function championshipHTML(title, trophyLabel, pl, fmt, year) {
    const [first, ...rest] = pl;
    const small = group => `
        <div class="eoy-small ${group[0].rank === 2 ? 'eoy-silver' : 'eoy-bronze'}">
            <div class="eoy-kicker">${ORDINAL[group[0].rank]}</div>
            <div class="eoy-name">${fmt(group)}</div>
            <div class="eoy-pts">${group[0].total} pts</div>
        </div>`;
    return `
        <h3 class="heading-text-3 mt-4 mb-3">${title}</h3>
        <div class="eoy-banner">
            ${TROPHY_SVG}
            <div class="eoy-kicker">${year} ${first.length > 1 ? trophyLabel.replace(/Champion$/, 'Champions') : trophyLabel}</div>
            <div class="eoy-name">${fmt(first)}</div>
            <div class="eoy-pts">${first[0].total} pts</div>
        </div>
        ${rest.length ? `<div class="eoy-small-row">${rest.map(small).join('')}</div>` : ''}`;
}

export async function renderEndOfYearSummary(year, el) {
    try {
        const [playerRows, teamRows, { data: players }] = await Promise.all([
            getTable(`season_player_${year}`),
            getTable(`season_team_${year}`),
            supabase.from('players').select('id, name, avatar_settings, participant_team_id'),
        ]);
        const s = computeSummary(playerRows, teamRows, players || []);
        if (!s) { el.innerHTML = '<p class="text-center">No season results to summarise yet.</p>'; return; }

        const avatarOf = Object.fromEntries((players || []).map(p => [p.name, p.avatar_settings]));
        const chip = l => `
            <div class="eoy-chip">
                <div class="eoy-chip-race">${esc(l.race)}</div>
                ${l.names.map(n => `<div class="eoy-leader">${createSmallAvatarHTML({ name: n, avatar_settings: normalizeAvatarSettings(avatarOf[n]) })}<span>${esc(n)}</span></div>`).join('')}
            </div>`;
        const medals = ['🥇', '🥈', '🥉', '4th', '5th'];

        el.innerHTML = `
            <h2 class="heading-text-2 text-center mb-1">${year} Season Results</h2>
            <div class="row">
                <div class="col-12 col-lg-6">
                    ${championshipHTML('Player Championship', 'Player Champion', s.playerPlaces, names, year)}
                </div>

                <div class="col-12 col-lg-6">
                    ${s.teamPlaces.length ? championshipHTML('Team Championship', 'Team Champions', s.teamPlaces, teamLine, year) : ''}
                </div>

            </div>
            
            

            <h3 class="heading-text-3 mt-4 mb-3">Season Stats</h3>
            <div class="eoy-stats">
                <div class="eoy-stat"><div class="eoy-stat-value">${s.stats.races}</div><div class="eoy-stat-label">Rounds</div></div>
                ${s.stats.titleMargin !== null ? `<div class="eoy-stat"><div class="eoy-stat-value">${s.stats.titleMargin}</div><div class="eoy-stat-label">Title winning margin</div></div>` : ''}
                <div class="eoy-stat"><div class="eoy-stat-value">${s.stats.leadChanges}</div><div class="eoy-stat-label">Championship lead changes</div></div>
                <div class="eoy-stat"><div class="eoy-stat-value">${s.stats.avgRound}</div><div class="eoy-stat-label">Average round score</div></div>
            </div>

            <h3 class="heading-text-3 mt-4 mb-3">Podium Finishes</h3>
            <div style="position:relative; width:100%; max-width:900px; margin:0 auto; height:${Math.max(130, s.podiums.length * 20 + 70)}px;"><canvas id="eoy-podium-chart"></canvas></div>

            <h3 class="heading-text-3 mt-4 mb-3">Highest Scoring Rounds</h3>
            ${s.topRounds.map((r, i) => `
                <div class="eoy-top-round">
                    <span class="eoy-medal">${medals[i]}</span>
                    <span class="flex-grow-1"><b>${esc(r.name)}</b><br><small>${esc(r.race)} GP</small></span>
                    <span class="eoy-top-score">${r.score}</span>
                </div>`).join('')}

            <h3 class="heading-text-3 mt-4 mb-3">Championship Leaders</h3>
            <p class="body-text mb-2">The leader of the player championship after each round</p>
            <div class="eoy-leaders">${s.leaders.map(chip).join('')}</div>`;

        chartData = s.podiums;
        drawPodiumChart();
    } catch (err) {
        console.error('End of year summary failed:', err);
        el.innerHTML = '<p class="text-center">Sorry, the end of year summary could not be loaded.</p>';
    }
}
