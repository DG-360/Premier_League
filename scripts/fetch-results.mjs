/* ═══════════════════════════════════════════════════════════════════════════
   AUTOMATIC RESULT FETCHER — GitHub Actions version

   Purpose:
   - Pull Premier League match results from football-data.org.
   - Keep only matches whose status is FINISHED.
   - Match them to the fixture IDs used by the predictor.
   - Write missing results to Firebase once the Premier League's own list shows
     the same final score. Saved scores are compared again on every run.
   - Never overwrite a score already stored in Firebase.

   Environment variables supplied by GitHub Actions:
     FOOTBALL_DATA_TOKEN
     FIREBASE_DB_URL
     DRY_RUN

   The GitHub repository secrets themselves can have different names
   (for example TK1 and TK2). The workflow YAML maps those secrets to
   the environment-variable names above.
   ═══════════════════════════════════════════════════════════════════════════ */

const ROOT = "pl2627";


/* ═══════════════════════════════════════════════════════════════════════════
   TEAM CODE MAPPING
   ═══════════════════════════════════════════════════════════════════════════ */

const CODES = {
  arsenal: "ARS",
  astonvilla: "AVL",
  bournemouth: "BOU",
  brentford: "BRE",
  brightonhovealbion: "BHA",
  chelsea: "CHE",
  coventrycity: "COV",
  crystalpalace: "CRY",
  everton: "EVE",
  fulham: "FUL",
  hullcity: "HUL",
  ipswichtown: "IPS",
  leedsunited: "LEE",
  liverpool: "LIV",
  manchestercity: "MCI",
  manchesterunited: "MUN",
  newcastleunited: "NEW",
  nottinghamforest: "NFO",
  sunderland: "SUN",
  tottenhamhotspur: "TOT"
};


/* Short forms / nicknames that the API might use. */
const ALIASES = {
  gunners: "ARS",

  villa: "AVL",
  avfc: "AVL",

  cherries: "BOU",
  afcbournemouth: "BOU",

  bees: "BRE",

  brighton: "BHA",
  brightonhove: "BHA",
  brightonandhovealbion: "BHA",
  seagulls: "BHA",

  cfc: "CHE",
  blues: "CHE",

  coventry: "COV",
  skyblues: "COV",
  skyblue: "COV",

  palace: "CRY",
  cpfc: "CRY",
  eagles: "CRY",

  toffees: "EVE",

  cottagers: "FUL",

  hull: "HUL",
  tigers: "HUL",

  ipswich: "IPS",
  tractorboys: "IPS",

  leeds: "LEE",
  lufc: "LEE",
  whites: "LEE",

  lfc: "LIV",

  mancity: "MCI",
  manchestercityfc: "MCI",
  mcfc: "MCI",
  citizens: "MCI",

  manutd: "MUN",
  manunited: "MUN",
  manchesterutd: "MUN",
  mufc: "MUN",
  manu: "MUN",
  redevils: "MUN",

  newcastle: "NEW",
  nufc: "NEW",
  magpies: "NEW",
  toon: "NEW",

  forest: "NFO",
  nottsforest: "NFO",
  nottmforest: "NFO",
  nottingham: "NFO",
  nffc: "NFO",

  blackcats: "SUN",
  safc: "SUN",

  spurs: "TOT",
  tottenham: "TOT",
  thfc: "TOT"
};


/* Convert a team name into a simple comparison key.

   Examples:
   "Brighton & Hove Albion FC" -> "brightonhovealbion"
   "Manchester United FC"      -> "manchesterunited"
*/
function squash(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\butd\b/g, "united")
    .replace(/\b(fc|afc|association|football|club)\b/g, "")
    .replace(/\band\b/g, "")
    .replace(/\s+/g, "")
    .trim();
}


/* Convert a football-data.org team object into our 3-letter code.

   Tries:
   1. Exact known name
   2. Known alias
   3. Unique prefix match

   If the result would be ambiguous, return null instead of guessing.
*/
function codeFor(team) {
  if (!team) return null;

  const fields = [
    team.shortName,
    team.name,
    team.tla
  ].filter(Boolean);


  /* Exact name */
  for (const field of fields) {
    const key = squash(field);

    if (key && CODES[key]) {
      return CODES[key];
    }
  }


  /* Alias */
  for (const field of fields) {
    const key = squash(field);

    if (key && ALIASES[key]) {
      return ALIASES[key];
    }
  }


  /* Unique prefix */
  for (const field of fields) {
    const key = squash(field);

    if (!key || key.length < 3) {
      continue;
    }

    const hits = [
      ...new Set(
        Object.keys(CODES)
          .filter(
            candidate =>
              candidate.startsWith(key) ||
              key.startsWith(candidate)
          )
          .map(candidate => CODES[candidate])
      )
    ];

    if (hits.length === 1) {
      return hits[0];
    }
  }


  return null;
}


