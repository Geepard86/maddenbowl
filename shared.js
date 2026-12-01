/* =========================================================================
   ALTIMA BOWL — SHARED CORE (shared.js)
   -------------------------------------------------------------------------
   Gemeinsam genutzt von: admin.html, wettbuero.html, index.html
   Enthält: Cloud-Sync, Zeit-Engine, Quoten-Engine, Flavour-Facts-Engine,
   Ranking-Engine, generische Helper.

   WICHTIG — Bugfixes gegenüber der alten admin.html:
   1) REFRESH-BUG: fetchCloudState() erzwingt jetzt "no-store" + einen
      Cache-Busting-Query-Parameter (?_=timestamp). Vorher wurde beim reinen
      Read-Sync (`syncData()` ohne isUpload) OHNE Cache-Control geladen,
      wodurch Browser/CDN/npoint gelegentlich eine alte Antwort ausgeliefert
      haben — localStorage.clear() konnte das nie beheben, weil das Problem
      im Netzwerk-Layer lag, nicht im LocalStorage.
   2) ZEIT-BUG (Playoffs): computePlayoffTimes() berechnet die Startzeiten
      jetzt sequenziell und überspringt Slots, in denen NUR Bye-Spiele
      liegen (kein echtes Spiel = keine Zeit wird addiert). Spiele der
      nächsten Runde können dadurch nie vor Abschluss der Vorrunde beginnen.
   3) CONTENDER-ROUND-REIHENFOLGE: Lower Bracket (lb1/lb2) läuft jetzt vor
      Upper Semi (us1/us2) — vorher war es umgekehrt (Datenfehler in der
      alten offset-Tabelle: us1/us2 hatte einen kleineren offset als lb1/lb2).
   ========================================================================= */

