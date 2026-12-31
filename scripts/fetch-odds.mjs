/* Win/draw/lose prices for Betable, from two public feeds that need no login:
   Kalshi's market list and DraftKings prices shown by ESPN.
   Saved in betOdds/{match}. Prices stop changing at kick-off, so what was
   suggested can later be compared with the result.
   Look without writing: node scripts/fetch-odds.mjs
   Save (bettable-model.yml): node scripts/fetch-odds.mjs --publish */
import { readFileSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DAY = 86400;
const LEAGUES = {
  pl2627: { espn: "eng.1", kalshi: "KXEPLGAME", codes: { MAN: "MUN", MNC: "MCI" }, names: {
    ARS: "arsenal", AVL: "aston villa", BOU: "bournemouth", BRE: "brentford", BHA: "brighton", CHE: "chelsea", COV: "coventry", CRY: "crystal palace", EVE: "everton", FUL: "fulham",
    HUL: "hull city|hull", IPS: "ipswich town|ipswich", LEE: "leeds united|leeds", LIV: "liverpool", MCI: "manchester city|man city", MUN: "manchester united|man united|man utd", NEW: "newcastle|newcastle united", NFO: "nottingham forest", SUN: "sunderland", TOT: "tottenham" } },
  cl2627: { espn: "uefa.champions", kalshi: "KXUCLGAME", codes: { ATM: "ATL", DOR: "BVB", COMO: "COM", MUN: "FCB", MAN: "MUN", BODO: "FK", LILL: "LIL", LAS: "LIN", MNC: "MCI", ROMA: "ROM", SLB: "SBA", SHK: "SHD", SCP: "SPO", VFK: "VIK" }, names: {
    AEK: "aek athens", ARS: "arsenal", ATL: "atletico madrid|atletico", AVL: "aston villa", BAR: "barcelona", BET: "real betis", BRU: "club brugge", BVB: "dortmund|borussia dortmund", COM: "como", FCB: "bayern munich", FCP: "porto", FEN: "fenerbahce", FEY: "feyenoord", FK: "bodo glimt", GAL: "galatasaray", INT: "inter|inter milan", LIL: "lille", LIN: "lask", LIV: "liverpool", MCI: "manchester city|man city", MUN: "manchester united|man united|man utd", NAP: "napoli", PSG: "psg|paris saint germain", PSV: "psv|psv eindhoven", RBL: "leipzig|rb leipzig", RCL: "lens", RMA: "real madrid", ROM: "roma|as roma", SAB: "sabah", SBA: "slovan bratislava", SHD: "shakhtar donetsk|shakhtar", SLP: "slavia prague|slavia praha", SPO: "sporting cp|sporting lisbon", VFB: "stuttgart", VIK: "viking", VIL: "villarreal" } }
};
const plain = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/g, "o").replace(/[^a-z0-9]+/g, " ").trim();
const decimal = m => { m = Number(m); return !m ? null : m > 0 ? 1 + m / 100 : 1 + 100 / -m; };
const round = (x, n = 4) => Math.round(x * 10 ** n) / 10 ** n;
const share = v => { const s = v.reduce((a, b) => a + b, 0); return v.map(x => x / s); };
async function get(url){
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.json();
}

/* The fixture between two teams that starts within 36 hours of the given time. */
function find(fixtures, x, y, k){
  return fixtures.find(f => ((f.h === x && f.a === y) || (f.h === y && f.a === x)) && Math.abs(f.k - k) < 1.5 * DAY);
}

