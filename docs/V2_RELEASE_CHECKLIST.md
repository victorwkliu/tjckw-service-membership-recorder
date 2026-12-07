# V2 release checklist (progress tracker)

Single source of progress for Version 2 (Firebase multi-user). Status values: **Not started** · **In progress** · **Blocked** · **Verified complete**.

Evidence labels used below:

- **Automated** — `npm test` / `npm run test:rules` / harness assertions
- **Simulated browser** — IDE Chromium or Playwright against emulator hosts
- **Physical PC/iPad** — user-confirmed on real devices in conversation

Do not treat implementation alone as a pass. Items without dated evidence stay unchecked. Partially completed stages stay **In progress**.

**Progress summary (2026-12-07):** Verified complete **0 / 8**. Current stage: **1 — Development branch and app review** (In progress). Blockers: church Firebase console steps and official migration are not verified; Build **2026-12-07.11** awaits physical PC/iPad confirmation. Next action: physical acceptance of Build 2026-12-07.11 on PC and iPad, then continue stage 2 console verification when the project owner is available.

---

## Stage 1 — Development branch and app review

**Status:** In progress

### Acceptance criteria

- [x] Work lives on `feature/firebase-multi-user` (not merged to `main`)
- [x] Current reviewed build label is present in the app (`APP_BUILD` and header agree)
- [x] `npm test` passes on that build
- [x] `npm run test:rules` passes on isolated emulator ports
- [x] Emulator demo data export exists and is gitignored (`emulator-data/`)
- [x] Pre-demo backup kept separately (`emulator-backups/pre-demo-2026-12-07-1245`)
- [x] Database-mode Help / App Information wording updated; Drive V1 help preserved
- [ ] Physical PC and iPad load Build **2026-12-07.11** and match each other (same build string)

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Branch pushed, commit `d331de5` | Automated / git | 2026-12-07 | 2026-12-07.11 |
| `npm test` — 198 ok | Automated | 2026-12-07 | 2026-12-07.11 |
| `npm run test:rules` — 86 passed, 0 failed (ports 8085 / 4600) | Automated | 2026-12-07 | 2026-12-07.11 |
| Live attendance range, report denominators, roster order, dropdown parity, `v2.cache` unused | Automated + simulated browser | 2026-12-07 | .6–.11 |
| Help shows database body in official/emulator mode; Drive body retained | Simulated browser | 2026-12-07 | 2026-12-07.11 |
| Emulator export + checkpoint backup after release checks | Ops | 2026-12-07 | export 14:59 |

### Remaining work and blockers

- Physical confirmation that both devices show **Build 2026-12-07.11** (earlier physical passes were on older builds; see stage 7).
- No blocker for continuing automated work.

### Next action

User: reload PC and iPad onto Build 2026-12-07.11 and confirm the build string. Agent: update this stage when that confirmation arrives.

---

## Stage 2 — Church-owned Firebase configuration

**Status:** In progress

### Acceptance criteria

- [x] Local `firebase-config.example.js` documents the web config shape
- [x] Local gitignored `firebase-config.js` exists with project id `tjckw-service-membership` (inspected 2026-12-07; keys not committed)
- [ ] Firebase project owned by the church Google account is confirmed in the console
- [ ] Plan is Spark; region Toronto (`northamerica-northeast2`) or documented fallback
- [ ] Authentication → Google enabled; authorized domains include the live site host and `localhost`
- [ ] Firestore created; `firestore.rules` and indexes published to that project
- [ ] First administrator approved and administrator list set up in that project
- [ ] Production / cloud sign-in against the church project verified (not only emulator)

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Example + local config files present; setup docs in `docs/FIREBASE_SETUP.md` | Code / docs inspect | 2026-12-07 | — |
| Emulator project `demo-tjckw-recorder` runs Auth 9099 + Firestore 8080 | Ops | 2026-12-07 | ongoing |
| Console ownership, Spark, region, domains, rules deploy, first admin on church project | — | — | **Unverified** |

### Remaining work and blockers

- **Blocker for production:** console and first-admin steps have no dated verification in this tracker.
- Emulator admin (Victor Liu) does not count as church-project configuration.

### Next action