/* Predictor result IDs have this format:

     {matchday}_{HOME}_{AWAY}

   Example:
     1_LIV_ARS
*/
function matchId(match) {
  const home = codeFor(match.homeTeam);
  const away = codeFor(match.awayTeam);

  if (!home || !away || !match.matchday) {
    return null;
  }

  return `${match.matchday}_${home}_${away}`;
}


/* Compare API results against results already in Firebase.

   Important:
   Existing Firebase results are NEVER overwritten.
*/
function buildUpdates(apiMatches, existing) {
  const writes = {};
  const skipped = [];
  const unmapped = [];

  for (const match of apiMatches) {

    /* Ignore anything that is not finished */
    if (match.status !== "FINISHED") {
      continue;
    }


    const fullTime =
      match.score &&
      match.score.fullTime;


    /* Ignore a finished match if the API somehow has no score */
    if (
      !fullTime ||
      fullTime.home === null ||
      fullTime.home === undefined ||
      fullTime.away === null ||
      fullTime.away === undefined
    ) {
      continue;
    }


    const id = matchId(match);


    /* Couldn't translate team names into our fixture ID */
    if (!id) {
      unmapped.push(
        `${match.homeTeam?.name || "Unknown home team"} v ` +
        `${match.awayTeam?.name || "Unknown away team"}`
      );

      continue;
    }


    /* Never overwrite an existing result */
    if (existing[id]) {
      skipped.push(id);
      continue;
    }


    writes[id] = {
      h: fullTime.home,
      a: fullTime.away,
      at: Date.now(),
      src: "auto"
    };
  }


  return {
    writes,
    skipped,
    unmapped
  };
}


/* Consistent log prefix */
const say = (...args) => {
  console.log("[fetch-results]", ...args);
};


/* ═══════════════════════════════════════════════════════════════════════════
   MAIN
   ═══════════════════════════════════════════════════════════════════════════ */


/* ── Kick-off times ─────────────────────────────────────────────────────────
   The Premier League's own fixture feed decides every kick-off time, because
   matches are often moved for TV. The site locks predictions by these times.
   football-data.org supplies the results and a second opinion. */
import { readFileSync, appendFileSync } from "node:fs";
import { firebaseAuthHeader } from "./firebase-token.mjs";
import { updateOdds } from "./fetch-odds.mjs";

const HOUR = 3600, DAY = 24 * HOUR;
const FD_STARTED = new Set(["IN_PLAY","PAUSED","SUSPENDED","FINISHED","AWARDED"]);
const PL_STARTED = new Set(["FirstHalf","HalfTime","SecondHalf","FullTime"]);
const when = k => new Date(k * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

async function getJson(url,opts={}){
  const r=await fetch(url,opts), txt=await r.text();
  if(!r.ok) throw new Error(`${r.status} ${txt.slice(0,300)}`);
  return txt?JSON.parse(txt):null;
}

/* The fixtures built into index.html: ids and opponents never change. */
function siteFixtures(){
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  return JSON.parse(html.match(/const\s+FIXTURES\s*=\s*(\[[\s\S]*?\])\s*;/)[1])
    .flatMap((week, i) => week.map(([h, a, k]) => ({ id: `${i + 1}_${h}_${a}`, mw: i + 1, h, a, k })));
}

/* "2027-01-01 20:00:00" in London time to Unix seconds. */
function londonSeconds(text){
  const utc = Date.parse(text.replace(" ", "T") + "Z") / 1000;
  const hour = new Date(utc * 1000).toLocaleString("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" });
  return utc - ((Number(hour) - new Date(utc * 1000).getUTCHours() + 24) % 24) * HOUR;
}