async function draftKings(L, fixtures, months){
  const out = {};
  for (const month of months){
    const d = await get(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.espn}/scoreboard?limit=300&dates=${month}`);
    for (const e of d.events || []){
      const c = e.competitions[0], o = (c.odds || []).find(x => x && /draftkings/i.test(x.provider?.name));
      if (!o) continue;
      const code = side => { const t = c.competitors.find(x => x.homeAway === side)?.team.abbreviation; return L.codes[t] || t; };
      const h = code("home"), f = find(fixtures, h, code("away"), Date.parse(e.date) / 1000);
      if (!f || f.h !== h) continue;
      const line = side => o.moneyline?.[side]?.close?.odds ?? o[side === "draw" ? "drawOdds" : side + "TeamOdds"]?.moneyLine;
      const v = ["home", "draw", "away"].map(s => decimal(line(s))), sum = v.reduce((a, b) => a + 1 / b, 0);
      if (v.every(x => x > 1) && sum >= 1 && sum < 1.25) out[f.id] = v.map(x => round(x, 3));
    }
  }
  return out;
}

async function kalshi(L, fixtures){
  const out = {}, names = new Map(Object.entries(L.names).flatMap(([c, s]) => s.split("|").map(n => [n, c])));
  const d = await get(`https://api.elections.kalshi.com/trade-api/v2/events?series_ticker=${L.kalshi}&status=open&with_nested_markets=true&limit=200`);
  for (const e of d.events || []){
    const m = {}, unknown = [];
    for (const x of e.markets || []){
      const n = plain(x.yes_sub_title), c = n === "tie" || n === "draw" ? "D" : names.get(n);
      if (c) m[c] = x; else unknown.push(x.yes_sub_title);
    }
    if (unknown.length){ console.log("[odds] Kalshi name not known:", unknown.join(", ")); continue; }
    const [x, y] = Object.keys(m).filter(c => c !== "D");
    const f = m.D && x && y && find(fixtures, x, y, Date.parse(m[x].occurrence_datetime || m[x].expected_expiration_time) / 1000);
    if (!f) continue;
    const q = [m[f.h], m.D, m[f.a]].map(z => [Number(z.yes_bid_dollars), Number(z.yes_ask_dollars)]);
    /* Thin markets with a wide gap between buyers and sellers say little. */
    if (q.every(([b, a]) => b > 0 && a < 1 && a >= b && a - b <= 0.06)) out[f.id] = q.map(([b, a]) => ({ b, a }));
  }
  return out;
}

export function combine(k, d){
  const pk = k && share(k.map(x => (x.a + x.b) / 2)), pd = d && share(d.map(x => 1 / x));
  const p = pk && pd ? pk.map((x, i) => (x + pd[i]) / 2) : pk || pd;
  return p && { p: p.map(x => round(x)), gap: pk && pd ? round(Math.max(...pk.map((x, i) => Math.abs(x - pd[i])))) : null };
}

export async function fetchOdds(root, fixtures, now = Date.now() / 1000){
  const L = LEAGUES[root], near = fixtures.filter(f => f.k > now && f.k < now + 21 * DAY), problems = [];
  if (!near.length) return { odds: {}, problems };
  const month = t => new Date(t * 1000).toISOString().slice(0, 7).replace("-", "");
  const months = [...new Set(near.map(f => month(f.k)))];
  const safe = (name, p) => p.catch(e => { problems.push(`${name}: ${e.message}`); return {}; });
  const [d, k] = await Promise.all([safe("DraftKings", draftKings(L, near, months)), safe("Kalshi", kalshi(L, near))]);
  const odds = {};
  for (const f of near){
    const c = combine(k[f.id], d[f.id]);
    if (c) odds[f.id] = { ...c, at: Math.floor(now), ...(d[f.id] ? { dk: d[f.id] } : {}), ...(k[f.id] ? { kal: k[f.id] } : {}) };
  }
  return { odds, problems };
}

/* Called by fetch-results.mjs after each sync. */
export async function updateOdds(dbUrl, root, authHeader, dry){
  const read = p => get(`${dbUrl}/${root}/${p}.json`).then(x => x || {});
  const [fx, kick] = await Promise.all([read("fixtures"), read("kickoffs")]);
  const { odds, problems } = await fetchOdds(root, Object.values(fx).map(f => ({ ...f, k: kick[f.id] || f.k })));
  console.log(`[odds] ${Object.keys(odds).length} matches with prices${problems.length ? " · " + problems.join(" · ") : ""}`);
  if (!dry && Object.keys(odds).length){
    const r = await fetch(`${dbUrl}/${root}/betOdds.json`, { method: "PATCH", headers: { "Content-Type": "application/json", ...await authHeader() }, body: JSON.stringify(odds) });
    if (!r.ok) throw new Error(`prices not saved: ${r.status}`);
  }
  /* Matches in the next two days that nobody has a price for. */
  const now = Date.now() / 1000, missing = Object.values(fx).filter(f => { const k = kick[f.id] || f.k; return k > now + 600 && k < now + 2 * DAY && !odds[f.id]; });
  return { odds, missing: missing.map(f => `${f.h} v ${f.a}`) };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href){
  const root = readFileSync(new URL("./fetch-results.mjs", import.meta.url), "utf8").match(/const ROOT\s*=\s*"(\w+)"/)[1];
  const publish = process.argv.includes("--publish"), db = "https://cppl2027-default-rtdb.firebaseio.com";
  const { firebaseAuthHeader } = await import("./firebase-token.mjs");
  const { odds, missing } = await updateOdds(db, root, firebaseAuthHeader, !publish);
  if (!publish) console.log(JSON.stringify(odds));
  /* A failed run makes GitHub email the owner. */
  if (missing.length){ console.log("[odds] PROBLEM: no price for", missing.join(", ")); process.exitCode = 1; }
  if (publish && process.env.GITHUB_OUTPUT){
    const at = (await get(`${db}/${root}/meta/fixtureCheck.json`))?.at || 0;
    if (Date.now() - at > 3 * 3600e3) appendFileSync(process.env.GITHUB_OUTPUT, "wake=true\n");
  }
}