Project owner: complete and confirm console steps in `docs/FIREBASE_SETUP.md`. Agent: mark criteria only after evidence is provided.

---

## Stage 3 — JSON-to-database collections

**Status:** In progress

### Acceptance criteria

- [x] Data model documents collections used by V2 (`docs/DATA_MODEL.md`)
- [x] Synthetic / demo JSON can be imported into the emulator through the normal import workflow
- [x] Emulator holds expected demo counts after import and later attendance (13 members, 13 services, attendance markers)
- [x] Import dry-run and verification paths covered by automated tests
- [ ] Official church JSON dry-run import against the church (or dedicated) project — **not authorized / not run**
- [ ] Official counts reconciled to Drive JSON — **not run**

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Demo import + emulator counts (13 / 13 / 13 markers / 87 present) | Ops + REST | 2026-12-07 | demo-tjckw-recorder |
| Import verification / model tests | Automated | 2026-12-07 | npm test |
| Official JSON migration | — | — | **Unverified (deferred)** |

### Remaining work and blockers

- Official import blocked until stage 2 is verified and migration is explicitly authorized.
- Do not treat synthetic import as official migration.

### Next action

Keep using synthetic/emulator data only. When authorized, dry-run official JSON per `docs/SECURITY_MIGRATION.md` / import docs.

---

## Stage 4 — Individual-record updates

**Status:** In progress

### Acceptance criteria

- [x] Saving a member, service or attendance write updates Firestore (emulator) without full-file overwrite
- [x] Unsaved local edits survive remote snapshots (attendance and member harnesses)
- [x] Connected browsers receive saved attendance without a full page reload
- [x] Future / unrecorded services excluded from attendance percentages and report averages (synthetic)
- [ ] Physical PC and iPad confirm individual-record edits (beyond attendance) on Build 2026-12-07.11

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Conflict / merge / attendance editor harnesses | Automated | 2026-12-07 | firebase-client.test.js |
| Live attendance listener + report basis | Automated + simulated browser | 2026-12-07 | .6–.11 |
| Physical: both devices updated after Save Attendance | Physical PC/iPad | 2026-12-07 | user-confirmed (pre-.11 builds) |
| Synthetic Save Attendance (Noah mark then revert) + live second browser | Simulated browser | 2026-12-07 | 2026-12-07.11 |

### Remaining work and blockers

- Physical confirmation of non-attendance record edits on .11 not recorded.
- Attendance live-update physical pass is carried forward but was not re-confirmed on .11.

### Next action

Physical: after loading .11, edit/save attendance (and optionally one member field) on one device and confirm the other. Update evidence here.

---

## Stage 5 — Permissions and conflict handling

**Status:** In progress

### Acceptance criteria

- [x] Pending / disabled accounts cannot read church records (rules + client harness)
- [x] Viewer cannot edit; recorder and administrator capabilities compose as designed (harness)
- [x] Administrator list cannot be left empty; demotion safeguards (rules suite)
- [x] Concurrent attendance / member edit merge behaviour covered by harnesses
- [ ] Physical: Viewer and pending account behaviour confirmed on PC or iPad
- [ ] Physical: conflict or concurrent edit scenario confirmed on two real devices

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Role / pending / disabled / export scope tests | Automated | 2026-12-07 | firebase-client.test.js |
| 86 Firestore rules checks including admin list and migration dry-run | Automated | 2026-12-07 | test:rules |
| Emulator: Victor Liu approved Administrator; pending `ipad.tester@example.test` | Ops / REST | 2026-12-07 | demo-tjckw-recorder |
| Physical Viewer / pending / conflict | — | — | **Unverified** |

### Remaining work and blockers

- Physical permission matrix not confirmed.
- No evidence of physical two-device conflict resolution beyond attendance live sync.

### Next action

When convenient: sign in as Viewer (or pending) on one device and confirm empty/read-only behaviour; record build and date here.

---

## Stage 6 — Synchronization, backup and recovery

**Status:** In progress

### Acceptance criteria

