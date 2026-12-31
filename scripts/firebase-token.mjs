/* Exchanges the FIREBASE_SERVICE_ACCOUNT secret for a short-lived token, so
   the GitHub Actions can write once the database rules block everyone else. */
import { createSign } from "node:crypto";

export async function firebaseAuthHeader(){
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || "";
  if (!raw.trim()) throw new Error("FIREBASE_SERVICE_ACCOUNT secret is missing");
  let sa;
  try { sa = JSON.parse(raw); }
  catch { throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid JSON"); }
  const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const body = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({
    iss: sa.client_email, aud: sa.token_uri, iat, exp: iat + 3600,
    scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email"
  });
  const assertion = body + "." + createSign("RSA-SHA256").update(body).sign(sa.private_key, "base64url");
  const r = await fetch(sa.token_uri, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  if (!r.ok) throw new Error(`Google sign-in failed: HTTP ${r.status}`);
  return { Authorization: "Bearer " + (await r.json()).access_token };
}
