/* Offline tests for fetch-results.mjs with made-up feeds: node scripts/sync.test.mjs */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { fileURLToPath } from "node:url";
const here = fileURLToPath(new URL(".", import.meta.url)), now = Math.floor(Date.now() / 1000), H = 3600;
const NAMES = { ARS: "Arsenal FC", AVL: "Aston Villa FC", BOU: "AFC Bournemouth", BRE: "Brentford FC", BHA: "Brighton & Hove Albion FC", CHE: "Chelsea FC", COV: "Coventry City FC", CRY: "Crystal Palace FC", EVE: "Everton FC", FUL: "Fulham FC", HUL: "Hull City AFC", IPS: "Ipswich Town FC", LEE: "Leeds United FC", LIV: "Liverpool FC", MCI: "Manchester City FC", MUN: "Manchester United FC", NEW: "Newcastle United FC", NFO: "Nottingham Forest FC", SUN: "Sunderland AFC", TOT: "Tottenham Hotspur FC" };
if (process.env.SYNC_CASE){
  const c = JSON.parse(readFileSync(0, "utf8")), send = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  globalThis.fetch = async (url, o = {}) => {
    url = String(url);
    if (url.includes("token.test")) return send({ access_token: "t" });
    if (url.includes("football-data")) return c.fd ? send({ matches: c.fd }) : send({}, 500);
    if (url.includes("pulselive")) return c.pl ? send({ data: c.pl, pagination: {} }) : send({}, 503);
    if (o.method === "PATCH"){ console.log("PATCH " + o.body); return send({}); }
    return send(c.db[url.match(/pl2627\/([\w/]+)\.json/)[1]] ?? null);
  };
  await import("./fetch-results.mjs");
} else {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  const html = readFileSync(here + "../index.html", "utf8"), W = JSON.parse(html.match(/const\s+FIXTURES\s*=\s*(\[[\s\S]*?\])\s*;/)[1]);
  const london = k => new Date(k * 1000).toLocaleString("sv-SE", { timeZone: "Europe/London" });
  const site = W.flatMap((w, i) => w.map(([h, a]) => ({ id: `${i + 1}_${h}_${a}`, mw: i + 1, h, a, k: i < 18 ? now - 90 * 24 * H : now + (i - 17) * 7 * 24 * H })));
  const X = site.findIndex(m => m.mw === 19), id = site[X].id;
  const base = () => { const c = { fd: [], pl: [], db: { results: {}, fixtures: {} } };
    for (const m of site){ const done = m.mw < 19;
      c.fd.push({ matchday: m.mw, utcDate: new Date(m.k * 1000).toISOString(), status: done ? "FINISHED" : "TIMED", homeTeam: { name: NAMES[m.h] }, awayTeam: { name: NAMES[m.a] }, score: { fullTime: done ? { home: 1, away: 0 } : { home: null, away: null } } });
      c.pl.push({ matchWeek: m.mw, homeTeam: { abbr: m.h, score: done ? 1 : undefined }, awayTeam: { abbr: m.a, score: done ? 0 : undefined }, kickoff: london(m.k), period: done ? "FullTime" : "PreMatch" });
      c.db.fixtures[m.id] = { id: m.id, k: m.k }; if (done) c.db.results[m.id] = { h: 1, a: 0 }; }
    return c; };
  const set = (c, k) => { c.pl[X].kickoff = london(k); };
  /* Match X has just finished: football-data says 0-1. */
  const over = (c, hours, period, h, a) => { c.db.fixtures[id].k = now - hours * H; set(c, now - hours * H);
    Object.assign(c.fd[X], { utcDate: new Date((now - hours * H) * 1000).toISOString(), status: "FINISHED", score: { fullTime: { home: 0, away: 1 } } });
    c.pl[X].period = period; c.pl[X].homeTeam.score = h; c.pl[X].awayTeam.score = a; };
  const res = r => r.w[`results/${id}`];
  const cases = {
    "score confirmed: saved": [c => over(c, 2, "FullTime", 0, 1), r => r.exit === 0 && res(r).h === 0 && res(r).a === 1],
    "scores differ: not saved, reported": [c => over(c, 2, "FullTime", 0, 0), r => r.exit === 1 && !res(r)],
    "official match still running: wait": [c => over(c, 2, "SecondHalf", 0, 1), r => r.exit === 0 && !res(r)],
    "official list down after a match: wait": [c => { over(c, 2, "FullTime", 0, 1); c.pl = null; }, r => !res(r)],
    "still unconfirmed after 7 hours: saved, reported": [c => { over(c, 7, "SecondHalf", 0, 1); }, r => r.exit === 1 && res(r)?.a === 1],
    "saved score is wrong: reported, not changed": [c => { c.db.results[site[0].id] = { h: 0, a: 1 }; }, r => r.exit === 1 && !(`results/${site[0].id}` in r.w)],
    "all in order": [c => c, r => r.exit === 0 && k(r) === site[X].k && Object.keys(r.w).filter(x => x.startsWith("results/")).length === 0],
    "summer time is converted": [c => { set(c, Date.UTC(2027, 4, 15, 14) / 1000); }, r => k(r) === Date.UTC(2027, 4, 15, 14) / 1000],
    "official time wins": [c => { set(c, now + 20 * H); }, r => r.exit === 0 && k(r) === now + 20 * H && r.w["meta/fixtureCheck"].changes.length === 1],
    "started early: locked": [c => { c.pl[X].period = "FirstHalf"; }, r => k(r) <= now + 60],
    "late time after kick-off without official list: stays locked": [c => { c.db.fixtures[id].k = now - H; c.pl = null; }, r => r.exit === 1 && k(r) === now - H],
    "official list confirms a postponement": [c => { c.db.fixtures[id].k = now - H; set(c, now + 50 * H); }, r => k(r) === now + 50 * H],
    "official list down, match within a day: reported": [c => { c.pl = null; c.fd[X].utcDate = new Date((now + 20 * H) * 1000).toISOString(); }, r => r.exit === 1 && k(r) === now + 20 * H],
    "missing from official list: reported": [c => { c.pl.splice(X, 1); }, r => r.exit === 1],
    "results source down: times still updated": [c => { c.fd = null; set(c, now + 30 * H); }, r => r.exit === 1 && k(r) === now + 30 * H],
    "new result saved, old one kept": [c => { delete c.db.results[site[0].id]; }, r => r.w[`results/${site[0].id}`]?.h === 1 && !(`results/${site[1].id}` in r.w)]
  };
  const k = r => r.w?.[`fixtures/${id}`]?.k; let fails = 0;
  await Promise.all(Object.entries(cases).map(([name, [change, check]]) => new Promise(done => {
    const c = base(); change(c);
    const p = spawn(process.execPath, [here + "sync.test.mjs"], { env: { ...process.env, SYNC_CASE: "1", FOOTBALL_DATA_TOKEN: "x", FIREBASE_DB_URL: "https://db.test", FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: "t", token_uri: "https://token.test", private_key: key }) } });
    p.stdin.end(JSON.stringify(c)); let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
    p.on("close", exit => { const l = out.split("\n").find(x => x.startsWith("PATCH ")); let ok = false; try { ok = check({ exit, w: l && JSON.parse(l.slice(6)) }); } catch {}
      if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "\n" + out.replace(/^PATCH.*$/m, "").slice(0, 300))); done(); });
  })));
  console.log(fails ? `${fails} failed` : "all passed"); process.exit(fails ? 1 : 0);
}