- [x] Live attendance synchronization between connected sessions (physical + simulated)
- [x] Service dropdown lists the same services on both browsers when filters match (fix for selection-dependent list; simulated parity on .9+)
- [x] Emulator Auth+Firestore export / import restore path works
- [x] Recovery and backup procedures documented (`docs/RECOVERY.md`, `docs/FIREBASE_SETUP.md`)
- [ ] Administrator complete backup JSON downloaded and stored in church Drive (this session)
- [ ] Restore-from-backup rehearsal on emulator or disposable project signed off
- [ ] Physical confirmation of matching lists and sync on Build 2026-12-07.11

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Physical: matching service lists; live updates after Save Attendance | Physical PC/iPad | 2026-12-07 | user-confirmed (carried forward) |
| Simulated: identical dropdowns with different selections; live mark to second tab | Simulated browser | 2026-12-07 | .9–.11 |
| Emulator export; restart `--import=emulator-data`; re-export | Ops | 2026-12-07 | 14:59 export |
| Backup download / Drive filing / restore rehearsal | — | — | **Unverified** |

### Remaining work and blockers

- Backup/restore still documentation-level until a dated rehearsal is recorded.
- Physical re-check on .11 pending (stage 1 / 7).

### Next action

After .11 physical load: confirm lists and sync still match. Separately, run one administrator backup download on emulator and note the filename/date here (no official records).

---

## Stage 7 — PC/iPad acceptance testing

**Status:** In progress

### Acceptance criteria

- [x] Physical: layout acceptable (user-confirmed)
- [x] Physical: service types (Sabbath Morning / Afternoon / ESSC) correct (user-confirmed)
- [x] Physical: attendance figures correct after fixes (user-confirmed after Build .6-era work)
- [x] Physical: matching service lists across PC and iPad (user-confirmed)
- [x] Physical: live updates after Save Attendance (user-confirmed)
- [ ] Physical: Build **2026-12-07.11** loaded on both devices
- [ ] Physical: Help shows database-mode instructions (not obsolete Drive-only steps) in emulator/cloud mode
- [ ] Physical: roster row content (name + one status badge; order stable while marking) accepted on iPad
- [ ] Physical: Reports Eligible Voters figures and Eligible vs Age\|Attendance explanation accepted

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Layout; service types | Physical PC/iPad | 2026-12-07 | user-confirmed (incl. Build 2026-12-07.5 era) |
| Attendance figures; matching lists; live Save Attendance | Physical PC/iPad | 2026-12-07 | user-confirmed after sync/list fixes |
| Build 2026-12-07.5 iPad check noted earlier; .11 physical | Physical | — | **.11 unverified** |
| Roster / reports / help on .11 | Simulated browser only | 2026-12-07 | 2026-12-07.11 |

### Remaining work and blockers

- Stage remains open until Build 2026-12-07.11 is confirmed on physical PC and iPad.
- Simulated checks must not be recorded as physical.

### Next action

Physical acceptance pass on Build 2026-12-07.11 using:

- PC: http://localhost:4173/?emulator=1  
- iPad: http://192.168.2.247:4173/?emulator=1  

Then tick the remaining boxes and move status if all criteria pass.

---

## Stage 8 — Official migration and production publication

**Status:** Not started

### Acceptance criteria

- [ ] Complete backup of official church JSON taken and stored outside git
- [ ] Security migration dry run against the target project with zero unexpected highs/errors
- [ ] Rules deployed; migration applied only with explicit authorization
- [ ] Official records imported / reconciled; sample counts signed off
- [ ] Production site published from the agreed commit (not this checklist’s decision alone)
- [ ] Rollback path rehearsed (`checkpoint/production-2026-11-11.6` / Drive JSON)

### Verification evidence

| Check | Kind | Date | Build / ref |
|---|---|---|---|
| Intentionally not run this session | Policy | 2026-12-07 | no merge / no deploy / no official migrate |

### Remaining work and blockers

- **Blocked** on stages 2 and 7 completion and explicit owner authorization.
- Production remains on checkpoint Build 2026-11-11.6 until publication is approved.

### Next action

Do not start. Revisit only after church Firebase config is verified and physical .11 acceptance is recorded.

---

## Session notes (append-only)

- **2026-12-07 — Checklist created.** Branch `feature/firebase-multi-user` at `d331de5`, Build 2026-12-07.11. Automated release checks passed. Physical confirmations from this conversation carried into stages 4, 6 and 7 without upgrading them to “Verified complete.” Emulator servers kept running; no official migration.
