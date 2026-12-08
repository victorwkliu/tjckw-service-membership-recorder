# Firebase setup for Version 2

The live GitHub Pages site stays on the production checkpoint until this branch is accepted and merged. Development uses the Firebase emulators and the fictional file `synthetic/seed-church.json`. Do not put church records, service-account keys, or private backups in this repository.

## Architecture

- Cloud Firestore Standard, Spark (no Blaze billing)
- Firebase Authentication with Google Sign-In
- Preferred live frontend: Firebase Hosting site `tjckw-service-membership-recorder` → `https://tjckw-service-membership-recorder.web.app/`
- Existing GitHub Pages frontend remains available until Hosting is verified (do not redirect or delete Pages yet)
- Existing church Google Drive folder for JSON backups
- Church-owned Google account as the Firebase project owner
- Database region: **Toronto (`northamerica-northeast2`)**
- If Toronto is not offered for the product, use Montreal (`northamerica-northeast1`)

The web app config is public client config (not a service-account key). Keep `firebase-config.js` in the app folder for Hosting and Pages. Canonical live URL is defined once in `app-config.js`.

## Local emulator

1. Install [Node.js](https://nodejs.org/), the [Firebase CLI](https://firebase.google.com/docs/cli), and a Java JDK (the Firestore emulator requires Java).
2. From this folder run `npx firebase-tools emulators:start --project demo-tjckw-recorder`.
3. In another terminal run `npm run serve` and open `http://127.0.0.1:4173/?emulator=1`.
4. Sign in with Google. The Auth emulator shows a test account picker.
5. The first account is pending and cannot read church data. In the Emulator UI, open Firestore → `users` → that user id, and set `status` to `approved` and `roles` to `["administrator"]`.
6. Reload. Use **Load synthetic demo** in Settings. Do not import the real church JSON here.

`?sandbox=1` opens the previous file-based app for layout checks. That mode is not the official multi-user store.

Once `firebase-config.js` is present, `http://localhost:4173/?cloud=1` uses the church Cloud Firestore project. `?emulator=1` still forces the local emulators. Do not import the official church JSON from this page.

## Console steps for the church Google account

Pause here until the project owner can sign in to the Firebase console.

1. Open [Firebase console](https://console.firebase.google.com/) with the church-owned Google account.
2. Create a project, for example `tjckw-service-membership`. Leave Google Analytics off.
3. Confirm the plan is **Spark**.
4. Build → Authentication → Get started → Sign-in method → enable **Google**. Set a support email on that church account.
5. Authentication → Settings → Authorized domains → keep `localhost`, `127.0.0.1`, `victorwkliu.github.io`, and ensure `tjckw-service-membership-recorder.web.app` (and `*.web.app` / `*.firebaseapp.com` if listed) are present before Hosting cutover. Google sign-in on iPad needs this Hosting domain; LAN IP is not enough.
6. Build → Firestore Database → Create database.
   - Edition: **Standard**
   - Location: **northamerica-northeast2 (Toronto)**. This cannot be changed later.
   - Start in production mode. Then publish `firestore.rules` from this folder with `npx firebase-tools deploy --only firestore:rules,firestore:indexes --project YOUR_PROJECT_ID`.
7. Project settings → Your apps → Web app. Copy the config into `firebase-config.js` as `window.FIREBASE_WEB_CONFIG`.
8. Deploy or open the Version 2 site. Sign in once with the owner’s Google account. The app creates `users/{uid}` with `status: "pending"`.
9. In the console, open that user document and set:
   - `status`: `approved`
   - `roles`: `["administrator"]`
   The console write bypasses security rules, which is how the first administrator is created. After that, use Settings → Authorized users.
10. Add other people by having them sign in, then approving them and assigning roles. One person may have several roles.

Roles: `administrator`, plus the editable roles in Settings → Roles & Permissions (the presets are membership recorder, service recorder, attendance recorder, service and attendance recorder, board member, and viewer). Administrator is built in and cannot be edited or removed.

A pending or disabled account can read only its own user profile. It cannot read members, services, attendance, families, settings, board minutes, or audit logs.

### Administrator list (Build .9)

After the first administrator exists, open Settings → Authorized users and press **Set up administrator list** once. From then on, adding or removing an administrator updates `adminRegistry/app` and writes its audit entries in the same save, and the app can never be left without an approved administrator. See `docs/DATA_MODEL.md`.

For a project that already has data, follow `docs/SECURITY_MIGRATION.md` and `docs/DEV_DEPLOYMENT_CHECKLIST.md`.

## Backups

Settings → Download complete backup JSON (administrators only). The file name is `church-recorder-backup-YYYY-MM-DD_HHmmss.json`, using America/Toronto. Move the download into the church Google Drive folder. Spark does not include a paid managed-backup product; the JSON file is the recovery copy.

A non-administrator who has been granted the export action downloads `church-recorder-restricted-export-*.json` instead. It is labelled as a restricted export, is not a backup, and cannot be imported.

## Free-tier note

Spark Firestore quotas are currently on the order of 50,000 reads, 20,000 writes, and 20,000 deletes per day. Confirm the current numbers in the Firebase console before production use. The app listens to member, family, service, and settings documents, and loads attendance by service date instead of subscribing to every attendance mark. Settings shows a session read/write estimate. A representative two-person synthetic test stays far inside those daily limits. A one-time migration reads and writes each official record about once.
