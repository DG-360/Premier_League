/* Local account tool. Run on your own computer, never in GitHub Actions
   (this repo's Actions logs are public).

     node accounts.mjs copy-old [--apply]    copy data from the old database
     node accounts.mjs migrate [--apply]     give existing players real logins
     node accounts.mjs keep-passwords [--apply]   let players use their old passwords
     node accounts.mjs make-admin <name>
     node accounts.mjs set-password <name>   new temporary password
     node accounts.mjs delete-login <name>   after removing a player in the app

   Needs GOOGLE_APPLICATION_CREDENTIALS and FIREBASE_DB_URL. */
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { createHash, randomInt } from "node:crypto";
import { mkdirSync, appendFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [cmd, ...rest] = process.argv.slice(2);
const apply = rest.includes("--apply");
const name = rest.filter(x => !x.startsWith("--")).join(" ");
const databaseURL = process.env.FIREBASE_DB_URL;
if (!databaseURL) throw new Error("Set FIREBASE_DB_URL first");

const emulated = !!process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (emulated !== !!process.env.FIREBASE_DATABASE_EMULATOR_HOST)
  throw new Error("Set both emulator variables or neither");
initializeApp(emulated ? { projectId: "demo-ucl", databaseURL } : { credential: applicationDefault(), databaseURL });
const auth = getAuth(), root = getDatabase().ref("pl2627");

/* Must match loginEmail() in index.html. */
const normal = n => String(n).trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase();
const email = n => "u-" + createHash("sha256").update("pl2627-login::" + normal(n)).digest("hex").slice(0, 40) + "@pl2627.example.com";

const CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
const tempPassword = () => Array.from({ length: 14 }, () => CHARS[randomInt(CHARS.length)]).join("");
function savePassword(n, pw){
  const dir = join(homedir(), ".pl-accounts"), file = join(dir, "temp-passwords.txt");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(file, `${n}\t${pw}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}
const find = p => p.catch(e => { if (e.code === "auth/user-not-found") return null; throw e; });
const getPlayers = async () => (await root.child("players").get()).val() || {};
async function playerId(){
  const hits = Object.entries(await getPlayers()).filter(([, p]) => normal(p.name) === normal(name));
  if (hits.length !== 1) throw new Error(`Found ${hits.length} players named "${name}"`);
  return hits[0][0];
}

async function migrate(){
  const players = await getPlayers(), seen = new Map();
  for (const [pid, p] of Object.entries(players)){
    if (!p?.name) throw new Error(`Player ${pid} has no name; fix this first`);
    if (pid.length > 128) throw new Error(`Player id too long: ${pid}`);
    if (seen.has(normal(p.name))) throw new Error(`Two players share the name "${p.name}"; rename one first`);
    seen.set(normal(p.name), pid);
  }
  for (const [pid, p] of Object.entries(players)){
    const old = await find(auth.getUser(pid));
    if (old){
      if (old.email !== email(p.name)) throw new Error(`${p.name}: login exists with a different email`);
      console.log(`already done: ${p.name}`); continue;
    }
    if (!apply){ console.log(`would create: ${p.name}`); continue; }
    const pw = tempPassword(), file = savePassword(p.name, pw);
    await auth.createUser({ uid: pid, email: email(p.name), password: pw });
    console.log(`created: ${p.name} (temporary password saved in ${file})`);
  }
  if (!apply) console.log("Preview only. Add --apply to create the logins.");
}

/* Copies the old open database here, leaving out password hashes and the old
   admin key. Strangers could write to the old one, so ids and images are checked. */
const OLD = "https://world-cup-2026-predictio-7c7b2-default-rtdb.firebaseio.com/pl2627.json";
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/;
function checkKeys(o, path){
  if (!o || typeof o !== "object") return;
  for (const [k, v] of Object.entries(o)){
    if (!/^[A-Za-z0-9_-]+$/.test(k)) throw new Error(`Suspicious key in old data: ${path}/${JSON.stringify(k)}`);
    checkKeys(v, path + "/" + k);
  }
}
async function copyOld(){
  const r = await fetch(OLD);
  if (!r.ok) throw new Error(`Could not read the old database: HTTP ${r.status}`);
  const d = await r.json();
  if (!d?.players) throw new Error("The old database has no players");
  checkKeys(d, "pl2627");
  for (const [id, m] of Object.entries(d.fixtures || {})) if (m.id !== id) throw new Error(`Suspicious fixture: ${id}`);
  const images = (o, get, drop) => { for (const k of Object.keys(o || {})) if (get(k) != null && !(IMAGE.test(get(k)) && get(k).length <= 120000)){ console.log(`skipped a bad image: ${k}`); drop(k); } };
  for (const p of Object.values(d.players)) delete p.pw;
  images(d.players, k => d.players[k].photo, k => delete d.players[k].photo);
  images(d.crests, k => d.crests[k], k => delete d.crests[k]);
  if (d.meta) { delete d.meta.adminHash; delete d.meta.adminPasswordReset20260904; }
  delete d.admins; delete d.removed;
  const count = Object.entries(d).map(([k, v]) => `${k} ${Object.keys(v).length}`).join(", ");
  if (Object.keys(await getPlayers()).length && !rest.includes("--overwrite"))
    throw new Error("The new database already has players. Add --overwrite to replace the copied data");
  console.log(`${apply ? "Copying" : "Would copy"}: ${count}`);
  if (apply) await root.update(d);
}

/* Imports the old password fingerprints into Firebase Authentication, so every
   player signs in as before. Firebase re-hashes each one at the next sign-in. */
async function keepPasswords(){
  const r = await fetch(OLD.replace(".json", "/players.json"));
  if (!r.ok) throw new Error(`Could not read the old database: HTTP ${r.status}`);
  const old = await r.json(), users = [];
  for (const [uid, p] of Object.entries(await getPlayers())){
    if (!old[uid]) { console.log(`not in the old database, left alone: ${p.name}`); continue; }
    if (old[uid].name !== p.name || !/^[0-9a-f]{64}$/.test(old[uid].pw || "")) throw new Error(`${p.name}: old login data is not usable`);
    users.push({ uid, email: email(p.name), passwordHash: Buffer.from(old[uid].pw, "hex"), passwordSalt: Buffer.from("pl2627::") });
  }
  console.log(`${apply ? "Restoring" : "Would restore"} old passwords for ${users.length} players`);
  if (!apply) return;
  const done = await auth.importUsers(users, { hash: { algorithm: "SHA256", rounds: 1 } });
  if (done.failureCount) throw new Error(done.errors.map(e => `${users[e.index].uid}: ${e.error.message}`).join("; "));
  console.log(`restored: ${done.successCount}`);
}

const commands = {
  migrate, "copy-old": copyOld, "keep-passwords": keepPasswords,
  "make-admin": async () => {
    const pid = await playerId();
    if (!await find(auth.getUser(pid))) throw new Error("That player has no login yet; run migrate first");
    await root.child("admins/" + pid).set(true); console.log(`${name} is now an admin`);
  },
  "set-password": async () => {
    const pid = await playerId(), pw = tempPassword(), file = savePassword(name, pw);
    await auth.updateUser(pid, { password: pw });
    console.log(`New temporary password saved in ${file}`);
  },
  "delete-login": async () => {
    const u = await find(auth.getUserByEmail(email(name)));
    if (!u) throw new Error("No login found for that name");
    if ((await root.child("players/" + u.uid).get()).exists()) throw new Error("Remove the player in the app first");
    await auth.deleteUser(u.uid); console.log("Login deleted");
  }
};
try {
  if (!commands[cmd] || (!name && !["migrate", "copy-old", "keep-passwords"].includes(cmd))) throw new Error("See the top of accounts.mjs for usage");
  await commands[cmd](); process.exit(0);
} catch (e){ console.error("ERROR:", e.message); process.exit(1); }