(function (global) {
  "use strict";

  // ======================================================================
  // CONFIG
  // ======================================================================
  const nflTeams = [
    { n: "Cardinals", id: "ARI" }, { n: "Falcons", id: "ATL" }, { n: "Ravens", id: "BAL" }, { n: "Bills", id: "BUF" },
    { n: "Panthers", id: "CAR" }, { n: "Bears", id: "CHI" }, { n: "Bengals", id: "CIN" }, { n: "Browns", id: "CLE" },
    { n: "Cowboys", id: "DAL" }, { n: "Broncos", id: "DEN" }, { n: "Lions", id: "DET" }, { n: "Packers", id: "GB" },
    { n: "Texans", id: "HOU" }, { n: "Colts", id: "IND" }, { n: "Jaguars", id: "JAX" }, { n: "Chiefs", id: "KC" },
    { n: "Raiders", id: "LV" }, { n: "Chargers", id: "LAC" }, { n: "Rams", id: "LAR" }, { n: "Dolphins", id: "MIA" },
    { n: "Vikings", id: "MIN" }, { n: "Patriots", id: "NE" }, { n: "Saints", id: "NO" }, { n: "Giants", id: "NYG" },
    { n: "Jets", id: "NYJ" }, { n: "Eagles", id: "PHI" }, { n: "Steelers", id: "PIT" }, { n: "49ers", id: "SF" },
    { n: "Seahawks", id: "SEA" }, { n: "Buccaneers", id: "TB" }, { n: "Titans", id: "TEN" }, { n: "Commanders", id: "WAS" },
  ];

  const maddenRatings = {
    "2026": {
      ARI: 80, ATL: 80, BAL: 87, BUF: 88, CAR: 80, CHI: 84, CIN: 81, CLE: 81,
      DAL: 81, DEN: 91, DET: 87, GB: 83, HOU: 86, IND: 82, JAX: 84, KC: 85,
      LV: 76, LAC: 82, LAR: 89, MIA: 79, MIN: 85, NE: 86, NO: 77, NYG: 78,
      NYJ: 74, PHI: 90, PIT: 84, SF: 84, SEA: 85, TB: 83, TEN: 75, WAS: 79,
    },
  };

  const schedules = {
    8: [ [[0,1],[4,5]], [[2,3],[6,7]], [[1,2],[5,6]], [[3,0],[7,4]], [[0,2],[4,6]], [[1,3],[5,7]], [[0,4],[1,5]], [[2,6],[3,7]], [[5,0],[6,1]], [[7,2],[4,3]] ],
    6: [ [[0,1],[2,3]], [[4,5],[0,2]], [[3,4],[5,0]], [[1,4],[2,5]], [[0,3],[5,1]], [[4,2],[3,5]], [[1,0],[2,4]], [[0,4]] ],
    7: [ [[0,1],[2,3]], [[4,5],[6,0]], [[2,1],[4,3]], [[6,5],[1,3]], [[0,4],[5,2]], [[6,1],[3,5]], [[0,2],[4,6]], [[5,1],[2,6]], [[3,0],[1,4]], [[5,0],[3,6]], [[2,4]] ],
    9: [ [[0,1],[3,4]], [[7,6],[2,0]], [[4,5],[6,8]], [[1,2],[5,3]], [[8,7],[0,3]], [[4,1],[5,2]], [[6,0],[1,7]], [[3,8],[2,6]], [[7,4],[8,5]] ],
    10:[ [[0,1],[5,6]], [[2,3],[7,8]], [[0,4],[5,9]], [[1,2],[6,7]], [[3,4],[8,9]], [[2,0],[7,5]], [[3,1],[8,6]], [[4,2],[9,7]], [[1,4],[6,9]], [[4,5],[9,0]], [[0,5],[1,6]], [[2,7],[3,8]], [[4,9]] ],
  };

  const playoffLabels = {
    ub1: { p1: "Highest Seed", p2: "Bottom Seed" },
    ub2: { p1: "2nd Best Seed", p2: "2nd Bottom Seed" },
    ub3: { p1: "3rd Best Seed", p2: "3rd Bottom Seed" },
    ub4: { p1: "4th Best Seed", p2: "4th Bottom Seed" },
    lb1: { p1: "Best Loser", p2: "Worst Loser" },
    lb2: { p1: "2nd Best Loser", p2: "2nd Worst Loser" },
    us1: { p1: "Highest Seed", p2: "Bottom Seed" },
    us2: { p1: "2nd Best Seed", p2: "2nd Bottom Seed" },
    lb3: { p1: "Upper Semi Loser #2", p2: "Elim. Winner #1" },
    lb4: { p1: "Upper Semi Loser #1", p2: "Elim. Winner #2" },
    uf: { p1: "Upper Semi #1", p2: "Upper Semi #2" },
    ls: { p1: "Lower Semi #1", p2: "Lower Semi #2" },
    lf: { p1: "Upper Final Loser", p2: "Elim. Semi Winner" },
    tb: { p1: "1st Eliminated", p2: "2nd Eliminated" },
    gf: { p1: "Upper Finalist", p2: "Lower Finalist" },
  };

  // Reihenfolge & Gruppierung der Playoff-Slots.
  // FIX (Contender Round): lb1/lb2 (Lower) läuft jetzt VOR us1/us2 (Upper).
  const PLAYOFF_STRUCTURE = [
    { session: "Wildcard", ids: ["ub1", "ub2"] },
    { session: "Wildcard", ids: ["ub3", "ub4"] },
    { session: "Contender Round", ids: ["lb1", "lb2"] }, // Lower zuerst
    { session: "Contender Round", ids: ["us1", "us2"] }, // dann Upper
    { session: "Survival Round", ids: ["lb3", "lb4"] },
    { session: "Finals", ids: ["uf", "ls"] },
    { session: "Judgement Day", ids: ["lf", "tb"] },
    { session: "Altima Bowl", ids: ["gf"] },
  ];

  // ======================================================================
  // SUPABASE — Backend (ersetzt npoint.io komplett)
  // -------------------------------------------------------------------------
  // WICHTIG: fetchCloudState()/pushCloudState() liefern/erwarten weiterhin
  // exakt dieselbe `state`-Objektform wie vorher (players/matches/slots/
  // playoffMatches/config/wettbuero) — dadurch mussten admin.html,
  // wettbuero.html und index.html für die Migration NICHT angefasst werden,
  // nur diese eine Übersetzungsschicht hier.
  // ======================================================================
  const SUPABASE_URL = "https://ylleuggomnktcjyiowtv.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_MjfieGARdLsBOQha9EgBwQ_LEwFqNRM";

  let _sb = null;
  function getSupabaseClient() {
    if (_sb) return _sb;
    if (!global.supabase || !global.supabase.createClient) {
      console.error("Supabase-JS-Bibliothek nicht geladen — <script> vor shared.js einbinden.");
      return null;
    }
    _sb = global.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    return _sb;
  }

  // Merkt sich die ID des aktuell laufenden Turniers, damit Pushes das
  // richtige Tournament-Row updaten statt jedes Mal ein neues anzulegen.
  let _currentTournamentId = null;
  function getCurrentTournamentId() { return _currentTournamentId; }

  function emptyState() {
    return { players: [], matches: [], slots: [], playoffMatches: [], config: {}, currentView: "setup" };
  }

  // Speichert Spiel-Zeilen inkl. finished_at. Fehlt die Spalte in der Datenbank noch (Migration
  // supabase-migration-finished-at.sql nicht eingespielt), wird OHNE den Zeitstempel erneut
  // gespeichert, damit das Eintragen von Ergebnissen nie daran scheitert.
  let _finishedAtColumnMissing = false;
  async function upsertWithFinishedAtFallback(sb, table, rows, onConflict) {
    const strip = (rs) => rs.map(({ finished_at, ...rest }) => rest);
    if (_finishedAtColumnMissing) { const { error } = await sb.from(table).upsert(strip(rows), { onConflict }); if (error) throw error; return; }
    const { error } = await sb.from(table).upsert(rows, { onConflict });
    if (!error) return;
    if (/finished_at/i.test(error.message || "") || error.code === "PGRST204" || error.code === "42703") {
      console.warn("Spalte finished_at fehlt in " + table + " — bitte supabase-migration-finished-at.sql ausführen. Speichere vorerst ohne Zeitstempel.");
      _finishedAtColumnMissing = true;
      const retry = await sb.from(table).upsert(strip(rows), { onConflict });
      if (retry.error) throw retry.error;
      return;
    }
    throw error;
  }
  function isFinishedAtPersistenceMissing() { return _finishedAtColumnMissing; }

  // ---------------------------------------------------------------------------
  // Zustand kopieren / Tabelle neu rechnen / Titelchancen-TREND
  // (früher: Kopien in replay.js und ein Vorher-Stand nur im Admin-Browser)
  // ---------------------------------------------------------------------------
  // Tiefe Kopie mit erhaltenen Referenzen (slots <-> matches, Playoff-Spieler <-> players).
  function cloneStateDeep(src) {
    const players = (src.players || []).map((p) => ({ ...p }));
    const byId = new Map(players.map((p) => [p.id, p]));
    const matches = (src.matches || []).map((m) => ({ ...m }));
    const idxOf = new Map((src.matches || []).map((m, i) => [m, i]));
    const slots = (src.slots || []).map((s) => s.map((m) => matches[idxOf.get(m)]).filter(Boolean));
    const mapP = (p) => (!p ? null : (p.id === -1 ? { ...p } : (byId.get(p.id) || { ...p })));
    const playoffMatches = (src.playoffMatches || []).map((m) => ({ ...m, p1: mapP(m.p1), p2: mapP(m.p2) }));
    return { ...src, players, matches, slots, playoffMatches, config: { ...(src.config || {}) } };
  }
  // Gleiche Logik wie renderTable() im Admin: Siege/Differenz/Punkte aus den Gruppenspielen.
  function recomputeStandings(st) {
    st.players.forEach((p) => { p.wins = 0; p.diff = 0; p.pointsFor = 0; p.played = 0; });
    st.matches.forEach((m) => {
      if (m.s1 !== null && m.s2 !== null && m.s1 !== undefined && m.s2 !== undefined) {
        const a = st.players[m.p1], b = st.players[m.p2];
        a.played++; b.played++; a.pointsFor += m.s1; b.pointsFor += m.s2;
        a.diff += (m.s1 - m.s2); b.diff += (m.s2 - m.s1);
        if (m.s1 > m.s2) a.wins++; else if (m.s2 > m.s1) b.wins++;
      }
    });
  }
  // Jüngstes eingetragenes Ergebnis: nach finishedAt, sonst letztes Playoff-Spiel, sonst letztes Gruppenspiel in Spielreihenfolge.
  function findLastFinishedResult(state) {
    const done = (m) => m && m.s1 !== null && m.s2 !== null && m.s1 !== undefined && m.s2 !== undefined;
    const cands = [];
    (state.matches || []).forEach((m, i) => { if (done(m)) cands.push({ kind: "g", i, m, order: i }); });
    (state.playoffMatches || []).forEach((m, i) => { if (done(m) && m.p1 && m.p2 && m.p1.id !== -1 && m.p2.id !== -1) cands.push({ kind: "p", i, m, order: 10000 + i }); });
    if (!cands.length) return null;
    const ts = (c) => (c.m.finishedAt ? Date.parse(c.m.finishedAt) : NaN);
    const timed = cands.filter((c) => !isNaN(ts(c)));
    if (timed.length) return timed.sort((a, b) => ts(b) - ts(a) || b.order - a.order)[0];
    const po = cands.filter((c) => c.kind === "p"); if (po.length) return po[po.length - 1];
    const slotOrder = new Map(); (state.slots || []).forEach((s, si) => s.forEach((m, pi) => slotOrder.set(m, si * 10 + pi)));
    return cands.sort((a, b) => (slotOrder.has(b.m) ? slotOrder.get(b.m) : b.order) - (slotOrder.has(a.m) ? slotOrder.get(a.m) : a.order))[0];
  }
  // Titelchance JETZT und VOR dem letzten Ergebnis (rein aus dem Stand berechnet — kein Zwischenspeicher nötig,
  // gilt auf jeder Seite und nach dem Neuladen). In den Playoffs wird nur dieses eine Ergebnis zurückgenommen,
  // spätere Paarungen bleiben besetzt: dort ist der Trend leicht ungenau.
  const _trendCache = { key: "", val: null };
  function computeTitleOddsTrend(history, state) {
    const last = findLastFinishedResult(state);
    const key = [state.players.length, last ? last.kind + last.i + (last.m.finishedAt || "") + last.m.s1 + ":" + last.m.s2 : "-",
      state.matches.filter((m) => m.s1 != null && m.s2 != null).length].join("|");
    if (_trendCache.key === key && _trendCache.hist === history && _trendCache.val) return _trendCache.val;
    const nowOdds = computeTitleOdds(history, state) || {};
    let prevOdds = nowOdds;
    if (last) {
      const prev = cloneStateDeep(state);
      const pm = last.kind === "g" ? prev.matches[last.i] : prev.playoffMatches[last.i];
      pm.s1 = null; pm.s2 = null;
      if (last.kind === "g") recomputeStandings(prev);
      try { prevOdds = computeTitleOdds(history, prev) || nowOdds; } catch (e) { prevOdds = nowOdds; }
    }
    const out = {};
    state.players.forEach((p) => {
      const now = nowOdds[p.name] || 0, before = prevOdds[p.name] != null ? prevOdds[p.name] : now, diff = now - before;
      out[p.name] = { now, prev: before, diff, arrow: diff > 0.8 ? "↗" : diff < -0.8 ? "↘" : "→" };
    });
    _trendCache.key = key; _trendCache.hist = history; _trendCache.val = out;
    return out;
  }
  function makeTitleTrendFn(history, state) {
    let trend = null; try { trend = computeTitleOddsTrend(history, state); } catch (e) { trend = null; }
    return (name) => (trend && trend[name]) || { diff: 0, arrow: "→" };
  }

  // ---------------------------------------------------------------------------
  // Gemeinsame Hilfsfunktionen (früher doppelt in ui.js, admin.html bzw. hall_of_fame.html)
  // ---------------------------------------------------------------------------
  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  async function sha256Hex(str) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ---------------------------------------------------------------------------
  // QUOTEN-/INSIGHT-ANZEIGE EINES SPIELS (früher dreimal: index, spielplan, admin)
  // Liefert das HTML für Quote, O/U, Titelchance (nur offene Spiele) und Insights.
  // opts:
  //   titleTrend       Funktion(name) -> { now?, diff, arrow } | false (kein Pfeil) | weglassen = echter Trend
  //                    (Titelchance jetzt vs. vor dem letzten Ergebnis, siehe computeTitleOddsTrend)
  //   inlineBadges     true = Badges mit Inline-Style (Admin), sonst CSS-Klasse "badge wide"
  //   wrapperStyle     optionaler Style für den äußeren Container
  // ---------------------------------------------------------------------------
  function renderMatchMeta(state, history, homeName, awayName, finished, opts) {
    opts = opts || {};
    const H = (homeName || "").trim(), A = (awayName || "").trim();
    if (!H || !A || !history) return "";
    let odds;
    try { odds = computeOddsForMatch(history, state, H, A); } catch (e) { odds = null; }
    if (!odds) return "";
    const eH = escHtml(H), eA = escHtml(A);
    const badges = [
      `Quote: <b>${eH}</b> ${decimalOdds(odds.pHome)} &nbsp;|&nbsp; <b>${eA}</b> ${decimalOdds(odds.pAway)}`,
      `O/U ${odds.ouLine}`,
    ];
    if (!finished) {
      let titleOdds = {};
      try { titleOdds = computeTitleOdds(history, state) || {}; } catch (e) { /* ohne Titelchance weiter */ }
      // titleTrend: Funktion = eigener Trend, false = nur Prozentwert ohne Pfeil, sonst echter Trend aus dem Stand
      const trendFn = typeof opts.titleTrend === "function" ? opts.titleTrend : (opts.titleTrend === false ? null : makeTitleTrendFn(history, state));
      const trendOf = (name) => {
        let t = { now: titleOdds[name] || 0, diff: 0, arrow: "→" };
        if (trendFn) { try { t = Object.assign(t, trendFn(name) || {}); } catch (e) { /* Standard */ } }
        return t;
      };
      const color = (arrow) => (arrow === "↗" ? "var(--accent, #3ddc84)" : arrow === "↘" ? "var(--nfl-red, #d50a0a)" : "#aaa");
      const fmtDelta = (d) => `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`;
      const part = (name, label) => { const t = trendOf(name); const tail = trendFn ? ` <span style="color:${color(t.arrow)}; font-weight:800; white-space:nowrap;">${t.arrow}&nbsp;${fmtDelta(t.diff)}</span>` : ""; return `<b>${label}</b> ${t.now.toFixed(1)}%${tail}`; };
      badges.push(`🏆 Titelchance: ${part(H, eH)} &nbsp;|&nbsp; ${part(A, eA)}`);
    }
    const badgeStyle = "display:inline-flex; align-items:center; gap:6px; padding:4px 8px; border:1px solid rgba(255,255,255,0.10); background:rgba(0,0,0,0.22); border-radius:999px; font-size:0.72em; line-height:1.2; white-space:nowrap;";
    const badgeHtml = badges.filter(Boolean).map((b) => (opts.inlineBadges ? `<div style="${badgeStyle}">${b}</div>` : `<div class="badge wide">${b}</div>`)).join("");
    let insightsSection = "";
    if (!finished) {
      let arr = [];
      try { arr = pickFlavourFacts(history, state, H, A) || []; } catch (e) { arr = []; }
      const html = arr.slice(0, 3).map((t) => `<div style="margin-top:6px; padding:8px 10px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.06); border-left:3px solid var(--accent); border-radius:8px; font-size:0.78em; line-height:1.25;">${t}</div>`).join("");
      insightsSection = html ? `<div class="meta-insights">${html}</div>` : "";
    }
    return `<div class="match-meta"${opts.wrapperStyle ? ` style="${opts.wrapperStyle}"` : ""}><div class="meta-badges">${badgeHtml}</div>${insightsSection}</div>`;
  }

  // Ältere Datenbankzeilen tragen für das Finale noch den früheren Turniernamen — nur lesend auf den
  // heutigen Namen abbilden (der gespeicherte Wert bleibt, bis das Turnier das nächste Mal gespeichert wird).
  function normalizeLegacyPhase(v) { return v === "Madden Bowl" ? "Altima Bowl" : v; }

  async function fetchCloudState() {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");

    const { data: tRows, error: tErr } = await sb
      .from("tournaments").select("*")
      .in("status", ["setup", "running"])
      .order("created_at", { ascending: false })
      .limit(1);
    if (tErr) throw tErr;

    if (!tRows || !tRows.length) {
      _currentTournamentId = null;
      return emptyState();
    }

    const t = tRows[0];
    _currentTournamentId = t.id;

    // wettbuero_bets/wettbuero_settled_rounds werden nicht mehr abgefragt —
    // das Kapital-Wettbüro ist durch das Tippspiel (tipp.js/tipp_picks) ersetzt.
    // wettbuero_accounts bleibt für den PIN-Login des Tippspiels erhalten.
    const [playersRes, gmRes, pmRes, accRes] = await Promise.all([
      sb.from("players").select("*").eq("tournament_id", t.id).order("idx"),
      sb.from("group_matches").select("*").eq("tournament_id", t.id).order("idx"),
      sb.from("playoff_matches").select("*").eq("tournament_id", t.id).order("seq"),
      sb.from("wettbuero_accounts").select("*").eq("tournament_id", t.id),
    ]);
    for (const r of [playersRes, gmRes, pmRes, accRes]) if (r.error) throw r.error;

    const players = (playersRes.data || []).map((r) => ({
      id: r.idx, name: r.name, team: r.team,
      wins: r.wins, diff: r.diff, pointsFor: r.points_for, played: r.played,
    }));
    const playerByIdx = new Map(players.map((p) => [p.id, p]));

    const matchesRaw = (gmRes.data || []).sort((a, b) => a.idx - b.idx);
    const matches = matchesRaw.map((r) => ({ p1: r.p1_idx, p2: r.p2_idx, s1: r.s1, s2: r.s2, finishedAt: r.finished_at || null }));

    // state.slots aus slot_index/slot_position rekonstruieren (die App braucht
    // dieselben Objekt-Referenzen wie in state.matches, kein Klon!)
    const slotsMap = new Map();
    matchesRaw.forEach((r, i) => {
      if (!slotsMap.has(r.slot_index)) slotsMap.set(r.slot_index, []);
      slotsMap.get(r.slot_index)[r.slot_position] = matches[i];
    });
    const slots = [...slotsMap.keys()].sort((a, b) => a - b).map((k) => slotsMap.get(k).filter(Boolean));

    const playoffMatches = (pmRes.data || []).map((r) => ({
      id: r.match_key, phase: normalizeLegacyPhase(r.phase), session: normalizeLegacyPhase(r.session), offset: 0,
      p1: r.p1_is_bye ? { id: -1, name: "BYE", team: null } : (r.p1_idx != null ? playerByIdx.get(r.p1_idx) || null : null),
      p2: r.p2_is_bye ? { id: -1, name: "BYE", team: null } : (r.p2_idx != null ? playerByIdx.get(r.p2_idx) || null : null),
      s1: r.s1, s2: r.s2, finishedAt: r.finished_at || null,
    }));

    // "wettbuero" trägt hier nur noch die Login-Accounts (Name -> PIN).
    // balance/bets/settledRounds sind Altlasten, bleiben der Vollständigkeit
    // halber im Objekt (falls irgendwo noch gelesen), werden aber nicht
    // mehr befüllt/persistiert.
    const wettbuero = { accounts: {}, bets: [], settledRounds: [] };
    (accRes.data || []).forEach((r) => { wettbuero.accounts[r.player_name] = { pin: r.pin, balance: Number(r.balance) }; });

    return {
      config: t.config || {}, players, matches, slots, playoffMatches, wettbuero,
      currentView: players.length > 0 ? "running" : "setup",
      songs: t.songs || {},
    };
  }

  async function pushCloudState(state) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");

    if (!_currentTournamentId) {
      const { data, error } = await sb.from("tournaments")
        .insert({ year: state.config?.year ? Number(state.config.year) : null, status: "setup", config: state.config || {} })
        .select().single();
      if (error) throw error;
      _currentTournamentId = data.id;
    }
    const tid = _currentTournamentId;

    const status = (state.players && state.players.length > 0) ? "running" : "setup";
    const { error: tErr } = await sb.from("tournaments")
      .update({ config: state.config || {}, status, year: state.config?.year ? Number(state.config.year) : null })
      .eq("id", tid);
    if (tErr) throw tErr;

    if (state.players && state.players.length) {
      const rows = state.players.map((p) => ({
        tournament_id: tid, idx: p.id, name: p.name, team: p.team,
        wins: p.wins || 0, diff: p.diff || 0, points_for: p.pointsFor || 0, played: p.played || 0,
      }));
      const { error } = await sb.from("players").upsert(rows, { onConflict: "tournament_id,idx" });
      if (error) throw error;
    }

    if (state.matches && state.matches.length) {
      const rows = state.matches.map((m, idx) => {
        const slotIndex = (state.slots || []).findIndex((slot) => slot.includes(m));
        const slotPosition = slotIndex >= 0 ? state.slots[slotIndex].indexOf(m) : 0;
        return { tournament_id: tid, idx, slot_index: Math.max(0, slotIndex), slot_position: slotPosition, p1_idx: m.p1, p2_idx: m.p2, s1: m.s1, s2: m.s2, finished_at: m.finishedAt || null };
      });
      await upsertWithFinishedAtFallback(sb, "group_matches", rows, "tournament_id,idx");
    }

    if (state.playoffMatches && state.playoffMatches.length) {
      const rows = state.playoffMatches.map((m, seq) => ({
        tournament_id: tid, match_key: m.id, seq, phase: m.phase, session: m.session,
        p1_idx: (m.p1 && m.p1.id !== -1) ? m.p1.id : null, p1_is_bye: !!(m.p1 && m.p1.id === -1),
        p2_idx: (m.p2 && m.p2.id !== -1) ? m.p2.id : null, p2_is_bye: !!(m.p2 && m.p2.id === -1),
        s1: m.s1, s2: m.s2, finished_at: m.finishedAt || null,
      }));
      await upsertWithFinishedAtFallback(sb, "playoff_matches", rows, "tournament_id,match_key");
    }

    // Nur noch Login-Accounts (PIN) synchronisieren — bets/settledRounds
    // gehören zum abgelösten Kapital-Wettbüro und werden nicht mehr geschrieben.
    if (state.wettbuero) {
      const accRows = Object.entries(state.wettbuero.accounts || {}).map(([name, acc]) => ({
        tournament_id: tid, player_name: name, pin: acc.pin, balance: acc.balance,
      }));
      if (accRows.length) {
        const { error } = await sb.from("wettbuero_accounts").upsert(accRows, { onConflict: "tournament_id,player_name" });
        if (error) throw error;
      }
    }
  }

  // "Full Reset" (archivieren): aktuelles Turnier wird NICHT gelöscht,
  // sondern als 'completed' archiviert (inkl. Endstand) — bleibt für
  // History/Hall of Fame erhalten, genau wie eine ganz normale vergangene
  // Saison.
  async function archiveCurrentTournament(finalStandings) {
    const sb = getSupabaseClient();
    if (!sb || !_currentTournamentId) { _currentTournamentId = null; return; }
    const { error } = await sb.from("tournaments")
      .update({ status: "completed", final_standings: finalStandings || null })
      .eq("id", _currentTournamentId);
    if (error) throw error;
    _currentTournamentId = null;
  }

  // "Full Reset" (verwerfen): aktuelles Turnier wird komplett gelöscht
  // (Spieler/Spiele/Wettbüro-Daten fallen per ON DELETE CASCADE mit weg).
  // Unwiderruflich — im Gegensatz zu archiveCurrentTournament().
  async function discardCurrentTournament() {
    const sb = getSupabaseClient();
    if (!sb || !_currentTournamentId) { _currentTournamentId = null; return; }
    const { error } = await sb.from("tournaments").delete().eq("id", _currentTournamentId);
    if (error) throw error;
    _currentTournamentId = null;
  }

  // Historische Saisons jetzt aus Supabase (status='completed') statt aus
  // lokalen JSON-Dateien. Liefert dieselbe Form wie früher (Array von
  // {season, players:[{name,team}], matches:[{stage,homeTeam,awayTeam,
  // homeScore,awayScore}], standings}) — buildHistoryIndex() bleibt unverändert.
  async function loadHistorySeasons() {
    const sb = getSupabaseClient();
    if (!sb) return [];

    const { data: tRows, error: tErr } = await sb
      .from("tournaments").select("*").eq("status", "completed").order("year");
    if (tErr) { console.warn("Supabase history load failed:", tErr); return []; }

    // Alle Saisons PARALLEL laden statt nacheinander — bei vielen
    // archivierten Test-Turnieren sonst spürbar langsam (jede Saison sonst
    // ein eigener sequenzieller Roundtrip).
    const seasonPromises = (tRows || []).map(async (t) => {
      const [playersRes, gmRes, pmRes] = await Promise.all([
        sb.from("players").select("*").eq("tournament_id", t.id).order("idx"),
        sb.from("group_matches").select("*").eq("tournament_id", t.id),
        sb.from("playoff_matches").select("*").eq("tournament_id", t.id),
      ]);
      if (playersRes.error || gmRes.error || pmRes.error) return null;

      const idxToTeam = new Map((playersRes.data || []).map((p) => [p.idx, p.team]));
      const matches = [];
      (gmRes.data || []).forEach((r) => {
        if (r.s1 == null || r.s2 == null) return;
        matches.push({ stage: "group", homeTeam: idxToTeam.get(r.p1_idx), awayTeam: idxToTeam.get(r.p2_idx), homeScore: r.s1, awayScore: r.s2 });
      });
      (pmRes.data || []).forEach((r) => {
        if (r.s1 == null || r.s2 == null || r.p1_is_bye || r.p2_is_bye) return;
        matches.push({ stage: "playoff", homeTeam: idxToTeam.get(r.p1_idx), awayTeam: idxToTeam.get(r.p2_idx), homeScore: r.s1, awayScore: r.s2 });
      });

      return {
        season: t.year,
        players: (playersRes.data || []).map((p) => ({ name: p.name, team: p.team })),
        matches,
        standings: t.final_standings || [],
      };
    });

    const results = await Promise.all(seasonPromises);
    return results.filter(Boolean);
  }

  // Lädt das ZULETZT ABGESCHLOSSENE Turnier (höchstes Jahr) komplett als state-Objekt
  // (gleiche Form wie fetchCloudState) plus die Historie aus den Saisons DAVOR.
  // Wird für die Test-Funktionen (Song-Fakten, Ansagen-/Blog-Testlauf) genutzt,
  // damit sie mit echten Daten statt mit Platzhaltern arbeiten.
  async function fetchLastCompletedTournament() {
    return fetchCompletedTournament(null);
  }
  // Abgeschlossene Turniere zur Auswahl (z.B. Song-Test): [{ id, year }] – neueste zuerst
  async function listCompletedTournaments() {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");
    const { data, error } = await sb.from("tournaments").select("id,year,created_at").eq("status", "completed")
      .order("year", { ascending: false }).order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map((t) => ({ id: t.id, year: t.year }));
  }
  // id = null -> das zuletzt abgeschlossene Turnier
  async function fetchCompletedTournament(id) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");
    let q = sb.from("tournaments").select("*");
    q = id ? q.eq("id", id).limit(1) : q.eq("status", "completed").order("year", { ascending: false }).order("created_at", { ascending: false }).limit(1);
    const { data: tRows, error: tErr } = await q;
    if (tErr) throw tErr;
    if (!tRows || !tRows.length) return null;
    const t = tRows[0];
    const [playersRes, gmRes, pmRes] = await Promise.all([
      sb.from("players").select("*").eq("tournament_id", t.id).order("idx"),
      sb.from("group_matches").select("*").eq("tournament_id", t.id).order("idx"),
      sb.from("playoff_matches").select("*").eq("tournament_id", t.id).order("seq"),
    ]);
    for (const r of [playersRes, gmRes, pmRes]) if (r.error) throw r.error;

    const players = (playersRes.data || []).map((r) => ({
      id: r.idx, name: r.name, team: r.team, wins: r.wins, diff: r.diff, pointsFor: r.points_for, played: r.played,
    }));
    const playerByIdx = new Map(players.map((p) => [p.id, p]));
    const matchesRaw = (gmRes.data || []).sort((a, b) => a.idx - b.idx);
    const matches = matchesRaw.map((r) => ({ p1: r.p1_idx, p2: r.p2_idx, s1: r.s1, s2: r.s2, finishedAt: r.finished_at || null }));
    const slotsMap = new Map();
    matchesRaw.forEach((r, i) => {
      if (!slotsMap.has(r.slot_index)) slotsMap.set(r.slot_index, []);
      slotsMap.get(r.slot_index)[r.slot_position] = matches[i];
    });
    const slots = [...slotsMap.keys()].sort((a, b) => a - b).map((k) => slotsMap.get(k).filter(Boolean));
    const playoffMatches = (pmRes.data || []).map((r) => ({
      id: r.match_key, phase: normalizeLegacyPhase(r.phase), session: normalizeLegacyPhase(r.session), offset: 0,
      p1: r.p1_is_bye ? { id: -1, name: "BYE", team: null } : (r.p1_idx != null ? playerByIdx.get(r.p1_idx) || null : null),
      p2: r.p2_is_bye ? { id: -1, name: "BYE", team: null } : (r.p2_idx != null ? playerByIdx.get(r.p2_idx) || null : null),
      s1: r.s1, s2: r.s2, finishedAt: r.finished_at || null,
    }));
    const state = {
      config: t.config || {}, players, matches, slots, playoffMatches,
      wettbuero: { accounts: {}, bets: [], settledRounds: [] }, currentView: "running", songs: t.songs || {},
    };
    // Gespeicherte Spieler-Zeilen haben im Archiv oft keine Statistik (alles 0-0) -> aus den Gruppenspielen neu rechnen
    try {
      const byIdx = new Map(players.map((p) => [p.id, p]));
      players.forEach((p) => { p.wins = 0; p.diff = 0; p.pointsFor = 0; p.played = 0; });
      matches.forEach((m) => {
        if (m.s1 == null || m.s2 == null) return;
        const a = byIdx.get(m.p1), b = byIdx.get(m.p2); if (!a || !b) return;
        a.played++; b.played++; a.pointsFor += m.s1; b.pointsFor += m.s2; a.diff += m.s1 - m.s2; b.diff += m.s2 - m.s1;
        if (m.s1 > m.s2) a.wins++; else if (m.s2 > m.s1) b.wins++;
      });
    } catch (e) { /* dann eben die gespeicherten Werte */ }
    const allSeasons = await loadHistorySeasons();
    const priorSeasons = allSeasons.filter((s) => (s.season || 0) < (t.year || 0));
    return { state, history: buildHistoryIndex(priorSeasons), priorSeasons, year: t.year, tournamentId: t.id };
  }

  async function loadAndBuildHistory() {
    const seasons = await loadHistorySeasons();
    return buildHistoryIndex(seasons);
  }

  // ======================================================================
  // GENERIC HELPERS
  // ======================================================================
  function normName(name) { return (name || "").trim(); }
  function pairKey(a, b) {
    const A = normName(a), B = normName(b);
    return A < B ? `${A}|${B}` : `${B}|${A}`;
  }

  // ======================================================================
  // ZIEHREIHENFOLGE (Draft-Auslosungsreihenfolge)
  // -------------------------------------------------------------------
  //   1. Toilet-Bowl-Sieger der Vorsaison (= Vorjahres-Letzter), falls dabei.
  //   2. Rookies (zum ersten Mal dabei), untereinander zufällig.
  //   3. Sophomores, die letztes Jahr NICHT dabei waren (2. Teilnahme),
  //      untereinander nach Ewiger Tabelle — schlechterer Platz zuerst.
  //   4. Letztjährige Teilnehmer vom letzten Platz bis zum Titelverteidiger.
  //   5. Alle anderen (mind. 3. Teilnahme, letztes Jahr nicht dabei),
  //      untereinander nach Ewiger Tabelle — schlechterer Platz zuerst.
  // Ewige Tabelle = gleiche Sortierung wie hall_of_fame.html (Titel, Punkte,
  // Siegquote, Differenz, Punkte erzielt). Rückgabe: [{name, reason}].
  // ======================================================================
  function computeAllTimeRanking(history) {
    const agg = new Map();
    const get = (n) => { const k = normName(n); if (!k) return null; if (!agg.has(k)) agg.set(k, { name: k, championships: 0, points: 0, games: 0, wins: 0, pf: 0, pa: 0, seasons: 0 }); return agg.get(k); };
    ((history && history.seasons) || []).forEach((t) => {
      (Array.isArray(t.standings) ? t.standings : []).forEach((x) => {
        const a = get(x.name); if (!a) return;
        a.seasons++; a.points += Number(x.points) || 0;
        if (Number(x.rank) === 1) a.championships++;
      });
    });
    ((history && history.matches) || []).forEach((m) => {
      if (m.homeScore == null || m.awayScore == null) return;
      const A = get(m.homePlayer), B = get(m.awayPlayer); if (!A || !B) return;
      A.games++; B.games++; A.pf += m.homeScore; A.pa += m.awayScore; B.pf += m.awayScore; B.pa += m.homeScore;
      if (m.homeScore > m.awayScore) A.wins++; else if (m.awayScore > m.homeScore) B.wins++;
    });
    const table = [...agg.values()].sort((A, B) =>
      (B.championships - A.championships) || (B.points - A.points) ||
      ((B.games ? B.wins / B.games : 0) - (A.games ? A.wins / A.games : 0)) ||
      ((B.pf - B.pa) - (A.pf - A.pa)) || (B.pf - A.pf) || A.name.localeCompare(B.name, "de"));
    const rank = new Map(table.map((x, i) => [x.name.toLowerCase(), i + 1]));
    return { table, rank };
  }

  function computeDraftOrder(history, names) {
    const cleanNames = (names || []).map((n) => normName(n)).filter(Boolean);
    const seasons = [...((history && history.seasons) || [])].sort((a, b) => (b.season || 0) - (a.season || 0));
    const lastSeason = seasons[0] || null;
    const lastStandings = (lastSeason && Array.isArray(lastSeason.standings)) ? lastSeason.standings : [];
    const lastByName = new Map(lastStandings.map((s) => [normName(s.name).toLowerCase(), s]));
    const maxRank = lastStandings.reduce((m, s) => Math.max(m, Number(s.rank) || 0), 0);
    const { rank: atRank } = computeAllTimeRanking(history);
    // Teilnahmen VOR diesem Turnier (Saisons, in deren Tabelle der Name steht)
    const appearances = (n) => seasons.filter((t) => (t.standings || []).some((s) => normName(s.name).toLowerCase() === n.toLowerCase())).length;
    const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const worseAllTimeFirst = (a, b) => (atRank.get(b.toLowerCase()) || 0) - (atRank.get(a.toLowerCase()) || 0);

    if (!lastSeason) return shuffle(cleanNames).map((name) => ({ name, reason: "Neuling / keine Vorjahresdaten" }));

    const order = [];
    const used = new Set();
    const add = (name, reason) => { if (!used.has(name)) { used.add(name); order.push({ name, reason }); } };

    // 1) Toilet-Bowl-Sieger (Vorjahres-Letzter)
    const tb = cleanNames.find((n) => { const s = lastByName.get(n.toLowerCase()); return s && Number(s.rank) === maxRank && maxRank > 0; });
    if (tb) add(tb, `Toilet-Bowl-Sieger ${lastSeason.season}`);
    // 2) Rookies
    shuffle(cleanNames.filter((n) => !used.has(n) && appearances(n) === 0)).forEach((n) => add(n, "Rookie (erstes Turnier)"));
    // 3) Sophomores ohne Vorjahr
    cleanNames.filter((n) => !used.has(n) && appearances(n) === 1 && !lastByName.has(n.toLowerCase()))
      .sort(worseAllTimeFirst).forEach((n) => add(n, `Sophomore, Comeback (Ewige Tabelle Platz ${atRank.get(n.toLowerCase()) || "–"})`));
    // 4) Vorjahres-Teilnehmer: letzter Platz -> Titelverteidiger
    cleanNames.filter((n) => !used.has(n) && lastByName.has(n.toLowerCase()))
      .sort((a, b) => (Number(lastByName.get(b.toLowerCase()).rank) || 0) - (Number(lastByName.get(a.toLowerCase()).rank) || 0))
      .forEach((n) => { const r = Number(lastByName.get(n.toLowerCase()).rank); add(n, r === 1 ? `Titelverteidiger ${lastSeason.season}` : `Vorjahresplatz ${r}`); });
    // 5) Rückkehrer mit mind. 2 früheren Teilnahmen
    cleanNames.filter((n) => !used.has(n)).sort(worseAllTimeFirst)
      .forEach((n) => add(n, `Rückkehrer, ${appearances(n)} Teilnahmen (Ewige Tabelle Platz ${atRank.get(n.toLowerCase()) || "–"})`));
    return order;
  }

  function addMinutes(time, mins) {
    let [h, m] = time.split(":").map(Number);
    let date = new Date();
    date.setHours(h, m + mins);
    return date.getHours().toString().padStart(2, "0") + ":" + date.getMinutes().toString().padStart(2, "0");
  }

  function isByeMatch(match) {
    return !!(match && match.p2 && match.p2.id === -1);
  }

  function isFinished(match) {
    return !!(match && (isByeMatch(match) || (match.s1 !== null && match.s2 !== null)));
  }

  function isGroupPhaseComplete(state) {
    return (state.matches || []).length > 0 && state.matches.every((m) => m.s1 !== null && m.s2 !== null);
  }

  // Ältere Turniere im Datenstand haben teils keine bzw. andere Playoff-IDs. Dann über die
  // feste Reihenfolge des Brackets zuordnen (gleiche Struktur: 15 Spiele, ub1 … gf).
  const PLAYOFF_ORDER = PLAYOFF_STRUCTURE.flatMap((x) => x.ids);
  function getPlayoffMatch(state, id) {
    const list = state.playoffMatches || [];
    const hit = list.find((x) => x.id === id);
    if (hit) return hit;
    const known = list.some((x) => PLAYOFF_ORDER.includes(x.id));
    if (!known && list.length === PLAYOFF_ORDER.length) return list[PLAYOFF_ORDER.indexOf(id)] || null;
    return null;
  }

  function winnerOf(match) {
    if (!match || match.s1 === null || match.s2 === null) return null;
    if (match.p2 && match.p2.id === -1) return match.p1 || null;
    return match.s1 > match.s2 ? match.p1 : match.p2;
  }

  function loserOf(match) {
    if (!match || match.s1 === null || match.s2 === null) return null;
    if (match.p2 && match.p2.id === -1) return null;
    return match.s1 > match.s2 ? match.p2 : match.p1;
  }

  function getLogoHtml(teamId) {
    if (!teamId || teamId === -1) return "";
    return `<img src="https://static.www.nfl.com/t_q-best/league/api/clubs/logos/${teamId}.png" class="logo-img">`;
  }

  // ======================================================================
  // TEAM-LOGOS: Fallback-Kette
  // -------------------------------------------------------------------------
  // Alle Seiten laden die Logos von static.www.nfl.com. Schlägt das für ein
  // Team fehl (z. B. andere Kürzel wie LA statt LAR, geänderte URL), probieren
  // wir automatisch weitere Quellen und zeigen zuletzt das Kürzel als Schild,
  // statt ein leeres/kaputtes Bild. Greift für JEDES <img> mit NFL-Logo-URL,
  // ohne dass die einzelnen Seiten angepasst werden müssen.
  // ======================================================================
  const LOGO_NFL_RE = /static\.www\.nfl\.com\/t_q-best\/league\/api\/clubs\/logos\/([A-Za-z0-9]+)\.png/;
  const LOGO_NFL_ALT = { LAR: "LA", WAS: "WSH", JAX: "JAC" };
  const LOGO_ESPN = { WAS: "wsh", LAR: "lar", JAX: "jax", LV: "lv" };
  function logoCandidates(id) {
    const out = [];
    if (LOGO_NFL_ALT[id]) out.push(`https://static.www.nfl.com/t_q-best/league/api/clubs/logos/${LOGO_NFL_ALT[id]}.png`);
    out.push(`https://a.espncdn.com/i/teamlogos/nfl/500/${LOGO_ESPN[id] || String(id).toLowerCase()}.png`);
    return out;
  }
  function logoBadgeDataUri(id) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="3" y="3" width="58" height="58" rx="12" fill="#1a2946" stroke="#c99700" stroke-width="3"/><text x="32" y="39" font-family="Arial Black,Arial,sans-serif" font-size="${String(id).length > 2 ? 19 : 24}" font-weight="900" text-anchor="middle" fill="#ffffff">${String(id).replace(/[^A-Za-z0-9]/g, "")}</text></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("error", (ev) => {
      const img = ev.target;
      if (!img || img.tagName !== "IMG") return;
      const m = (img.getAttribute("src") || "").match(LOGO_NFL_RE);
      if (!m && img.dataset.logoId == null) return;
      const id = img.dataset.logoId || m[1];
      const step = parseInt(img.dataset.logoStep || "0", 10);
      const cands = logoCandidates(id);
      img.dataset.logoId = id;
      if (step < cands.length) { img.dataset.logoStep = String(step + 1); img.src = cands[step]; }
      else if (step === cands.length) { img.dataset.logoStep = String(step + 1); img.src = logoBadgeDataUri(id); }
    }, true);
  }

  // ======================================================================
  // ZEIT-ENGINE  (Bugfix #2 + #3)
  // ======================================================================
  // Liefert Minuten-Offsets ab groupEndTime je Match-ID — bye-aware.
  // (dieses Format ist kompatibel zum alten `match.offset`-Feld, damit
  // bestehende Render-Stellen unverändert `addMinutes(groupEndTime, m.offset)`
  // weiterverwenden können)
  function computePlayoffOffsets(state) {
    const dur = (state.config.durP || 0) + (state.config.durB || 0);
    let cursor = 0;
    const byId = {};
    const bySession = [];

    for (const slotDef of PLAYOFF_STRUCTURE) {
      bySession.push({ session: slotDef.session, offset: cursor, ids: slotDef.ids.slice() });
      slotDef.ids.forEach((id) => { byId[id] = cursor; });

      const hasRealMatch = slotDef.ids.some((id) => {
        const m = getPlayoffMatch(state, id);
        return m && m.p1 && m.p2 && m.p1.id !== -1 && m.p2.id !== -1;
      });
      const hasUnknownMatch = slotDef.ids.some((id) => {
        const m = getPlayoffMatch(state, id);
        return !m || !m.p1 || !m.p2;
      });

      if (hasRealMatch || hasUnknownMatch) {
        cursor += dur;
      }
      // sonst: reiner Bye-Slot -> keine Zeit addieren
      // (Bugfix "Wenn Bye, dann keine Uhrzeit addieren")
    }

    return { byId, bySession };
  }

  // Liefert { groupEndTime, byId: { matchId: "HH:MM" }, bySession: [{session, start, ids}] }
  function computePlayoffTimes(state) {
    const dG = (state.config.durG || 0) + (state.config.durB || 0);
    const totalGroupMinutes = (state.slots ? state.slots.length : 0) * dG;
    const groupEndTime = addMinutes(state.config.start, totalGroupMinutes);
    const offsets = computePlayoffOffsets(state);

    const byId = {};
    Object.keys(offsets.byId).forEach((id) => { byId[id] = addMinutes(groupEndTime, offsets.byId[id]); });
    const bySession = offsets.bySession.map((s) => ({ session: s.session, start: addMinutes(groupEndTime, s.offset), ids: s.ids }));

    return { groupEndTime, byId, bySession };
  }

  // Aktualisiert `match.offset` (Minuten ab groupEndTime) direkt auf den
  // playoffMatches-Objekten im state — bye-aware. Nach jedem Aufruf von
  // updatePlayoffLogic()/setScore() aufrufen, damit bestehende Render-Stellen
  // (die weiterhin `addMinutes(groupEndTime, m.offset)` nutzen) automatisch
  // korrekte, Bye-bereinigte Zeiten bekommen.
  function syncPlayoffOffsets(state) {
    const offsets = computePlayoffOffsets(state);
    (state.playoffMatches || []).forEach((m) => {
      if (offsets.byId[m.id] !== undefined) m.offset = offsets.byId[m.id];
    });
  }

  function getGroupMatchTime(state, match) {
    const dG = (state.config.durG || 0) + (state.config.durB || 0);
    const slotIdx = (state.slots || []).findIndex((slot) => slot.some((m) => m.p1 === match.p1 && m.p2 === match.p2));
    if (slotIdx < 0) return state.config.start;
    return addMinutes(state.config.start, slotIdx * dG);
  }

  // EINZIGE Quelle für "welche Spiele stehen als Nächstes an, mit Zeit,
  // Stadion, Teams" — wird von admin.html (Next-Games-Box + KI-Ansage),
  // wettbuero.html (wettbare Spiele) und index.html (Live-Tracking) gemeinsam
  // genutzt, statt (wie vorher) an 4 Stellen separat nachgebaut zu werden.
  function getUpcomingMatches(state, opts = {}) {
    const { excludePlayerName = null, limit = Infinity } = opts;
    // BUGFIX (dynamische Kickoff-Zeiten): `time` kommt jetzt aus dem
    // Live-Zeitplan (computeLiveKickoffSchedule) statt aus der rein
    // statischen Berechnung — berücksichtigt also, wenn ein Feld dem
    // ursprünglichen Zeitplan schon voraus/hinterher ist.
    const live = computeLiveKickoffSchedule(state);
    const all = [];

    (state.matches || []).forEach((m, idx) => {
      if (isFinished(m)) return;
      const p1 = state.players[m.p1], p2 = state.players[m.p2];
      if (!p1 || !p2) return;
      if (excludePlayerName && (p1.name === excludePlayerName || p2.name === excludePlayerName)) return;
      const slot = (state.slots || []).find((s) => s.includes(m));
      const stadium = (slot && slot.indexOf(m) === 1) ? state.config.s2 : state.config.s1;
      const matchId = `g-${idx}`;
      const liveTime = live.byMatchId.get(matchId);
      all.push({
        kind: "group", matchId,
        homeName: p1.name, awayName: p2.name, homeTeam: p1.team, awayTeam: p2.team,
        time: liveTime ? liveTime.time : getGroupMatchTime(state, m), _abs: liveTime ? liveTime.abs : 0, stadium, phase: "Regular Season",
      });
    });

    (state.playoffMatches || []).forEach((m, idx) => {
      if (isFinished(m) || !m.p1 || !m.p2 || m.p2.id === -1) return;
      if (excludePlayerName && (m.p1.name === excludePlayerName || m.p2.name === excludePlayerName)) return;
      const stadium = (idx % 2 === 0) ? state.config.s1 : state.config.s2;
      const matchId = `p-${m.id}`;
      const liveTime = live.byMatchId.get(matchId);
      all.push({
        kind: "playoff", matchId,
        homeName: m.p1.name, awayName: m.p2.name, homeTeam: m.p1.team, awayTeam: m.p2.team,
        time: liveTime ? liveTime.time : (computePlayoffTimes(state).byId[m.id] || computePlayoffTimes(state).groupEndTime), _abs: liveTime ? liveTime.abs : 0, stadium, phase: m.phase,
      });
    });

    // Nach ABSOLUTER Zeit sortieren (Textvergleich würde "9:05" nach "18:30" und Zeiten nach Mitternacht falsch einsortieren)
    all.sort((a, b) => (a._abs || 0) - (b._abs || 0));
    all.forEach((x) => { delete x._abs; });
    return all.slice(0, limit);
  }

  // ======================================================================
  // LIVE-ZEITPLAN (dynamische Kickoff-Zeiten)
  // -------------------------------------------------------------------------
  // Feste Kickoff-Uhrzeiten (rein rechnerisch aus config.start + Dauer je
  // Slot) passen erfahrungsgemäß nicht — Spiele dauern mal länger, mal
  // kürzer. Pro Feld (1/2, unabhängig voneinander, da parallel gespielt)
  // wird deshalb ein "echter Anker" mitgeführt: sobald das Ergebnis des
  // VORHERIGEN Spiels auf demselben Feld eingetragen wird (match.finishedAt),
  // gilt für das nächste Spiel auf diesem Feld
  //   Kickoff = finishedAt + KICKOFF_LOCK_BUFFER_MINUTES.
  // Für das jeweils erste Spiel eines Feldes (noch kein Vorgänger-Ergebnis)
  // sowie für alle weiter in der Zukunft liegenden Spiele, solange das davor
  // noch offen ist, wird die Planzeit fortgeschrieben (ausgehend vom zuletzt
  // bekannten echten Anker plus den üblichen Slot-Dauern) — so bleibt der
  // zuletzt gemessene Vorsprung/Rückstand für die Schätzung erhalten, statt
  // wieder auf die ursprüngliche statische Zeit zurückzuspringen.
  //
  // Liefert:
  //   byMatchId: Map(matchId -> { time: "HH:MM", isReal, plannedTime: "HH:MM" })
  //   drift: { 1: {minutes, isReal}, 2: {minutes, isReal} }
  //     minutes > 0 => Feld läuft diese Anzahl Minuten HINTER dem
  //     ursprünglichen Zeitplan, < 0 => diese Anzahl Minuten DAVOR.
  // matchId-Format identisch zu getUpcomingMatches(): `g-<index>` / `p-<id>`.
  const KICKOFF_LOCK_BUFFER_MINUTES = 5;

  // Puffer zwischen Ergebnis-Eintrag und nächstem Kickoff auf demselben Feld (Standard 5 Min.,
  // per state.config.kickoffBuffer z.B. auf 10 stellbar).
  function getKickoffBuffer(state) {
    const b = Number(state && state.config && state.config.kickoffBuffer);
    return Number.isFinite(b) && b >= 0 && b <= 60 ? b : KICKOFF_LOCK_BUFFER_MINUTES;
  }

  function timeStrToMinutes(timeStr) {
    const [h, m] = String(timeStr).split(":").map(Number);
    return h * 60 + m;
  }

  function minutesToTimeStr(mins) {
    const wrapped = ((Math.round(mins) % 1440) + 1440) % 1440;
    return Math.floor(wrapped / 60).toString().padStart(2, "0") + ":" + (wrapped % 60).toString().padStart(2, "0");
  }

  // NEU (Verschiebungs-Modell): Statt Spieldauern aneinanderzureihen wird die
  // gemessene ABWEICHUNG vom Plan (Verzug/Vorsprung) auf ALLE Folgespiele
  // addiert — bis zum Finale (Altima Bowl), inklusive der Playoff-Spiele, deren
  // Teilnehmer noch nicht feststehen. So bleiben Pausen und gleichzeitige Spiele
  // aus dem ursprünglichen Plan erhalten.
  //   Kickoff nächster Block = AUFGERUNDET auf volle 5 Min.(spätestes Ergebnis + Puffer)
  //   Abweichung            = dieser Kickoff - Planzeit des Blocks
  // Block = alle Spiele mit derselben Planzeit (die zwei parallelen Spiele eines
  // Slots). Der nächste Block startet erst, wenn BEIDE fertig sind; schon nach dem
  // ERSTEN Ergebnis gilt eine vorläufige Untergrenze (siehe unten).
  // Alle Zeiten werden intern als ABSOLUTE Minuten seit 0:00 des Starttags geführt,
  // damit ein Plan über Mitternacht (Finale nach 0 Uhr) korrekt sortiert und gerechnet wird.
  function computeLiveKickoffSchedule(state) {
    const buffer = getKickoffBuffer(state);
    const dG = (state.config.durG || 0) + (state.config.durB || 0);
    const startMin = timeStrToMinutes(state.config.start);
    const groupEndAbs = startMin + (state.slots ? state.slots.length : 0) * dG;
    const offsets = computePlayoffOffsets(state);
    const ceil5 = (x) => Math.ceil(x / 5) * 5;

    // Einheitliche Sequenz aus Gruppen- + ALLEN Playoff-Spielen (auch solche, deren
    // Spieler noch offen sind). Nur Freilose haben keinen echten Termin.
    const seq = [];
    (state.matches || []).forEach((m, idx) => {
      const slotIdx = (state.slots || []).findIndex((sl) => sl.includes(m));
      const slot = slotIdx >= 0 ? state.slots[slotIdx] : null;
      const field = (slot && slot.indexOf(m) === 1) ? 2 : 1;
      seq.push({ matchId: `g-${idx}`, field, match: m, isPlayoff: false, plannedAbs: startMin + Math.max(slotIdx, 0) * dG });
    });
    (state.playoffMatches || []).forEach((m, idx) => {
      if (m.p2 && m.p2.id === -1) return; // Freilos
      const field = (idx % 2 === 0) ? 1 : 2;
      seq.push({ matchId: `p-${m.id}`, field, match: m, isPlayoff: true, plannedAbs: groupEndAbs + (offsets.byId[m.id] || 0) });
    });
    seq.forEach((e, i) => { e._order = i; e.plannedTime = minutesToTimeStr(e.plannedAbs); });
    seq.sort((a, b) => a.plannedAbs - b.plannedAbs || a._order - b._order);

    // Ergebnis-Zeitstempel als absolute Minuten (Tag 0 = Tag des ersten eingetragenen Ergebnisses)
    const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const stamps = seq.map((e) => (e.match.finishedAt ? new Date(e.match.finishedAt) : null)).filter((d) => d && !Number.isNaN(d.getTime()));
    const baseDay = stamps.length ? Math.min(...stamps.map(dayStart)) : 0;
    const finMinutes = (m) => {
      if (!m.finishedAt) return null;
      const d = new Date(m.finishedAt);
      if (Number.isNaN(d.getTime())) return null;
      return Math.round((dayStart(d) - baseDay) / 86400000) * 1440 + d.getHours() * 60 + d.getMinutes();
    };

    // Blöcke bilden (gleiche Planzeit = parallel)
    const blocks = [];
    seq.forEach((e) => {
      const last = blocks[blocks.length - 1];
      if (last && last.plannedAbs === e.plannedAbs) last.entries.push(e);
      else blocks.push({ plannedAbs: e.plannedAbs, plannedTime: e.plannedTime, entries: [e] });
    });

    // Zwei Stufen:
    //  * exakt: der vorherige Block ist komplett fertig -> Start = aufgerundet(späteres Ergebnis + Puffer).
    //  * vorläufig: im vorherigen Block ist erst EIN Spiel fertig -> der nächste Block kann
    //    frühestens dann starten (Untergrenze). Wird nur genutzt, wenn es später ist als
    //    die bisherige Verschiebung; nach dem zweiten Ergebnis wird exakt gerechnet.
    let current = { minutes: 0, isReal: false, provisional: false };
    let latest = { minutes: 0, isReal: false, provisional: false, finishedAt: 0 };
    let pending = null;     // spätestes Ergebnis des zuletzt komplett fertigen Blocks
    let partial = null;     // spätestes Ergebnis eines angefangenen Blocks
    blocks.forEach((b) => {
      const hasOpen = b.entries.some((e) => !isFinished(e.match));
      if (hasOpen && pending) {
        const minutes = ceil5(pending.fin + buffer) - b.plannedAbs;
        current = { minutes, isReal: true, provisional: false };
        if (pending.at >= latest.finishedAt) latest = { ...current, finishedAt: pending.at };
        pending = null; partial = null;
      } else if (hasOpen && partial) {
        const minutes = ceil5(partial.fin + buffer) - b.plannedAbs;
        if (minutes > current.minutes) {
          current = { minutes, isReal: true, provisional: true };
          if (partial.at >= latest.finishedAt) latest = { ...current, finishedAt: partial.at };
        }
        partial = null;
      }
      b.entries.forEach((e) => { e._delay = current; });

      const done = b.entries.filter((e) => isFinished(e.match) && finMinutes(e.match) !== null);
      const fins = done.map((e) => ({ fin: finMinutes(e.match), at: Date.parse(e.match.finishedAt) || 0 }));
      const latestFin = fins.length ? fins.reduce((a, c) => (c.at >= a.at ? c : a), fins[0]) : null;
      if (!hasOpen && latestFin) { pending = latestFin; partial = null; }
      // Erst neu rechnen, wenn der Block KOMPLETT ist (auch das zweite Spiel eingetragen):
      // ein einzelnes Ergebnis verschiebt die Kickoff-Zeiten nicht mehr vorläufig.
    });

    // Zeiten je Spiel
    const byMatchId = new Map();
    const lastFinByField = { 1: null, 2: null };
    seq.forEach((e) => {
      if (isFinished(e.match)) {
        const prev = lastFinByField[e.field];
        const fin = finMinutes(e.match);
        // grober Näherungswert für den tatsächlichen Kickoff vergangener Spiele
        const approx = prev !== null ? prev + buffer : e.plannedAbs;
        byMatchId.set(e.matchId, { time: minutesToTimeStr(approx), abs: approx, isReal: false, plannedTime: e.plannedTime, plannedAbs: e.plannedAbs, diffMinutes: 0 });
        if (fin !== null) lastFinByField[e.field] = fin;
        return;
      }
      const d = e._delay || { minutes: 0, isReal: false };
      const abs = d.isReal ? ceil5(e.plannedAbs + d.minutes) : e.plannedAbs;
      byMatchId.set(e.matchId, { time: minutesToTimeStr(abs), abs, isReal: d.isReal, provisional: !!d.provisional, plannedTime: e.plannedTime, plannedAbs: e.plannedAbs, diffMinutes: abs - e.plannedAbs });
    });

    const drift = {
      1: current, 2: current, // beide Felder laufen parallel -> immer dieselbe Abweichung
      overall: { minutes: latest.minutes, isReal: latest.isReal, provisional: !!latest.provisional },
    };
    return { byMatchId, drift, blocks };
  }

  // "On the Field" = die noch offenen Spiele des aktuellen Blocks, "Upcoming" = der
  // KOMPLETTE nächste Block. Ist erst ein Spiel eines Blocks fertig, bleibt nur das
  // andere On the Field; erst wenn auch das zweite eingetragen ist, rückt der
  // Upcoming-Block komplett nach und der nächste Block wird Upcoming.
  // Playoff-Spiele zählen erst, wenn beide Teilnehmer feststehen (kein Freilos).
  function getLiveAndUpcomingMatchIds(state) {
    const sched = computeLiveKickoffSchedule(state);
    const real = (e) => !isFinished(e.match) && (!e.isPlayoff || (e.match.p1 && e.match.p2 && e.match.p1.id !== -1 && e.match.p2.id !== -1));
    const open = sched.blocks.map((b) => b.entries.filter(real).map((e) => e.matchId)).filter((a) => a.length);
    return { live: open[0] || [], upcoming: open[1] || [] };
  }

  // Detailtext für Spiel-Infos (Klick auf ein Spiel): tatsächlicher Kickoff, geplante Zeit und
  // Vorsprung/Verzug. entry = byMatchId.get(...), match = state-Match (für finishedAt).
  function describeKickoff(entry, match) {
    if (!entry) return "";
    const diff = entry.diffMinutes != null ? entry.diffMinutes : timeStrToMinutes(entry.time) - timeStrToMinutes(entry.plannedTime);
    const fin = match && match.finishedAt ? new Date(match.finishedAt) : null;
    const played = match && match.s1 != null && match.s2 != null;
    if (played) {
      return fin ? `Ergebnis eingetragen um ${String(fin.getHours()).padStart(2, "0")}:${String(fin.getMinutes()).padStart(2, "0")} Uhr` : "";
    }
    if (!entry.isReal) return `Kickoff voraussichtlich ${entry.time} Uhr (laut Plan)`;
    const abs = Math.abs(diff);
    const delta = diff === 0 ? "genau im Plan" : `${abs} Min. ${diff > 0 ? "im Verzug" : "voraus"}`;
    return `Kickoff ${entry.time} Uhr · geplant ${entry.plannedTime} Uhr · ${delta}`;
  }

  // Kurzer, fertig formatierter Text fürs UI, z.B.
  // "Feld 1: 12 Min. hinter Zeitplan · Feld 2: 3 Min. vor Zeitplan".
  // Felder ohne echten Ankerpunkt (noch kein Ergebnis eingetragen) werden
  // weggelassen. Liefert "" wenn (noch) für kein Feld ein echter Anker existiert.
  function formatScheduleDriftText(drift, stadiumNames) {
    const parts = [1, 2].map((field) => {
      const d = drift && drift[field];
      if (!d || !d.isReal || d.minutes === 0) return null;
      const label = (stadiumNames && stadiumNames[field]) || `Feld ${field}`;
      const abs = Math.abs(Math.round(d.minutes));
      const dir = d.minutes > 0 ? "hinter" : "vor";
      return `${label}: ${abs} Min. ${dir} Zeitplan`;
    }).filter(Boolean);
    return parts.join(" · ");
  }

  // Gesamtstatus gegenüber dem Plan, z.B. fürs Dashboard/Admin-Badge.
  // kind: "late" | "early" | "ontime" | "none" (noch kein Ergebnis eingetragen)
  function getScheduleStatus(state) {
    const live = computeLiveKickoffSchedule(state);
    const o = live.drift.overall;
    if (!o || !o.isReal) return { kind: "none", minutes: 0, text: "", detail: "" };
    const m = Math.round(o.minutes);
    const abs = Math.abs(m);
    const kind = m > 0 ? "late" : m < 0 ? "early" : "ontime";
    const prov = o.provisional ? "mindestens " : "";
    const text = kind === "late" ? `Wir liegen ${prov}${abs} Min. im Verzug` : kind === "early" ? `Wir sind ${abs} Min. vor dem Plan` : "Wir liegen genau im Zeitplan";
    // Damit klar ist, dass alle angezeigten Zeiten schon angepasst sind: neue Finale-Zeit nennen.
    let detail = "";
    const gf = live.byMatchId.get("p-gf");
    if (gf && gf.plannedTime && gf.time !== gf.plannedTime) {
      detail = `Alle Zeiten sind bereits angepasst – Finale voraussichtlich um ${gf.time} Uhr (geplant ${gf.plannedTime} Uhr)`;
    }
    return { kind, minutes: m, provisional: !!o.provisional, text, detail };
  }

  // Fertiges, gut sichtbares Badge (HTML) für Admin, Dashboard und Spielplan.
  function renderScheduleStatusBadge(state, opts) {
    const st = getScheduleStatus(state);
    let warn = "";
    if (isFinishedAtPersistenceMissing()) {
      warn = `<div style="margin-top:4px; font-size:0.78em; color:#ffb84d;">⚠ Datenbank-Spalte finished_at fehlt: Zeitplan-Verschiebungen sind auf anderen Geräten nicht sichtbar (supabase-migration-finished-at.sql ausführen).</div>`;
    }
    if (st.kind === "none") return warn ? `<div style="${(opts && opts.style) || ""}">${warn}</div>` : "";
    const color = st.kind === "late" ? "#ff6b6b" : st.kind === "early" ? "#3ddc84" : "#9fb3c8";
    const icon = st.kind === "late" ? "🐢" : st.kind === "early" ? "🚀" : "⏱";
    return `<div style="display:inline-block; ${(opts && opts.style) || ""}">
      <div style="display:inline-block; padding:5px 12px; border-radius:999px; border:1px solid ${color}; color:${color}; font-weight:700; font-size:0.85em;">${icon} ${st.text}</div>
      ${st.detail ? `<div style="font-size:0.72em; opacity:0.7; margin-top:3px;">${st.detail}</div>` : ""}${warn}
    </div>`;
  }

  // ======================================================================
  // HISTORY INDEX
  // ======================================================================
  function buildHistoryIndex(seasons) {
    const history = {
      loaded: false,
      seasons,
      players: new Set(),
      matches: [],
      byPair: new Map(),
      byPlayer: new Map(),
      ringsByPlayer: new Map(),
    };

    for (const t of seasons) {
      const season = t.season;
      const st = Array.isArray(t.standings) ? t.standings : [];
      const champ = st.find((x) => Number(x.rank) === 1);
      const champName = normName(champ && champ.name);
      if (champName) history.ringsByPlayer.set(champName, (history.ringsByPlayer.get(champName) || 0) + 1);

      const teamToPlayer = new Map();
      (t.players || []).forEach((p) => {
        const n = normName(p.name);
        if (!n) return;
        history.players.add(n);
        if (p.team) teamToPlayer.set(p.team, n);
      });

      (t.matches || []).forEach((m) => {
        const homePlayer = teamToPlayer.get(m.homeTeam) || null;
        const awayPlayer = teamToPlayer.get(m.awayTeam) || null;
        if (!homePlayer || !awayPlayer) return;

        const match = {
          season, stage: m.stage, homePlayer, awayPlayer,
          homeTeam: m.homeTeam, awayTeam: m.awayTeam,
          homeScore: m.homeScore, awayScore: m.awayScore,
          total: (m.homeScore ?? 0) + (m.awayScore ?? 0),
          source: "history",
        };
        history.matches.push(match);

        const pk = pairKey(homePlayer, awayPlayer);
        if (!history.byPair.has(pk)) history.byPair.set(pk, []);
        history.byPair.get(pk).push(match);

        for (const pl of [homePlayer, awayPlayer]) {
          if (!history.byPlayer.has(pl)) history.byPlayer.set(pl, []);
          history.byPlayer.get(pl).push(match);
        }
      });
    }

    history.loaded = true;
    return history;
  }

  function getCurrentMatchesNormalized(state) {
    const out = [];
    (state.matches || []).forEach((m) => {
      if (m.s1 === null || m.s2 === null) return;
      const home = state.players[m.p1], away = state.players[m.p2];
      if (!home || !away) return;
      out.push({
        season: Number(state.config.year) || "current", stage: "group",
        homePlayer: home.name, awayPlayer: away.name,
        homeTeam: home.team, awayTeam: away.team,
        homeScore: m.s1, awayScore: m.s2, total: m.s1 + m.s2, source: "current",
      });
    });
    (state.playoffMatches || []).forEach((pm) => {
      if (!pm || !pm.p1 || !pm.p2) return;
      if (pm.p1.id === -1 || pm.p2.id === -1) return;
      if (pm.s1 === null || pm.s2 === null) return;
      out.push({
        season: Number(state.config.year) || "current", stage: "playoff",
        homePlayer: pm.p1.name, awayPlayer: pm.p2.name,
        homeTeam: pm.p1.team, awayTeam: pm.p2.team,
        homeScore: pm.s1, awayScore: pm.s2, total: pm.s1 + pm.s2, source: "current",
      });
    });
    return out;
  }

  // Ermittelt die Paarung mit den meisten gemeinsamen Spielen aller Zeiten
  // (Historie + laufendes Turnier). Für den Announcer-Fakt "größte Rivalität"
  // in der Vorschau (Anforderung: "Biggest Rivalry" ankündigen).
  function computeBiggestRivalry(history, state) {
    const counts = new Map(); // pairKey -> Anzahl Spiele
    (history.byPair || new Map()).forEach((matches, pk) => counts.set(pk, matches.length));
    getCurrentMatchesNormalized(state).forEach((m) => {
      const pk = pairKey(m.homePlayer, m.awayPlayer);
      counts.set(pk, (counts.get(pk) || 0) + 1);
    });
    let bestKey = null, bestCount = 0;
    counts.forEach((count, pk) => { if (count > bestCount) { bestCount = count; bestKey = pk; } });
    if (!bestKey) return null;
    const [a, b] = bestKey.split("|");
    return { pairKey: bestKey, count: bestCount, names: [a, b] };
  }

  // Aktuelle Sieg-/Niederlagenserie eines Spielers im laufenden Turnier
  // (Gruppe + Playoffs zusammen, da getCurrentMatchesNormalized beides
  // liefert). Allgemeiner gehalten als der ähnliche private Helfer in
  // records.js (der ist auf "neuer Rekord" zugeschnitten) - hier geht es um
  // JEDE Serie, nicht nur die turnierweit längste.
  function computeCurrentStreakInfo(state, playerName) {
    const name = normName(playerName);
    const games = getCurrentMatchesNormalized(state).filter(
      (m) => (m.homePlayer === name || m.awayPlayer === name) && m.homeScore != null && m.awayScore != null
    );
    let kind = null, length = 0;
    for (let i = games.length - 1; i >= 0; i--) {
      const m = games[i];
      const scored = m.homePlayer === name ? m.homeScore : m.awayScore;
      const allowed = m.homePlayer === name ? m.awayScore : m.homeScore;
      const k = scored > allowed ? "win" : scored < allowed ? "loss" : "tie";
      if (kind == null) kind = k;
      if (k !== kind) break;
      length++;
    }
    return { kind, length, gamesPlayed: games.length };
  }

  function computeMatchupStats(history, state, playerA, playerB) {
    const A = normName(playerA), B = normName(playerB);
    if (!A || !B) return null;
    const pk = pairKey(A, B);
    const histMatches = history.byPair.get(pk) || [];
    const curMatches = getCurrentMatchesNormalized(state).filter((m) => pairKey(m.homePlayer, m.awayPlayer) === pk);
    const all = [...histMatches, ...curMatches];

    const base = {
      games: all.length, aWins: 0, bWins: 0, aPoints: 0, bPoints: 0, totals: [], lastWinners: [], margins: [],
      playoff: { games: 0, aWins: 0, bWins: 0 },
    };
    const scoreFor = (m, who) => (m.homePlayer === who ? m.homeScore : m.awayPlayer === who ? m.awayScore : 0);

    all.forEach((m) => {
      const aS = scoreFor(m, A), bS = scoreFor(m, B);
      base.aPoints += aS; base.bPoints += bS; base.totals.push(m.total); base.margins.push(Math.abs(aS - bS));
      let winner = null;
      if (aS > bS) { base.aWins++; winner = A; } else if (bS > aS) { base.bWins++; winner = B; }
      base.lastWinners.push(winner);
      if (m.stage === "playoff") {
        base.playoff.games++;
        if (winner === A) base.playoff.aWins++;
        if (winner === B) base.playoff.bWins++;
      }
    });

    const curLastWinners = curMatches.map((m) => {
      const aS = scoreFor(m, A), bS = scoreFor(m, B);
      return aS > bS ? A : bS > aS ? B : null;
    }).filter(Boolean);

    return {
      ...base,
      aPPG: base.games ? base.aPoints / base.games : 0,
      bPPG: base.games ? base.bPoints / base.games : 0,
      curGames: curMatches.length,
      curLastWinners: curLastWinners.slice(-3),
    };
  }

  function getPlayerFacts(history, state, name) {
    const n = normName(name);
    const cur = getCurrentMatchesNormalized(state).filter((m) => m.homePlayer === n || m.awayPlayer === n);
    let curGames = 0, curPts = 0, curAllowed = 0, curWins = 0;
    cur.forEach((m) => {
      if (m.homeScore == null || m.awayScore == null) return;
      curGames++;
      const scored = m.homePlayer === n ? m.homeScore : m.awayScore;
      const allowed = m.homePlayer === n ? m.awayScore : m.homeScore;
      curPts += scored; curAllowed += allowed;
      if (scored > allowed) curWins++;
    });
    const histGames = (history.byPlayer.get(n) || []).length;
    return {
      curGames, curWins, curLosses: Math.max(0, curGames - curWins),
      curPPG: curGames ? curPts / curGames : null,
      curAPG: curGames ? curAllowed / curGames : null,
      histGames, ppgEstimate: getPpgEstimate(history, state, n),
    };
  }

  // "Flavour Facts": datenbasierte, variierte Insights zu einem Matchup.
  // Auffällige Konstellationen werden bevorzugt; erfunden wird nichts.
  //
  // pickFlavourFactsTyped() ist die Quelle der Wahrheit: jeder Kandidat wird
  // HIER, direkt an der Entstehungsstelle, mit seinem Fakt-Typ getaggt
  // (odds/averagePoints/directComparison/playoffFact/form/other - siehe
  // Announcer-Anforderungsdokument). Dadurch muss der Typ später (in
  // announcer.js) nicht mehr per Keyword-Raten aus dem Freitext rekonstruiert
  // werden - das wäre bei jedem neuen/geänderten Textbaustein hier eine
  // stille Fehlerquelle. pickFlavourFacts() bleibt als abwärtskompatibler
  // Wrapper (nur Text, Top 2) für die bestehenden Anzeige-Stellen
  // (admin.html/index.html/music.js) unverändert erhalten.
  function pickFlavourFactsTyped(history, state, homePlayer, awayPlayer) {
    const H = normName(homePlayer), A = normName(awayPlayer);
    if (!H || !A) return [];
    const s = computeMatchupStats(history, state, H, A);
    const h = getPlayerFacts(history, state, H), a = getPlayerFacts(history, state, A);
    const candidates = [];
    const add = (text, score = 1, type = "other") => { if (text) candidates.push({ text, score, type }); };
    const one = (v) => Number(v).toFixed(1);

    if (s && s.games > 0) {
      const leader = s.aWins > s.bWins ? H : s.bWins > s.aWins ? A : null;
      const diff = Math.abs(s.aWins - s.bWins);
      if (leader && diff >= 2) add(`Direktvergleich: ${leader} führt mit ${Math.max(s.aWins, s.bWins)}:${Math.min(s.aWins, s.bWins)} Siegen aus ${s.games} Spielen.`, 8 + diff, "directComparison");
      else if (leader) add(`Direktvergleich: ${leader} liegt mit ${Math.max(s.aWins, s.bWins)}:${Math.min(s.aWins, s.bWins)} Siegen aus ${s.games} Spielen knapp vorne.`, 4, "directComparison");
      else add(`Direktvergleich: ${H} und ${A} sind mit ${s.aWins}:${s.bWins} aus ${s.games} Spielen exakt gleichauf.`, 5, "directComparison");

      // Rivalitäts-Barometer (gleiche Formel wie im Studio): Duelle, Ausgeglichenheit, knappe Spiele, Playoffs
      if (s.games >= 3) {
        const close = s.margins.filter((d) => d <= 7).length;
        const riv = Math.round(Math.min(s.games, 10) * 3 + 30 * (1 - Math.abs(s.aWins - s.bWins) / s.games) + 25 * (close / s.games) + Math.min(s.playoff.games, 3) * 5);
        if (riv >= 75) add(`Achtung, Erzfeinde-Alarm: ${H} gegen ${A} gab es schon ${s.games}-mal, ${close} davon waren knapp. Das Rivalitäts-Barometer steht bei ${riv} von 100.`, 12, "rivalry");
        else if (riv >= 55) {
          const lead = s.aWins === s.bWins ? `ausgeglichen mit ${s.aWins}:${s.bWins}` : `${s.aWins > s.bWins ? H : A} führt ${Math.max(s.aWins, s.bWins)}:${Math.min(s.aWins, s.bWins)}`;
          add(`Das Rivalitäts-Barometer zeigt ${riv} von 100: ${s.games} Duelle, ${lead} – das ist brisant.`, 9, "rivalry");
        }
      }
      // Serie im direkten Vergleich über ALLE Turniere hinweg (ab 2 Siegen in Folge)
      const lw = (s.lastWinners || []).filter(Boolean);
      if (lw.length >= 2) {
        const recent = lw[lw.length - 1];
        const streak = lw.slice().reverse().findIndex(x => x !== recent);
        const n = streak < 0 ? lw.length : streak;
        if (n >= 2) add(`${recent} hat die letzten ${n} direkten Duelle gewonnen.`, 6 + n, "directComparison");
      }
      if (s.playoff.games >= 2) {
        if (s.playoff.aWins !== s.playoff.bWins) {
          const leaderP = s.playoff.aWins > s.playoff.bWins ? H : A;
          add(`In den Playoffs liegt ${leaderP} im direkten Vergleich vorne: ${s.playoff.aWins}:${s.playoff.bWins}.`, 8, "playoffFact");
        } else add(`In den Playoffs ist das Duell ausgeglichen: ${s.playoff.aWins}:${s.playoff.bWins}.`, 6, "playoffFact");
      }
      const avgTotal = s.totals.length ? s.totals.reduce((x,y) => x+y, 0) / s.totals.length : 0;
      // gerundet: "rund 59" statt "neunundfünfzig Komma drei"; erst ab 2 Duellen
      if (s.totals.length >= 2) {
        if (avgTotal >= 45) add(`In diesem Duell fallen im Schnitt ${one(avgTotal)} Gesamtpunkte — offensiv ist hier meist einiges los.`, 7, "averagePoints");
        else if (avgTotal <= 38 && avgTotal > 0) add(`Die bisherigen Duelle waren eher zäh: im Schnitt ${one(avgTotal)} Gesamtpunkte.`, 7, "averagePoints");
        else if (avgTotal > 0) add(`Die bisherigen Duelle liegen bei durchschnittlich ${one(avgTotal)} Gesamtpunkten.`, 3, "averagePoints");
      }
      const gap = Math.abs(s.aPPG - s.bPPG);
      if (gap >= 4 && s.games >= 2) {
        const scorer = s.aPPG > s.bPPG ? H : A, other = scorer === H ? A : H;
        add(`${scorer} kommt im direkten Vergleich auf ${one(Math.max(s.aPPG, s.bPPG))} Punkte pro Spiel und damit ${one(gap)} mehr als ${other}.`, 7, "averagePoints");
      }
    }

    const addForm = (name, f) => {
      if (f.curGames < 2) return;
      const wr = f.curWins / f.curGames;
      if (wr >= .75) add(`${name} ist im Turnier stark unterwegs: ${f.curWins}:${f.curLosses}.`, 8, "form");
      else if (wr <= .25) add(`${name} sucht im Turnier noch den Rhythmus: ${f.curWins}:${f.curLosses}.`, 7, "form");
      if (f.curAPG != null && f.curAPG <= 18) add(`${name} verteidigt bisher stark und lässt im Schnitt nur ${one(f.curAPG)} Punkte zu.`, 8, "form");
      else if (f.curPPG != null && f.curPPG >= 28) add(`${name} liefert offensiv ab und kommt auf ${one(f.curPPG)} Punkte pro Spiel.`, 7, "form");
    };
    addForm(H, h); addForm(A, a);

    const current = getCurrentMatchesNormalized(state);
    const streakOf = (name) => {
      const games = current.filter(m => (m.homePlayer === name || m.awayPlayer === name) && m.homeScore != null && m.awayScore != null);
      let kind = null, n = 0;
      for (let i = games.length - 1; i >= 0; i--) {
        const m = games[i], scored = m.homePlayer === name ? m.homeScore : m.awayScore, allowed = m.homePlayer === name ? m.awayScore : m.homeScore;
        const k = scored > allowed ? 'Sieg' : scored < allowed ? 'Niederlage' : 'Unentschieden';
        if (kind == null) kind = k; if (k !== kind) break; n++;
      }
      return { kind, n };
    };
    [H, A].forEach(name => {
      const st = streakOf(name);
      if (st.n >= 2 && st.kind === 'Sieg') add(`${name} kommt mit ${st.n} Siegen in Folge in dieses Spiel.`, 11 + st.n, "form");
      if (st.n >= 2 && st.kind === 'Niederlage') add(`${name} hat zuletzt ${st.n} Spiele in Folge verloren.`, 10 + st.n, "form");
    });

    try {
      const odds = computeOddsForMatch(history, state, H, A);
      const fav = odds.pHome >= odds.pAway ? H : A, favProb = Math.max(odds.pHome, odds.pAway);
      if (s && s.games >= 2) {
        const h2h = fav === H ? s.aWins / s.games : s.bWins / s.games;
        if (h2h <= .35 && favProb >= .58) add(`Spannender Widerspruch: ${fav} ist laut Modell Favorit, hat im direkten Vergleich aber nur ${Math.round(h2h * 100)}% der Spiele gewonnen.`, 12, "other");
        else if (h2h >= .65 && favProb < .55) add(`Die Statistik spricht klar für ${fav}: ${Math.round(h2h * 100)}% Siege im direkten Vergleich, obwohl die Quote kaum einen Favoriten ausmacht.`, 11, "other");
      }
    } catch (e) {}

    if (!candidates.length) {
      if (h.curGames > 0) add(`${H} im Turnier: ${h.curWins}:${h.curLosses}, im Schnitt ${one(h.curPPG)} Punkte.`, 2, "form");
      if (a.curGames > 0) add(`${A} im Turnier: ${a.curWins}:${a.curLosses}, im Schnitt ${one(a.curPPG)} Punkte.`, 2, "form");
      if (!candidates.length && history.loaded) add("Erstes Duell der beiden — keine gemeinsame Historie vorhanden.", 1, "other");
    }
    return candidates.map(x => ({...x, tie: Math.random()})).sort((a,b) => b.score-a.score || b.tie-a.tie).map(({tie, ...x}) => x);
  }

  // Abwärtskompatibler Wrapper: nur Text, wie bisher auf max. 2 Einträge
  // begrenzt. Wird weiterhin von admin.html/index.html/music.js für die
  // sichtbaren Insight-Badges genutzt - deren Verhalten/Formatierung ändert
  // sich durch die Typisierung oben nicht.
  function pickFlavourFacts(history, state, homePlayer, awayPlayer) {
    return pickFlavourFactsTyped(history, state, homePlayer, awayPlayer)
      .slice(0, 2)
      .map(x => x.text);
  }

  // Ergebnis-Impacts für das GERADE ABGESCHLOSSENE Spiel (Kommentator-Rolle).
  // Bewusst getrennt von pickFlavourFacts/pickFlavourFactsTyped, die sich nur
  // auf das KOMMENDE Spiel beziehen (Moderator-Rolle) - siehe Anforderung 1.
  //
  // prevSeeds (optional): Map<Name, Platzierung> VOR diesem Spiel, z.B. aus
  // MB.getLiveSeeds(state), das der Aufrufer VOR dem Score-Commit einmal
  // eingefroren haben muss (die Tabelle in `state` ist zu diesem Zeitpunkt
  // bereits mit dem neuen Ergebnis aktualisiert). Ohne prevSeeds wird weder
  // tableImpact noch die Gruppenphase-eliminationImpact geliefert (lieber
  // kein Fakt als ein geratener).
  //
  // ctx.matchKind ("group"|"playoff") + ctx.matchId (z.B. "lb1") sagen, ob es
  // gerade ein Gruppen- oder ein Playoff-Spiel war. Wichtig, weil "Playoff-
  // Chancen verpasst" (Gruppenphase) und "raus aus dem Turnier" (K.o. in den
  // Playoffs) zwei völlig verschiedene Aussagen sind.
  //
  // Priorität: eliminationImpact > tableImpact > titleImpact. Playoff-Feld
  // ist in diesem Turnierformat immer 8 Plätze groß (siehe renderTable()-
  // Markierung "row-eliminated" für 9/10 Spieler); erst wenn die Gruppenphase
  // komplett durch ist, gilt ein Platz außerhalb der Top 8 als endgültig
  // verpasst - vorher könnten weitere Gruppenspiele die Reihenfolge noch
  // drehen, und "ausgeschieden" wäre verfrüht.
  const PLAYOFF_SPOTS = 8;

  // Echte K.o.-Spiele im Doppel-Elimination-Bracket (siehe initPlayoffs() /
  // elimOrder in admin.html): wer hier verliert, ist raus aus dem Turnier.
  // ub1-ub4 (Wildcard) und us1/us2 (Upper Semi) sind KEINE K.o.-Spiele - der
  // Verlierer rutscht dort nur ins Lower Bracket und spielt weiter. "gf"
  // (Finale) und "tb" (Platzierungsspiel) haben eigene Ansagen/Artikel
  // andernorts in der App und werden hier bewusst nicht mit "ausgeschieden"
  // kommentiert.
  const PLAYOFF_ELIMINATION_MATCH_IDS = new Set(["lb1", "lb2", "lb3", "lb4", "ls", "lf"]);

  function getAnnouncerResultImpacts(history, state, winnerName, loserName, prevSeeds, ctx = {}) {
    const { matchKind, matchId } = ctx;
    const impacts = [];
    const nowSeeds = (prevSeeds && prevSeeds.size) ? getLiveSeeds(state) : null;

    if (matchKind === "playoff") {
      if (matchId && PLAYOFF_ELIMINATION_MATCH_IDS.has(matchId)) {
        impacts.push({ type: "eliminationImpact", text: `Damit ist ${loserName} raus aus dem Turnier.` });
      }
    } else {
      if (nowSeeds && (state.players || []).length > PLAYOFF_SPOTS && isGroupPhaseComplete(state)) {
        const prevL = prevSeeds.get(loserName), nowL = nowSeeds.get(loserName);
        if (prevL != null && nowL != null && nowL > PLAYOFF_SPOTS && prevL <= PLAYOFF_SPOTS) {
          impacts.push({ type: "eliminationImpact", text: `Damit ist ${loserName} aus dem Rennen um die Playoffs.` });
        }
      }

      if (nowSeeds) {
        const prevW = prevSeeds.get(winnerName), prevL = prevSeeds.get(loserName);
        const nowW = nowSeeds.get(winnerName), nowL = nowSeeds.get(loserName);
        if (prevW != null && prevL != null && nowW != null && nowL != null && prevW > prevL && nowW < nowL) {
          impacts.push({ type: "tableImpact", text: `Damit zieht ${winnerName} in der Tabelle an ${loserName} vorbei.` });
        }
      }
    }

    // Makellose Bilanz (Sieger seit Turnierbeginn ungeschlagen, ab 5 Siegen)
    // bzw. Niederlagenserie (Verlierer, ab 3 Niederlagen in Folge) - nur
    // eins von beiden, und nur wenn noch kein härterer Impact feststeht.
    if (!impacts.length) {
      try {
        const winnerStreak = computeCurrentStreakInfo(state, winnerName);
        if (winnerStreak.kind === "win" && winnerStreak.length === winnerStreak.gamesPlayed && winnerStreak.gamesPlayed >= 5) {
          impacts.push({ type: "perfectRecord", text: `${winnerName} bleibt mit ${winnerStreak.gamesPlayed}:0 weiterhin makellos.` });
        }
      } catch (e) {}
    }
    if (!impacts.length) {
      try {
        const loserStreak = computeCurrentStreakInfo(state, loserName);
        if (loserStreak.kind === "loss" && loserStreak.length >= 3) {
          impacts.push({ type: "losingStreak", text: `${loserName} kassiert damit die ${loserStreak.length}. Niederlage in Folge.` });
        }
      } catch (e) {}
    }

    // Titelchancen sind fast immer irgendeine Zahl > 0 - würden sonst JEDES
    // Mal als Fakt gewinnen und den Direktvergleich-Fallback nie zum Zug
    // kommen lassen. Deshalb nur mit 50% Wahrscheinlichkeit als Kandidat
    // aufnehmen, wenn kein "härterer" Impact (Ausscheiden/Tabelle) vorliegt.
    if (!impacts.length) {
      try {
        const titleOdds = computeTitleOdds(history, state);
        const pct = titleOdds[loserName];
        if (pct != null && Math.random() < 0.5) {
          impacts.push({ type: "titleImpact", text: `Damit liegen die Titelchancen von ${loserName} jetzt bei ${Math.round(pct)} Prozent.` });
        }
      } catch (e) {}
    }

    return impacts;
  }

  function normalCdf(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989423 * Math.exp((-x * x) / 2);
    let p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    if (x > 0) p = 1 - p;
    return p;
  }

  function getPpgEstimate(history, state, player) {
    const matches = [...(history.byPlayer.get(player) || []), ...getCurrentMatchesNormalized(state).filter((m) => m.homePlayer === player || m.awayPlayer === player)];
    let pts = 0, g = 0;
    matches.forEach((m) => {
      const s = m.homePlayer === player ? m.homeScore : m.awayScore;
      if (s == null) return;
      pts += s; g++;
    });
    if (!g) return 21;
    const raw = pts / g;
    const w = Math.min(0.7, g / 20);
    return raw * w + 21 * (1 - w);
  }

  // FIX: computeEloMap/moneylineFromProb/decimalOdds fehlten komplett im
  // Dedupe-Umzug nach shared.js (wurden hier aufgerufen und im MB-Export
  // gelistet, aber nirgends mehr definiert). Dadurch warf die
  // `global.MB = {...}`-Zuweisung am Dateiende ein "computeEloMap is not
  // defined" (ReferenceError) — shared.js brach VOR dem Export ab, `window.MB`
  // blieb also unvollständig (nur das, was records.js/tipp.js/blog.js/
  // announcer.js/music.js separat draufsetzen), und jeder MB.*-Aufruf aus
  // shared.js selbst — inkl. fetchCloudState — fehlte dadurch komplett.
  function computeEloMap(history, state) {
    const K = 24;
    const elo = new Map();
    const getElo = (name) => (elo.has(name) ? elo.get(name) : 1500);

    const seen = new Set();
    const allMatches = [];
    (history.byPlayer || new Map()).forEach((matches) => {
      matches.forEach((m) => {
        if (seen.has(m)) return;
        seen.add(m);
        allMatches.push(m);
      });
    });
    allMatches.sort((a, b) => (a.season || 0) - (b.season || 0));
    allMatches.push(...getCurrentMatchesNormalized(state));

    allMatches.forEach((m) => {
      if (m.homeScore == null || m.awayScore == null) return;
      const h = m.homePlayer, a = m.awayPlayer;
      if (!h || !a) return;
      const Eh = getElo(h), Ea = getElo(a);
      const expH = 1 / (1 + Math.pow(10, (Ea - Eh) / 400));
      const resH = m.homeScore > m.awayScore ? 1 : m.homeScore < m.awayScore ? 0 : 0.5;
      elo.set(h, Eh + K * (resH - expH));
      elo.set(a, Ea + K * ((1 - resH) - (1 - expH)));
    });

    (state.players || []).forEach((p) => { if (!elo.has(p.name)) elo.set(p.name, 1500); });
    return elo;
  }

  function moneylineFromProb(p) {
    p = Math.min(0.99, Math.max(0.01, p));
    return p >= 0.5 ? Math.round((-100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p);
  }

  function decimalOdds(p) {
    p = Math.min(0.99, Math.max(0.01, p));
    return Math.round((1 / p) * 100) / 100;
  }

  function computeOddsForMatch(history, state, homePlayer, awayPlayer) {
    const elo = computeEloMap(history, state);
    const Eh = elo.get(homePlayer) ?? 1500;
    const Ea = elo.get(awayPlayer) ?? 1500;
    const homeAdv = 35;
    const pHome = 1 / (1 + Math.pow(10, (Ea - (Eh + homeAdv)) / 400));
    const pAway = 1 - pHome;
    const mlHome = moneylineFromProb(pHome), mlAway = moneylineFromProb(pAway);
    const ppgH = getPpgEstimate(history, state, homePlayer);
    const ppgA = getPpgEstimate(history, state, awayPlayer);
    const mu = ppgH + ppgA;
    const sigma = 13;
    const line = Math.round(mu * 2) / 2;
    const pOver = 1 - normalCdf((line - mu) / sigma);
    return { pHome, pAway, mlHome, mlAway, ouLine: line, pOver, pUnder: 1 - pOver, muTotal: mu };
  }

  function getLiveSeeds(state) {
    const players = [...state.players];
    players.sort((a, b) => {
      if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
      const h2h = (state.matches || []).find((m) => ((m.p1 === a.id && m.p2 === b.id) || (m.p1 === b.id && m.p2 === a.id)) && m.s1 !== null && m.s2 !== null);
      if (h2h) {
        const aS = h2h.p1 === a.id ? h2h.s1 : h2h.s2, bS = h2h.p1 === b.id ? h2h.s1 : h2h.s2;
        if (aS !== bS) return bS - aS;
      }
      return (b.diff || 0) - (a.diff || 0);
    });
    const seedByName = new Map();
    players.forEach((p, i) => seedByName.set(p.name, i + 1));
    return seedByName;
  }

  // ======================================================================
  // TEAM-RATINGS (jetzt editierbar über Supabase, statt hartkodiert)
  // -------------------------------------------------------------------------
  // `maddenRatings` (oben) dient nur noch als Startwert/Fallback (Baseline
  // 85 für nicht gepflegte Teams/Jahre). Die tatsächlich genutzten Werte
  // liegen in der Tabelle `team_ratings` und werden hier gecacht.
  // ======================================================================
  let _teamRatingsCache = {}; // Jahr (string) -> { TEAM: ovr }

  async function loadTeamRatings(year) {
    const key = String(year);
    const fallback = maddenRatings[key] || {};
    const sb = getSupabaseClient();
    if (!sb) { _teamRatingsCache[key] = fallback; return fallback; }
    try {
      const { data, error } = await sb.from("team_ratings").select("team,ovr").eq("year", Number(year));
      if (error) throw error;
      const merged = { ...fallback };
      (data || []).forEach((r) => { merged[r.team] = r.ovr; });
      _teamRatingsCache[key] = merged;
      return merged;
    } catch (e) {
      console.warn("Team-Ratings laden fehlgeschlagen:", e);
      _teamRatingsCache[key] = fallback;
      return fallback;
    }
  }

  function getTeamRatingsSync(year) {
    const key = String(year);
    return _teamRatingsCache[key] || maddenRatings[key] || {};
  }

  async function saveTeamRatings(year, ratingsMap) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");
    const rows = Object.entries(ratingsMap).map(([team, ovr]) => ({ year: Number(year), team, ovr: Number(ovr) }));
    if (!rows.length) return;
    const { error } = await sb.from("team_ratings").upsert(rows, { onConflict: "year,team" });
    if (error) throw error;
    _teamRatingsCache[String(year)] = { ...ratingsMap };
  }

  function seedFactor(seed, n) {
    if (!seed || !n || n < 2) return 1.0;
    const t = (n - seed) / (n - 1);
    return 0.75 + 0.5 * t;
  }
  function teamOVRFactor(state, player) {
    const year = state.config.year || "2026";
    const ratings = getTeamRatingsSync(year);
    const ovr = ratings[player.team] ?? 85;
    return 1 + (ovr - 85) * 0.015;
  }
  function formFactor(player) {
    const played = player.played || 0;
    if (played === 0) return 1.0;
    const winRate = (player.wins || 0) / played;
    const diffPerGame = (player.diff || 0) / played;
    const wr = 0.85 + 0.3 * winRate;
    const df = Math.max(0.85, Math.min(1.15, 1 + diffPerGame * 0.01));
    return wr * df;
  }
  function isInUpperBracket(state, name) {
    return (state.playoffMatches || []).some((m) => m.id && m.id.startsWith("u") && (m.p1?.name === name || m.p2?.name === name) && m.s1 === null);
  }
  function isInLowerBracket(state, name) {
    return (state.playoffMatches || []).some((m) => m.id && (m.id.startsWith("l") || m.id === "ls" || m.id === "lf") && (m.p1?.name === name || m.p2?.name === name) && m.s1 === null);
  }

  function computeTitleOdds(history, state) {
    const elo = computeEloMap(history, state);
    const seedByName = getLiveSeeds(state);
    const n = state.players.length;
    const playoffsStarted = (state.playoffMatches || []).length > 0;
    const weights = {};
    let sum = 0;
    state.players.forEach((p) => {
      const name = p.name;
      let w = Math.max(100, elo.get(name) || 1500);
      const stillAlive = !playoffsStarted || (state.playoffMatches || []).some((m) => (m.p1?.name === name || m.p2?.name === name) && m.s1 === null);
      if (!stillAlive) w *= 0.01;
      const seed = seedByName.get(name) || Math.ceil(n / 2);
      w *= seedFactor(seed, n);
      w *= formFactor(p);
      w *= teamOVRFactor(state, p);
      if (isInUpperBracket(state, name)) w *= 1.2;
      if (isInLowerBracket(state, name)) w *= 0.85;
      weights[name] = w; sum += w;
    });
    const odds = {};
    state.players.forEach((p) => { odds[p.name] = sum ? (weights[p.name] / sum) * 100 : 0; });
    return odds;
  }

  // ======================================================================
  // RANKING-ENGINE  (angepasste Punkteregeln)
  //   - Turniersieger bekommt +100 Punkte Bonus
  //   - Toilet-Bowl-Sieger übernimmt die Punkte des vorletzten Platzes
  //     und belegt selbst den letzten Platz (TB-Verlierer rutscht dafür hoch)
  // ======================================================================
  function computeBaseRanking(state) {
    const n = state.players.length;
    const seedByName = getGroupSeedsFinal(state);
    const stages = [];

    if (isGroupPhaseComplete(state)) {
      const sortedBySeed = [...state.players].sort((a, b) => (seedByName.get(a.name) || 999) - (seedByName.get(b.name) || 999));
      if (n === 9) {
        const cut = sortedBySeed[8];
        if (cut) stages.push({ stage: 0, label: "Group Cut", names: [cut.name] });
      }
      if (n === 10) {
        const names = [sortedBySeed[8]?.name, sortedBySeed[9]?.name].filter(Boolean);
        if (names.length) stages.push({ stage: 0, label: "Group Cut", names });
      }
    }

    const lb1 = getPlayoffMatch(state, "lb1"), lb2 = getPlayoffMatch(state, "lb2");
    const lb3 = getPlayoffMatch(state, "lb3"), lb4 = getPlayoffMatch(state, "lb4");
    const ls = getPlayoffMatch(state, "ls"), lf = getPlayoffMatch(state, "lf"), gf = getPlayoffMatch(state, "gf");

    const elimR1 = [loserOf(lb1)?.name, loserOf(lb2)?.name].filter(Boolean);
    if (elimR1.length) stages.push({ stage: 1, label: "Elim R1", names: elimR1 });
    const elimR2 = [loserOf(lb3)?.name, loserOf(lb4)?.name].filter(Boolean);
    if (elimR2.length) stages.push({ stage: 2, label: "Elim R2", names: elimR2 });
    const elimSemi = loserOf(ls)?.name;
    if (elimSemi) stages.push({ stage: 3, label: "Elim Semi", names: [elimSemi] });
    const elimFinal = loserOf(lf)?.name;
    if (elimFinal) stages.push({ stage: 4, label: "Elim Final", names: [elimFinal] });
    const champ = winnerOf(gf)?.name, runner = loserOf(gf)?.name;
    if (runner) stages.push({ stage: 5, label: "Runner-Up", names: [runner] });
    if (champ) stages.push({ stage: 6, label: "Champion", names: [champ] });

    const seen = new Set(stages.flatMap((s) => s.names));
    state.players.forEach((p) => { if (!seen.has(p.name)) seen.add(p.name); });

    const ordered = [];
    const stageDesc = [...stages].sort((a, b) => b.stage - a.stage);
    stageDesc.forEach((s) => {
      const sortedNames = [...s.names].sort((na, nb) => (seedByName.get(na) || 999) - (seedByName.get(nb) || 999));
      sortedNames.forEach((name) => ordered.push({ name, seed: seedByName.get(name) || null, out: s.label }));
    });

    const missing = state.players.map((p) => p.name).filter((nm) => !ordered.some((x) => x.name === nm))
      .sort((a, b) => (seedByName.get(a) || 999) - (seedByName.get(b) || 999));
    missing.forEach((name) => ordered.push({ name, seed: seedByName.get(name) || null, out: "TBD" }));

    const pointsByName = new Map();
    ordered.forEach((row, idx) => {
      const rank = idx + 1;
      let pts = (n - rank + 1) * 100;
      if (rank === 1 && champ) pts += 100; // Bugfix/Feature: Sieger +100P
      pointsByName.set(row.name, pts);
      row.rank = rank;
      row.points = pts;
    });

    return { ordered, pointsByName };
  }

  function getGroupSeedsFinal(state) {
    const players = [...state.players];
    players.sort((a, b) => {
      if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
      const h2h = (state.matches || []).find((m) => ((m.p1 === a.id && m.p2 === b.id) || (m.p1 === b.id && m.p2 === a.id)) && m.s1 !== null && m.s2 !== null);
      if (h2h) {
        const aS = h2h.p1 === a.id ? h2h.s1 : h2h.s2, bS = h2h.p1 === b.id ? h2h.s1 : h2h.s2;
        if (aS !== bS) return bS - aS;
      }
      return (b.diff || 0) - (a.diff || 0);
    });
    const seedByName = new Map();
    players.forEach((p, i) => seedByName.set(p.name, i + 1));
    return seedByName;
  }

  // Toilet-Bowl-Override: Sieger übernimmt Punkte des vorletzten Platzes und
  // belegt den letzten Platz. Der TB-Verlierer übernimmt dafür die alte
  // Position des TB-Siegers (rutscht entsprechend nach oben).
  function applyToiletBowlOverride(state, base) {
    const tb = getPlayoffMatch(state, "tb");
    if (!tb || tb.s1 === null || tb.s2 === null) return base;
    const tbWinner = winnerOf(tb)?.name, tbLoser = loserOf(tb)?.name;
    if (!tbWinner || !tbLoser) return base;

    const n = state.players.length;
    const rest = base.ordered.filter((r) => r.name !== tbWinner && r.name !== tbLoser);
    const loserRow = base.ordered.find((r) => r.name === tbLoser);
    const winnerRow = base.ordered.find((r) => r.name === tbWinner);
    if (!loserRow || !winnerRow) return base;

    // vorletzter Platz der (rest+loser)-Reihenfolge bevor der Winner ans Ende rutscht
    const preliminary = [...rest, loserRow];
    const secondToLast = preliminary[preliminary.length - 2] || preliminary[preliminary.length - 1];
    const secondToLastPoints = secondToLast ? secondToLast.points : winnerRow.points;

    // Punkte übernehmen (Feature: "Toilet Bowl Sieger übernimmt Punkte vom vorletzten Platz")
    const pointsByName = new Map(base.pointsByName);
    pointsByName.set(tbWinner, secondToLastPoints);
    winnerRow.points = secondToLastPoints;

    const newOrdered = [...rest, loserRow, winnerRow];
    newOrdered.forEach((row, idx) => { row.displayRank = idx + 1; });

    if (newOrdered[newOrdered.length - 1]?.name !== tbWinner) {
      const lastIdx = newOrdered.length - 1;
      const wIdx = newOrdered.findIndex((r) => r.name === tbWinner);
      if (wIdx >= 0) [newOrdered[wIdx], newOrdered[lastIdx]] = [newOrdered[lastIdx], newOrdered[wIdx]];
    }

    return { ...base, ordered: newOrdered, pointsByName, tbWinner, tbLoser };
  }

  function computeFinalRanking(state) {
    const base = computeBaseRanking(state);
    return applyToiletBowlOverride(state, base);
  }

  // ======================================================================
  // WETTBÜRO-ENGINE
  // ======================================================================
  // Wird nur noch für den PIN-Login (Spieler-Identität) im Tippspiel
  // gebraucht. `balance`/`bets`/`settledRounds` sind Altlasten aus dem
  // früheren Kapital-Wettbüro und werden nicht mehr ausgewertet.
  function ensureWettbuero(state) {
    if (!state.wettbuero) {
      state.wettbuero = { accounts: {} }; // name -> { pin } — balance/bets sind Altlasten, nicht mehr genutzt
    }
    (state.players || []).forEach((p) => {
      if (!state.wettbuero.accounts[p.name]) {
        state.wettbuero.accounts[p.name] = { pin: null, balance: 0 };
      }
    });
    return state.wettbuero;
  }

  // ======================================================================
  // APP-CONFIG (generische Key-Value-Ablage in Supabase für geräteübergreifende
  // Einstellungen — Tabelle: app_config(key text primary key, value text).
  // Start: Admin-Passwort-Hash; später auch Ziel für Regeln/Settings aus
  // admin.html, die aktuell noch pro Browser in localStorage liegen.
  // ======================================================================
  async function getAppConfig(key) {
    const sb = getSupabaseClient();
    if (!sb) return null;
    try {
      const { data, error } = await sb.from("app_config").select("value").eq("key", key).maybeSingle();
      if (error) throw error;
      return data ? data.value : null;
    } catch (e) {
      console.warn("app_config laden fehlgeschlagen (" + key + "):", e);
      return null;
    }
  }

  async function setAppConfig(key, value) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");
    const { error } = await sb.from("app_config").upsert({ key, value }, { onConflict: "key" });
    if (error) throw error;
  }

  // ======================================================================
  // RING-ANSAGER: Klassifiziert Spieler für die dramatische Vorstellung vor
  // dem Draft (Champion / Rekordhalter / Contender / Toilet-Bowl / Rookie).
  // Ein Satz = ein Baustein, Priorität von oben nach unten (siehe announcer.js
  // buildRingIntroLine). Alles rein aus history (Supabase-Saisons) berechnet.
  // ======================================================================
  function computeRingIntroBadges(history, names) {
    const cleanNames = (names || []).map((n) => normName(n)).filter(Boolean);
    const seasons = [...((history && history.seasons) || [])].sort((a, b) => (b.season || 0) - (a.season || 0));
    const lastSeason = seasons[0] || null;
    const lastStandings = (lastSeason && Array.isArray(lastSeason.standings)) ? lastSeason.standings : [];
    const lastMaxRank = lastStandings.length;
    const lastByName = new Map(lastStandings.map((s) => [normName(s.name).toLowerCase(), s]));

    // Titel & Finalteilnahmen ohne Titel, über die komplette Historie
    const titleCounts = new Map();
    const finalsNoTitleCounts = new Map();
    seasons.forEach((s) => {
      const st = Array.isArray(s.standings) ? s.standings : [];
      const champ = st.find((x) => Number(x.rank) === 1);
      const runnerUp = st.find((x) => Number(x.rank) === 2);
      if (champ) {
        const key = normName(champ.name).toLowerCase();
        titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
      }
      if (runnerUp) {
        const key = normName(runnerUp.name).toLowerCase();
        finalsNoTitleCounts.set(key, (finalsNoTitleCounts.get(key) || 0) + 1);
      }
    });
    titleCounts.forEach((_, key) => finalsNoTitleCounts.delete(key)); // wer je Titel hatte, ist kein "ewiger Zweiter" mehr

    const maxTitles = titleCounts.size ? Math.max(...titleCounts.values()) : 0;
    const soleRecordHolders = new Set();
    if (maxTitles > 1) {
      const leaders = [...titleCounts.entries()].filter(([, c]) => c === maxTitles).map(([k]) => k);
      if (leaders.length === 1) soleRecordHolders.add(leaders[0]);
    }

    // Allzeit-Highscore (aus den geflatteten Matches aller Saisons)
    let bestScore = -1, bestScoreHolder = null;
    (history.matches || []).forEach((m) => {
      if (typeof m.homeScore === "number" && m.homeScore > bestScore) { bestScore = m.homeScore; bestScoreHolder = normName(m.homePlayer).toLowerCase(); }
      if (typeof m.awayScore === "number" && m.awayScore > bestScore) { bestScore = m.awayScore; bestScoreHolder = normName(m.awayPlayer).toLowerCase(); }
    });

    const seasonsPlayedCount = new Map();
    seasons.forEach((s) => (s.players || []).forEach((p) => {
      const key = normName(p.name).toLowerCase();
      seasonsPlayedCount.set(key, (seasonsPlayedCount.get(key) || 0) + 1);
    }));

    const out = new Map();
    cleanNames.forEach((name) => {
      const key = name.toLowerCase();
      const lastRow = lastByName.get(key);
      out.set(key, {
        name,
        isRookie: !seasonsPlayedCount.has(key),
        seasonsPlayed: seasonsPlayedCount.get(key) || 0,
        isDefendingChampion: !!(lastRow && Number(lastRow.rank) === 1),
        titles: titleCounts.get(key) || 0,
        isSoleRecordChampion: soleRecordHolders.has(key),
        isAllTimeHighScoreHolder: bestScore > 0 && bestScoreHolder === key,
        allTimeHighScore: bestScore,
        isRunnerUpLastSeason: !!(lastRow && Number(lastRow.rank) === 2),
        finalsWithoutTitleCount: finalsNoTitleCounts.get(key) || 0,
        isToiletBowlLastSeason: !!(lastRow && lastMaxRank > 0 && Number(lastRow.rank) === lastMaxRank),
        lastSeasonYear: lastSeason ? lastSeason.season : null,
      });
    });
    return out;
  }

  // Wie oft hat ein Team (per Team-ID) in der Historie schon den Titel
  // geholt, und mit wem zuletzt — für den Team-Pick-Kommentar der beiden
  // Kommentatoren nach der Team-Wahl im Draft.
  function computeTeamTitleHistory(history) {
    const seasons = [...((history && history.seasons) || [])].sort((a, b) => (a.season || 0) - (b.season || 0));
    const out = new Map(); // teamId -> { count, lastWinnerName, lastSeason }
    seasons.forEach((s) => {
      const st = Array.isArray(s.standings) ? s.standings : [];
      const champ = st.find((x) => Number(x.rank) === 1);
      if (!champ) return;
      const champPlayer = (s.players || []).find((p) => normName(p.name).toLowerCase() === normName(champ.name).toLowerCase());
      if (!champPlayer || champPlayer.team == null) return;
      const entry = out.get(champPlayer.team) || { count: 0, lastWinnerName: null, lastSeason: null };
      entry.count += 1;
      entry.lastWinnerName = champ.name;
      entry.lastSeason = s.season;
      out.set(champPlayer.team, entry);
    });
    return out;
  }


  // ======================================================================
  // MADDEN-KADER (Team-OVR + Spieler + IR) — Import aus seasons.html,
  // Anzeige im Draft. Daten liegen in `madden_rosters` (Supabase), der Abruf
  // der Fremdseiten läuft über die Edge Function `madden-fetch`.
  // ======================================================================
  const TEAM_SLUGS_MR = {ARI:'arizona-cardinals',ATL:'atlanta-falcons',BAL:'baltimore-ravens',BUF:'buffalo-bills',CAR:'carolina-panthers',CHI:'chicago-bears',CIN:'cincinnati-bengals',CLE:'cleveland-browns',DAL:'dallas-cowboys',DEN:'denver-broncos',DET:'detroit-lions',GB:'green-bay-packers',HOU:'houston-texans',IND:'indianapolis-colts',JAX:'jacksonville-jaguars',KC:'kansas-city-chiefs',LV:'las-vegas-raiders',LAC:'los-angeles-chargers',LAR:'los-angeles-rams',MIA:'miami-dolphins',MIN:'minnesota-vikings',NE:'new-england-patriots',NO:'new-orleans-saints',NYG:'new-york-giants',NYJ:'new-york-jets',PHI:'philadelphia-eagles',PIT:'pittsburgh-steelers',SF:'san-francisco-49ers',SEA:'seattle-seahawks',TB:'tampa-bay-buccaneers',TEN:'tennessee-titans',WAS:'washington-commanders'};

  // ---------------------------------------------------------------------------
  // Browser-seitiger Parser für eine maddenratings.com-Teamseite (DOM-basiert).
  // WICHTIG: bewusst komplett eigenständig (keine Verweise nach außen), weil der
  // Funktionstext per toString() in das Sammel-Skript für die Browser-Konsole kopiert wird.
  // ---------------------------------------------------------------------------
  function parseTeamHtmlDom(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
    // Text mit Leerzeichen zwischen den Elementen (textContent klebt "90" und die Änderungszahl "1" sonst zu "901" zusammen)
    const spaced = (n) => n.nodeType === 3 ? n.nodeValue : Array.prototype.map.call(n.childNodes, spaced).join(" ");
    const warnings = [];
    const mv = (clean(doc.title).match(/Madden\s*(?:NFL\s*)?(\d{2})\b/i) || [])[1];
    const bodyText = clean(doc.body ? spaced(doc.body) : "");
    const mo = bodyText.match(/Team Overall Rating of\s*(\d{2})\b/i) || bodyText.match(/\b(\d{2})\s*OVR\b/);
    const teamOvr = mo ? parseInt(mo[1], 10) : null;
    if (teamOvr == null) warnings.push("Team-OVR nicht gefunden");

    const players = [];
    const seen = new Map();
    doc.querySelectorAll("tr").forEach((tr) => {
      const lists = Array.from(tr.querySelectorAll('a[href*="/lists/"]')).map((a) => clean(a.textContent)).filter(Boolean);
      if (!lists.length) return;
      let name = "", slug = "";
      for (const a of tr.querySelectorAll("a[href]")) {
        const href = a.getAttribute("href") || "";
        const m = href.match(/maddenratings\.com\/([a-z0-9-]+)\/?$/i) || href.match(/^\/([a-z0-9-]+)\/?$/i);
        if (!m || ["teams", "lists", "updates", "about", "contact"].includes(m[1])) continue;
        const t = clean(a.textContent);
        if (t) { name = t; slug = m[1]; break; }
      }
      if (!name) { const img = tr.querySelector("img"); name = img ? clean(img.getAttribute("title") || img.getAttribute("alt")) : ""; }
      if (!name) return;
      const tds = Array.from(tr.children).filter((c) => /^t[dh]$/i.test(c.tagName));
      const pIdx = tds.findIndex((td) => td.querySelector('a[href*="/lists/"]'));
      let ovr = null;
      if (pIdx >= 0 && tds[pIdx + 1]) { const m = clean(spaced(tds[pIdx + 1])).match(/\b(\d{2,3})\b/); if (m) ovr = parseInt(m[1], 10); }
      if (ovr == null || ovr < 30 || ovr > 99) { warnings.push("OVR fehlt/unplausibel: " + name); return; }
      const num = (clean(spaced(pIdx >= 0 ? tds[pIdx] : tr)).match(/#\s*(\d{1,2})\b/) || [])[1];
      const badge = tr.querySelector('img[title="X-Factor"],img[alt="X-Factor"]') ? "XF" : (tr.querySelector('img[title="Superstar"],img[alt="Superstar"]') ? "SS" : "");
      const pos = lists[0], arch = lists[1] || "";
      const key = name.toLowerCase();
      const prev = seen.get(key);
      if (prev) { if (pos && prev.pos.split("/").indexOf(pos) < 0) prev.pos += "/" + pos; return; }
      const p = { n: name, pos: pos, arch: arch, ovr: ovr, badge: badge, num: num ? parseInt(num, 10) : null, slug: slug };
      seen.set(key, p);
      players.push(p);
    });
    if (players.length < 40) warnings.push("Nur " + players.length + " Spieler erkannt — Seitenaufbau evtl. geändert");
    return { ok: true, madden: mv ? parseInt(mv, 10) : null, teamOvr: teamOvr, players: players, warnings: warnings };
  }

  // Skript für die Browser-Konsole: läuft auf einem maddenratings.com-Tab (gleiche Origin -> kein CORS,
  // normaler Browser des Nutzers), ruft alle 32 Teamseiten nacheinander ab, wertet sie lokal aus und
  // kopiert das Gesamtergebnis als JSON in die Zwischenablage.
  function buildCollectorScript() {
    const teams = {};
    nflTeams.forEach((t) => { teams[t.id] = TEAM_SLUGS_MR[t.id]; });
    // Top-Level-await: copy() ist eine Konsolen-Funktion und nach einem await
    // innerhalb einer Funktion nicht mehr verfügbar -> erst auf oberster Ebene kopieren.
    return "await (" + (async function (TEAMS, parse) {
      const out = {}, fails = [];
      const ids = Object.keys(TEAMS);
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        try {
          const r = await fetch("/teams/" + TEAMS[id], { credentials: "same-origin" });
          if (!r.ok) throw new Error("HTTP " + r.status);
          const d = parse(await r.text());
          if (!d.players.length) throw new Error("keine Spieler erkannt");
          d.team = id;
          out[id] = d;
          console.log("✔ " + (i + 1) + "/" + ids.length + " " + id + ": " + d.players.length + " Spieler, OVR " + d.teamOvr);
        } catch (e) { fails.push(id); console.warn("✘ " + id + ": " + e.message); }
        await new Promise((res) => setTimeout(res, 1500 + Math.random() * 1500));
      }
      const json = JSON.stringify({ source: "browser", teams: out });
      window.__maddenResult = json;
      window.__maddenFails = fails;
    }).toString() + ")(" + JSON.stringify(teams) + ", " + parseTeamHtmlDom.toString() + ");\n" +
      "try { copy(window.__maddenResult); console.log('FERTIG – Ergebnis ist in der Zwischenablage. Fehlgeschlagen: ' + (window.__maddenFails.join(', ') || 'keine')); }\n" +
      "catch (e) { console.log('FERTIG – bitte noch  copy(window.__maddenResult)  in die Konsole tippen + Enter, dann ist das Ergebnis in der Zwischenablage.'); }";
  }

  const _rosterCache = new Map(); // "year|TEAM" -> Zeile | null

  function normPlayerName(s) {
    return String(s || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[’'`´.]/g, "")
      .replace(/[^a-z0-9 ]+/g, " ")
      .replace(/\b(jr|sr|ii|iii|iv)\b/g, " ")
      .replace(/\s+/g, " ").trim();
  }

  async function invokeMaddenFetch(payload) {
    const sb = getSupabaseClient();
    if (!sb || !sb.functions) throw new Error("Supabase-Client nicht verfügbar");
    const { data, error } = await sb.functions.invoke("madden-fetch", { body: payload });
    if (error) {
      let detail = error.message || String(error);
      try { if (error.context && error.context.json) { const j = await error.context.json(); if (j && j.error) detail += " — " + j.error; } } catch (e) {}
      throw new Error(detail);
    }
    if (!data || data.ok === false) throw new Error((data && data.error) || "Leere Antwort der Edge Function");
    return data;
  }
  const fetchMaddenTeam = (teamId) => invokeMaddenFetch({ team: teamId });
  const fetchIrList = () => invokeMaddenFetch({ ir: true });
  const parseMaddenHtml = (teamId, html) => invokeMaddenFetch({ team: teamId, html });

  // Markiert IR-Spieler in den Kadern. rostersByTeam: { BAL: {players:[...]} , ... }
  // Rückgabe: { unmatchedByTeam: { BAL: [{n,p,t,body}] }, matched, total }
  function applyIrToRosters(rostersByTeam, irList) {
    const idx = new Map(); // normName -> [{team, player}]
    Object.entries(rostersByTeam).forEach(([team, r]) => {
      (r.players || []).forEach((p) => {
        p.ir = false; delete p.irNote; delete p.irTeam;
        const k = normPlayerName(p.n);
        if (!idx.has(k)) idx.set(k, []);
        idx.get(k).push({ team, player: p });
      });
    });
    const unmatchedByTeam = {};
    let matched = 0;
    (irList || []).forEach((ir) => {
      const hits = idx.get(normPlayerName(ir.n)) || [];
      let hit = hits.find((h) => h.team === ir.t);                 // 1) gleiches Team
      if (!hit && hits.length === 1) hit = hits[0];                 // 2) eindeutig in anderem Kader (Trade)
      if (hit) {
        hit.player.ir = true;
        if (ir.body) hit.player.irNote = ir.body;
        if (hit.team !== ir.t) hit.player.irTeam = ir.t;
        matched++;
      } else {
        (unmatchedByTeam[ir.t] = unmatchedByTeam[ir.t] || []).push({ n: ir.n, p: ir.p || "", body: ir.body || "" });
      }
    });
    return { unmatchedByTeam, matched, total: (irList || []).length };
  }

  async function saveRosters(year, rows) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase-Client nicht verfügbar");
    const payload = rows.map((r) => ({
      year: Number(year), team: r.team, madden_version: r.madden || null, team_ovr: r.teamOvr ?? null,
      players: r.players || [], ir_unmatched: r.irUnmatched || [], fetched_at: new Date().toISOString(),
    }));
    if (!payload.length) return;
    const { error } = await sb.from("madden_rosters").upsert(payload, { onConflict: "year,team" });
    if (error) throw error;
    payload.forEach((r) => _rosterCache.delete(r.year + "|" + r.team));
  }

  // Lädt den Kader EINES Teams (gecacht). null, wenn nicht vorhanden / Tabelle fehlt.
  async function loadRoster(year, teamId) {
    const key = Number(year) + "|" + teamId;
    if (_rosterCache.has(key)) return _rosterCache.get(key);
    const sb = getSupabaseClient();
    if (!sb) return null;
    try {
      const { data, error } = await sb.from("madden_rosters").select("*").eq("year", Number(year)).eq("team", teamId).maybeSingle();
      if (error) throw error;
      _rosterCache.set(key, data || null);
      return data || null;
    } catch (e) {
      console.warn("Kader laden fehlgeschlagen:", e);
      return null; // nicht cachen -> nächster Klick versucht es erneut
    }
  }

  // Alle gespeicherten Kader eines Jahres auf einmal laden (füllt den Cache) -> { BAL: Zeile, ... }
  async function loadRostersForYear(year) {
    const sb = getSupabaseClient();
    if (!sb) return {};
    try {
      const { data, error } = await sb.from("madden_rosters").select("*").eq("year", Number(year));
      if (error) throw error;
      const out = {};
      (data || []).forEach((r) => { out[r.team] = r; _rosterCache.set(Number(year) + "|" + r.team, r); });
      return out;
    } catch (e) { console.warn("Kader laden fehlgeschlagen:", e); return {}; }
  }

  async function countRosters(year) {
    const sb = getSupabaseClient();
    if (!sb) return 0;
    try {
      const { count } = await sb.from("madden_rosters").select("team", { count: "exact", head: true }).eq("year", Number(year));
      return count || 0;
    } catch (e) { return 0; }
  }

  const Rosters = { parseTeamHtmlDom, buildCollectorScript, normPlayerName, fetchMaddenTeam, fetchIrList, parseMaddenHtml, applyIrToRosters, saveRosters, loadRoster, loadRostersForYear, countRosters };

  // ======================================================================
  // EXPORT
  // ======================================================================
  global.MB = {
    nflTeams, maddenRatings, schedules, playoffLabels, PLAYOFF_STRUCTURE,
    getSupabaseClient, getCurrentTournamentId, fetchCloudState, pushCloudState, archiveCurrentTournament, discardCurrentTournament,
    loadTeamRatings, getTeamRatingsSync, saveTeamRatings, Rosters,
    getAppConfig, setAppConfig,
    computeRingIntroBadges, computeTeamTitleHistory,
    loadHistorySeasons, loadAndBuildHistory, buildHistoryIndex, fetchLastCompletedTournament, fetchCompletedTournament, listCompletedTournaments,
    normName, pairKey, computeDraftOrder, computeAllTimeRanking, addMinutes, isByeMatch, isFinished, isGroupPhaseComplete,
    getPlayoffMatch, winnerOf, loserOf, getLogoHtml,
    computePlayoffTimes, computePlayoffOffsets, syncPlayoffOffsets, getGroupMatchTime, getUpcomingMatches,
    escHtml, sha256Hex, renderMatchMeta, cloneStateDeep, recomputeStandings, computeTitleOddsTrend, makeTitleTrendFn,
    computeLiveKickoffSchedule, getLiveAndUpcomingMatchIds, formatScheduleDriftText, getScheduleStatus, renderScheduleStatusBadge, describeKickoff, getKickoffBuffer, isFinishedAtPersistenceMissing,
    getCurrentMatchesNormalized, computeMatchupStats, getPlayerFacts, pickFlavourFacts,
    pickFlavourFactsTyped, getAnnouncerResultImpacts, computeBiggestRivalry, computeCurrentStreakInfo,
    computeEloMap, moneylineFromProb, decimalOdds, computeOddsForMatch, computeTitleOdds, getLiveSeeds,
    normalCdf, getPpgEstimate, seedFactor, teamOVRFactor, formFactor,
    computeBaseRanking, getGroupSeedsFinal, applyToiletBowlOverride, computeFinalRanking,
    ensureWettbuero,
  };
})(window);