async function officialMatches(){
  const out = new Map(); let next = "";
  for (let page = 0; page < 8; page++){
    const d = await getJson("https://sdp-prem-prod.premier-league-prod.pulselive.com/api/v2/matches?competition=8&season=2026&_limit=100" + (next ? "&_next=" + encodeURIComponent(next) : ""));
    for (const m of d.data) if (m.kickoff) out.set(`${m.matchWeek}_${m.homeTeam.abbr}_${m.awayTeam.abbr}`, { k: londonSeconds(m.kickoff), status: m.period,
      score: m.period === "FullTime" && Number.isInteger(m.homeTeam.score) && Number.isInteger(m.awayTeam.score) ? { h: m.homeTeam.score, a: m.awayTeam.score } : null });
    next = d.pagination?._next; if (!next) break;
  }
  if (!out.size) throw new Error("empty list");
  return out;
}

/* A new score is saved only when the official final score is the same. If there
   is no official final score, wait up to 6 hours, then save it and report it.
   Saved scores are never changed here, only reported when they differ. */
function checkScores(site, final, official, results, writes, now, problems){
  for (const m of site){
    const name = `${m.h} v ${m.a} (MW${m.mw})`, o = official?.get(m.id)?.score, w = writes[m.id], r = results[m.id];
    if (r && o && (r.h !== o.h || r.a !== o.a)) problems.push(`${name}: the site has ${r.h}-${r.a} but the Premier League says ${o.h}-${o.a}; please correct it`);
    if (!w) continue;
    if (o){
      if (w.h === o.h && w.a === o.a) continue;
      problems.push(`${name}: result not saved, football-data says ${w.h}-${w.a} but the Premier League says ${o.h}-${o.a}`);
      delete writes[m.id];
    } else if (final[m.id] > now - 6 * HOUR){
      say(`${name}: ${w.h}-${w.a} is waiting for the Premier League's final score`);
      delete writes[m.id];
    } else problems.push(`${name}: ${w.h}-${w.a} was saved without the Premier League confirming it`);
  }
}

/* When to look again, given the kick-offs that have no result yet: once an hour
   before kick-off (has the time moved?), then for results from one hour after
   kick-off, every 30 minutes. Null when no match is near. */
function nextCheck(kickoffs, now){
  const near = kickoffs.filter(k => k > now - 6 * HOUR && k < now + 10 * HOUR);
  if (!near.length) return null;
  return Math.min(...near.map(k => k - HOUR > now + 60 ? k - HOUR : k + HOUR > now ? k + HOUR : now + HOUR / 2));
}

