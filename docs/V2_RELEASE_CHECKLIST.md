# V2 release checklist (progress tracker)

Single source of progress for Version 2 (Firebase multi-user).

**Stage status:** Not started · In progress · Blocked · Verified complete  

**Criterion kinds:**

- **Dev** — required for development acceptance of that stage (emulator / synthetic / branch)
- **Prod** — required for church-project cutover or publication; tracked here but **does not block** unrelated Dev stages
- **Blocked** — cannot proceed until an external dependency clears (listed in totals separately)

Evidence labels: **Automated** · **Simulated browser** · **Physical PC/iPad** · **Ops** · **Docs inspect**

Rules: implementation alone is not a pass; preserve earlier verified evidence unless a later change affects that behaviour (see [Retest policy](#retest-policy)); do not invent a completion percentage.

---

## Progress summary (updated 2026-12-07)

| Measure | Value |
|---|---|
| **Verified stages / 8** | **5 / 8** (stages 1, 3, 4, 5, 6) |
| **Dev criteria verified / total Dev** | **32 / 34** |
| **Prod criteria verified / total Prod** | **0 / 21** |
| **Blocked criteria** | **0** (none waiting on a hard stop inside Dev work; Prod items await owner) |
| **Current work** | Stage 7 physical delta for Build 2026-12-07.11 (Help / App Information only) |
| **Blockers** | None for remaining independent Dev checks. Prod stages 2 and 8 await church Firebase console owner. |
| **Next action** | Physical: Help + App Information + build string on PC/iPad for Build 2026-12-07.11 only ([delta](#build-2026-12-0711-delta)). Owner: answer the eight stage-2 console questions. |

Links: PC `http://localhost:4173/?emulator=1` · iPad `http://192.168.2.247:4173/?emulator=1` · Branch `feature/firebase-multi-user` @ `8418ab0`+ (checklist updates) · Emulator project `demo-tjckw-recorder`

---

## Build 2026-12-07.11 delta

Commit `d331de5` packages the 2026-12-07 V2 work and adds release-verification Help wording.

### What actually changed for end users in .11 (vs behaviour already on device from .6–.10)

| Change | User-visible? | Physical check required? |
|---|---|---|
| Database-mode **Help** body (shared database, Save, JSON backup) while Drive V1 Help is kept for sandbox | Yes | **Yes — Help only** |
| Settings **App Information** database blurb | Yes | **Yes — App Information only** |
| Build string / CSS cache bump to `.11` | Yes (label) | Confirm build string when opening Help (one glance) |
| Live attendance sync, report denominators, roster badges/order, matching service dropdown, unused `v2.cache` | No new behaviour in .11 (landed in .6–.10) | **No full retest** — prior physical evidence retained |

### Physical-device checks required by .11 (exhaustive)

1. Header shows **Build 2026-12-07.11** on PC and on iPad.  
2. In emulator mode, **Help** describes the shared database and that JSON exports are backups (not day-to-day Import from Drive).  
3. Settings → **App Information** shows the database blurb.  
4. Logo still visible.

Do **not** re-run layout, service-type, attendance-figure, matching-list, or live-Save suites solely because the build number changed.

### Retest policy

| Prior evidence | Still valid? | Why |
|---|---|---|
| Physical layout; Sabbath types; attendance figures; matching lists; live Save Attendance | **Yes** | .11 did not change those code paths |
| Automated npm / rules on .11 | **Yes** | Re-run 2026-12-07 after checklist refine: `npm test` 198 ok |
| Simulated Help / dropdown / ranking | **Yes** | Reconfirmed Help on .11 in IDE browser 2026-12-07 |
| Repeat a check only if | — | A later commit touches that feature, or a regression is reported |

---

## Stage 1 — Development branch and app review

**Status:** Verified complete  

**Dev criteria:** 7 / 7 verified · **Prod criteria:** 0 / 0 · **Blocked:** 0

### Dev acceptance criteria

- [x] Work lives on `feature/firebase-multi-user` (not merged to `main`)
- [x] `APP_BUILD` and header agree on Build 2026-12-07.11
- [x] `npm test` passes (198 ok; reconfirmed 2026-12-07)
- [x] `npm run test:rules` passes (86 ok on isolated ports 8085 / 4600)
- [x] Emulator export present and gitignored; pre-demo backup kept
- [x] Database-mode Help / App Information implemented; Drive V1 Help preserved (automated + simulated)
- [x] Release checkpoint commit on the feature branch (`d331de5` and follow-ups)

### Prod requirements

_(none for this stage)_

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Branch / commits | git | 2026-12-07 | `d331de5`, checklist `8418ab0` |
| npm test 198; rules 86 | Automated | 2026-12-07 | 2026-12-07.11 |
| Help database body; Drive body retained; logo | Simulated browser | 2026-12-07 | 2026-12-07.11 |
| emulator-data + pre-demo + checkpoint backups | Ops | 2026-12-07 | gitignored |

### Remaining / next

Stage Dev-complete. Physical Help glance lives under stage 7 (delta only).

---

## Stage 2 — Church-owned Firebase configuration

**Status:** In progress  

**Dev criteria:** 3 / 3 verified · **Prod criteria:** 0 / 7 · **Blocked:** 0

### Dev acceptance criteria

- [x] `firebase-config.example.js` documents the web config shape
- [x] Gitignored local `firebase-config.js` present with `projectId` `tjckw-service-membership` (inspected; secrets not committed)
- [x] Emulator Auth/Firestore documented and running for Dev (`demo-tjckw-recorder`, ports 9099 / 8080)

### Prod requirements (owner / console — do not block stages 1, 3–7 Dev)

- [ ] Project owner account is the church-owned Google account
- [ ] Billing plan is **Spark**
- [ ] Firestore location is **northamerica-northeast2 (Toronto)** or a documented fallback
- [ ] Authentication → Google enabled
- [ ] Authorized domains include `victorwkliu.github.io` (or the agreed live host) and `localhost`
- [ ] `firestore.rules` (+ indexes) published to this project
- [ ] First administrator approved; Settings → **Set up administrator list** completed once

### Exact console information / owner actions needed

Please reply with these facts (or screenshots outside git). No secrets or API keys.

1. **Project ID** shown in Firebase Project settings (confirm `tjckw-service-membership` or the final id).  
2. **Owner email** of the Firebase project.  
3. **Spark** plan: yes/no.  
4. **Firestore location** string from the console.  
5. **Authentication → Sign-in method → Google**: Enabled yes/no.  
6. **Authentication → Settings → Authorized domains**: list (must include live host + `localhost`).  
7. **Firestore → Rules**: last publish time / whether repo `firestore.rules` was deployed.  
8. **First admin**: UID or email approved with role Administrator; whether **Set up administrator list** was pressed.

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Example + local config + `docs/FIREBASE_SETUP.md` | Docs inspect | 2026-12-07 | — |
| Emulators up | Ops | 2026-12-07 | ports listening |
| Console Prod items | — | — | **Unverified** |

### Remaining / next

Dev subset done. Prod subset waits on owner answers above. **Does not block** stages 3–7 Dev work.

---

## Stage 3 — JSON-to-database collections

**Status:** Verified complete  

**Dev criteria:** 4 / 4 verified · **Prod criteria:** 0 / 2 · **Blocked:** 0

### Dev acceptance criteria

- [x] Collections documented (`docs/DATA_MODEL.md`)
- [x] Synthetic/demo JSON imports through the normal import workflow (emulator)
- [x] Emulator holds 13 members, 13 services, 13 attendance markers, 87 present (verified REST 2026-12-07)
- [x] Import / model automated coverage

### Prod requirements

- [ ] Official church JSON dry-run import authorized and executed
- [ ] Official counts reconciled to Drive JSON

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Demo import + counts | Ops / REST | 2026-12-07 | demo-tjckw-recorder |
| Import/model tests | Automated | 2026-12-07 | npm test |

### Remaining / next

Prod import deferred (policy). No Dev remaining work.

---

## Stage 4 — Individual-record updates

**Status:** Verified complete  

**Dev criteria:** 5 / 5 verified · **Prod criteria:** 0 / 1 · **Blocked:** 0

### Dev acceptance criteria

- [x] Per-record Firestore saves (emulator) without full-file overwrite
- [x] Unsaved edits survive remote snapshots (harness)
- [x] Connected browsers receive saved attendance without full reload
- [x] Future / unrecorded services excluded from % and averages (automated + simulated)
- [x] Physical: both devices updated after Save Attendance (carried forward; behaviour unchanged in .11)

### Prod requirements

- [ ] Same live-update behaviour confirmed against the church cloud project (not emulator)

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Conflict / attendance harnesses | Automated | 2026-12-07 | firebase-client.test.js |
| Dec 12 excluded from basis; last = Dec 5 AM | Simulated browser | 2026-12-07 | 2026-12-07.11 |
| Noah mark → live second tab → revert | Simulated browser | 2026-12-07 | 2026-12-07.11 |
| Live Save Attendance on real PC/iPad | Physical PC/iPad | 2026-12-07 | pre-.11; still valid per retest policy |

### Remaining / next

Optional Prod cloud confirmation later. No .11 physical retest of attendance sync required.

---

## Stage 5 — Permissions and conflict handling

**Status:** Verified complete  

**Dev criteria:** 4 / 4 verified · **Prod criteria:** 0 / 2 · **Blocked:** 0

### Dev acceptance criteria

- [x] Pending / disabled cannot read church records (rules + client)
- [x] Viewer cannot edit; role composition (client harness)
- [x] Administrator list safeguards (rules suite)
- [x] Concurrent attendance / member merge (client harness)

### Prod requirements

- [ ] Viewer / pending behaviour confirmed on a physical device against the target environment
- [ ] Two-device conflict scenario signed off on physical devices (beyond attendance live sync)

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Client role / pending / disabled tests | Automated | 2026-12-07 | firebase-client.test.js |
| 86 rules checks | Automated | 2026-12-07 | test:rules |
| Victor admin + pending tester in emulator | Ops | 2026-12-07 | demo-tjckw-recorder |

### Remaining / next

Prod physical permission matrix optional for cutover; does not reopen Dev.

---

## Stage 6 — Synchronization, backup and recovery

**Status:** Verified complete  

**Dev criteria:** 4 / 4 verified · **Prod criteria:** 0 / 3 · **Blocked:** 0

### Dev acceptance criteria

- [x] Live attendance sync between sessions (physical + simulated)
- [x] Matching service lists when filters match (physical carried forward; simulated .9+ parity)
- [x] Emulator export / import restore path works
- [x] Administrator complete-backup path works on emulator (`exportScope` complete; stamp includes 13 members / 13 services)

### Prod requirements

- [ ] Backup JSON file stored in church restricted Drive folder
- [ ] Restore-from-backup rehearsal signed off
- [ ] Sync behaviour confirmed on church cloud project

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Matching lists; live Save | Physical PC/iPad | 2026-12-07 | carried forward |
| Dropdown parity / live mark | Simulated browser | 2026-12-07 | .9–.11 |
| Export; restart `--import`; re-export 14:59 | Ops | 2026-12-07 | emulator-data |
| `ChurchCloud.stampExport` complete backup, 13/13 | Simulated browser | 2026-12-07 | 2026-12-07.11 Victor admin |

### Remaining / next

Prod: file a real backup JSON into church Drive when cutover approaches. Dev complete.

---

## Stage 7 — PC/iPad acceptance testing

**Status:** In progress  

**Dev criteria:** 5 / 7 verified · **Prod criteria:** 0 / 0 · **Blocked:** 0  

(Physical acceptance is Dev-track for shipping confidence; not church-console Prod.)

### Dev acceptance criteria

- [x] Physical: layout acceptable
- [x] Physical: Sabbath service types correct
- [x] Physical: attendance figures correct after fixes
- [x] Physical: matching service lists PC ↔ iPad
- [x] Physical: live updates after Save Attendance
- [ ] Physical: Build **2026-12-07.11** string visible (delta)
- [ ] Physical: Help + App Information show database-mode wording (delta)

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Layout; types; figures; lists; live Save | Physical PC/iPad | 2026-12-07 | conversation; retained |
| .11 Help / App Information | Simulated browser | 2026-12-07 | IDE only — **not physical** |

### Remaining / next

Only the [.11 delta](#build-2026-12-0711-delta) physical checks. No full regression suite.

---

## Stage 8 — Official migration and production publication

**Status:** Not started  

**Dev criteria:** 0 / 0 · **Prod criteria:** 0 / 6 · **Blocked:** 0

### Prod requirements

- [ ] Official JSON backup outside git
- [ ] Security migration dry run clean on target project
- [ ] Rules deploy + migration only with explicit authorization
- [ ] Official import / count sign-off
- [ ] Production publication from agreed commit
- [ ] Rollback path rehearsed (`checkpoint/production-2026-11-11.6`)

### Evidence

Intentionally not run (no merge / deploy / official migrate this session).

### Remaining / next

Do not start until stages 2 Prod and 7 delta are done and the owner authorizes.

---

## Criteria totals (measurable)

| Stage | Status | Dev verified / Dev total | Prod verified / Prod total | Blocked |
|---|---|---:|---:|---:|
| 1 Development branch | Verified complete | 7 / 7 | 0 / 0 | 0 |
| 2 Firebase configuration | In progress | 3 / 3 | 0 / 7 | 0 |
| 3 JSON → collections | Verified complete | 4 / 4 | 0 / 2 | 0 |
| 4 Individual-record updates | Verified complete | 5 / 5 | 0 / 1 | 0 |
| 5 Permissions & conflicts | Verified complete | 4 / 4 | 0 / 2 | 0 |
| 6 Sync, backup, recovery | Verified complete | 4 / 4 | 0 / 3 | 0 |
| 7 PC/iPad acceptance | In progress | 5 / 7 | 0 / 0 | 0 |
| 8 Official migration / publish | Not started | 0 / 0 | 0 / 6 | 0 |
| **Overall** | — | **32 / 34** | **0 / 21** | **0** |

---

## Session notes (append-only)

- **2026-12-07 — Checklist refined.** Dev vs Prod criteria separated; measurable verified/total counts; Build .11 delta limited to Help / App Information / build string. `npm test` reconfirmed 198 ok. Stages 1, 3, 4, 5, 6 Verified complete for Dev. Admin backup stamp verified on emulator. No merge / deploy / official migrate.
