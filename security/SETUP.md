# Secure login

This app uses the Firebase project `cppl2027`, under `pl2627`. The database rules
for both leagues are in one file in the `champions_league` repo:
`security/database.rules.json`.

- GitHub Actions need the secrets `TK2` and `FIREBASE_SERVICE_ACCOUNT`. The second
  is a master key: never put it in chat, this repo or OneDrive.
- `accounts.mjs` copies the old data, creates logins, sets admins and resets
  passwords. Its usage is at the top of the file.
- Kick-off times come from the Premier League's own feed. Sync tests:
  `node scripts/sync.test.mjs`.

Names and predictions can still be read by anyone who queries the database
directly. The old database still holds the old password hashes.