async function main(){
  const token=(process.env.FOOTBALL_DATA_TOKEN||"").trim(), dbUrl=(process.env.FIREBASE_DB_URL||"").trim().replace(/\/$/,"");
  const dry=["1","true"].includes(String(process.env.DRY_RUN||"").toLowerCase());
  if(!token) throw new Error("FOOTBALL_DATA_TOKEN is empty");
  if(!dbUrl.startsWith("https://")) throw new Error("FIREBASE_DB_URL must be https://...");
  const db=x=>getJson(`${dbUrl}/${ROOT}/${x}.json`);
  const quiet=(label,p)=>p.catch(e=>{ say(label,"unavailable:",e?.message||String(e)); return null; });
  const [api,official,results,fixtures0,kick0,check0]=await Promise.all([
    quiet("football-data",getJson("https://api.football-data.org/v4/competitions/PL/matches",{headers:{"X-Auth-Token":token,"Accept":"application/json"}})),
    quiet("official list",officialMatches()),
    db("results").then(x=>x||{}), db("fixtures").then(x=>x||{}), db("kickoffs").then(x=>x||{}), db("meta/fixtureCheck")]);
  if(!api&&!official) throw new Error("no fixture source could be reached");

  const now=Math.floor(Date.now()/1000), updates={}, problems=[], changes=[], site=siteFixtures(), final={};
  const second=new Map();
  for(const m of api?.matches||[]){ const id=matchId(m), k=Date.parse(m.utcDate)/1000; if(id&&Number.isFinite(k)) second.set(id,{k,status:m.status}); }
  const {writes,unmapped}=buildUpdates(api?.matches||[],results);
  if(!api) problems.push("football-data.org could not be reached, so no new results were fetched");
  for(const x of unmapped) problems.push(`Result not saved, unknown team name: ${x}`);

  for(const m of site){
    const o=official?.get(m.id), s=second.get(m.id), old=fixtures0[m.id], name=`${m.h} v ${m.a} (MW${m.mw})`;
    let k=o?o.k:s?s.k:old?old.k:m.k;
    const soon=k>now-3*HOUR&&k<now+14*DAY;
    if(official&&!o&&soon) problems.push(`${name} was not found in the Premier League's list`);
    if(!official&&k>now&&k<now+DAY) problems.push(`${name} starts within a day but the Premier League's list could not be checked`);
    if(o&&s&&s.k!==o.k&&soon) say(`note: ${name}: football-data says ${when(s.k)}, using official ${when(o.k)}`);
    const started=(o&&PL_STARTED.has(o.status))||(s&&FD_STARTED.has(s.status))||!!results[m.id]||!!writes[m.id];
    if(started&&k>now) k=old&&old.k<=now?old.k:now-1;
    if(!started&&old&&old.k<=now&&k>now&&!o){ problems.push(`${name}: a later time was offered after kick-off without the Premier League confirming it; kept locked`); k=old.k; }
    if(old&&old.k!==k) changes.push(`${name}: kick-off moved from ${when(old.k)} to ${when(k)}`);
    if(kick0[m.id]&&kick0[m.id]!==k){
      if(started&&kick0[m.id]>now) updates[`kickoffs/${m.id}`]=null;
      else if(soon) problems.push(`${name}: the time set by an admin (${when(kick0[m.id])}) differs from ${when(k)}`);
    }
    final[m.id]=k;
    updates[`fixtures/${m.id}`]={id:m.id,h:m.h,a:m.a,mw:m.mw,k,...(o?{checked:now}:old?.checked?{checked:old.checked}:{})};
  }
  checkScores(site,final,official,results,writes,now,problems);
  for(const [id,r] of Object.entries(writes)) if(final[id]) updates[`results/${id}`]=r;
  /* The database rules close the champion picks when matchweek 3 starts. */
  updates["meta/titleDeadline"]=Math.min(...site.filter(m=>m.mw===3).map(m=>(kick0[m.id]||final[m.id])*1000));
  updates["meta/fixtureCheck"]={at:Date.now(),official:!!official,problems:problems.slice(0,20),
    ...(changes.length?{changes:changes.slice(0,20),changedAt:Date.now()}:{changes:check0?.changes||null,changedAt:check0?.changedAt||null})};
  for(const x of changes) say("changed:",x);
  for(const x of problems) say("PROBLEM:",x);
  say(`${site.length} fixtures · ${Object.keys(writes).length} new results · official list: ${official?official.size:"none"}`);
  if(dry){ say("DRY RUN — nothing written"); return {next:null,problems}; }
  const r=await fetch(`${dbUrl}/${ROOT}.json`,{method:"PATCH",headers:{"Content-Type":"application/json",...await firebaseAuthHeader()},body:JSON.stringify(updates)});
  if(!r.ok) throw new Error(`Firebase write failed ${r.status}: ${(await r.text()).slice(0,300)}`);
  say("Firebase sync complete");
  return {next:nextCheck(site.filter(m=>!results[m.id]&&!writes[m.id]).map(m=>final[m.id]),now),problems};
}

/* Near matches, stay alive for up to 5h20 and then ask the workflow to start
   a fresh run. Problems make the run fail, so GitHub emails the owner. */
const began=Date.now(), looping=process.env.LOOP==="1", LIMIT=5.33*HOUR*1000;
let state=null, failed=false;
for(;;){
  try{ state=await main(); failed=false; }
  catch(err){ failed=true; say("ERROR",err?.message||String(err)); }
  /* Betable prices are an extra: trouble there never stops the results. */
  try{ await updateOdds((process.env.FIREBASE_DB_URL||"").trim().replace(/\/$/,""),ROOT,firebaseAuthHeader,["1","true"].includes(String(process.env.DRY_RUN||"").toLowerCase())); }
  catch(err){ say("prices not updated:",err?.message||String(err)); }
  if(!looping||!state?.next) break;
  const wake=failed?Date.now()+HOUR/2*1000:Math.max(state.next*1000,Date.now()+1000);
  if(wake-began>LIMIT){
    /* Too long for this run: wait out most of it, then hand over. */
    await new Promise(r=>setTimeout(r,Math.max(0,began+LIMIT-Date.now())));
    break;
  }
  say("next check:",when(Math.floor(wake/1000)));
  await new Promise(r=>setTimeout(r,wake-Date.now()));
}
if(looping&&state?.next&&process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,"again=true\n");
if(failed||state?.problems?.length) process.exitCode=1;
