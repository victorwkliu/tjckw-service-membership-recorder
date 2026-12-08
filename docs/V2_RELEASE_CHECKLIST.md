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

## Progress summary (updated 2026-12-08 ~12:00)

| Measure | Value |
|---|---|
| **Verified stages / 8** | **8 / 8** |
| **Dev criteria verified / total Dev** | **37 / 37** |
| **Required Prod verified / total required Prod** | **28 / 28** |
| **Blocked criteria** | **0** |
| **Current work** | **Release checklist closed** for Build **2026-12-07.11** cutover (A+B+C + physical smoke). |
| **Blockers** | None for required launch criteria. |
| **Next action** | Separate follow-ups only: review UI candidate **2026-12-08.13** (invite wording + buttons + Appearance); optional TEST cleanup (needs approval). |

**Open Dev criteria:** **none** (37/37).  
**Open required Prod criteria:** **none** (28/28).

**Criterion recount (required Prod only):** Dev **37/37**. Required Prod **28/28** = Stage2 **10/10** + Stage3 **2/2** + Stage4 **1/1** + Stage5 **2/2** + Stage6 **3/3** + Stage8 **10/10**.  
Conditional rollback is **not** in the required denominator. Unused rollback ≠ failed requirement.

### Gate classes (do not mix)

| Class | Items |
|---|---|
| **Required launch gates (still open)** | **None** |
| **Separate follow-ups (not required checklist gaps)** | Review/deploy Build **2026-12-08.12** church-branded Hosting (`tjckw-service-membership-recorder.web.app`) + Gmail invite flow + init gate — **do not** redirect/disable Pages until verified; TEST cleanup only with separate approval |
| **Conditional (only if rolling back)** | Redeploy fixed-role rules + restore complete dump + site tag `checkpoint/production-2026-11-11.6` — artifacts preserved; **do not count as fail if unused** |

**Live URL:** `https://victorwkliu.github.io/tjckw-service-membership-recorder/` · Build **2026-12-07.11** · project `tjckw-service-membership` · rollback site tag `checkpoint/production-2026-11-11.6` (`1a4193e`) preserved.

**Live physical (Pages .11) — complete 2026-12-08:** PC + iPad admin/sync/conflict/Viewer/pending; **post-import PC + iPad** official records confirmed (iPad: Dec 5 services visible; Members **65** with official records).

**Stage C result (2026-12-08):** Official Dec 7 JSON imported (SHA matched). Totals **65 / 91 / 2169** (+63 memberVoting). TEST preserved. Users / `adminRegistry` / `roleCatalog` unchanged. Repeat dry-run **0** ops. `verifyImport` **ok**. Apply artifact `private-backups/official-import-apply-2026-12-08T13-59-57-853Z/`. Post dump `private-backups/cloud-inventory-2026-12-08_090322/`.

**Preserved TEST (follow-up only — do not delete without approval):** `Test Member A` / `Test Member B`; service `2026-12-03` **TEST – Sabbath Service** (title currently *iPad conflict test*). Effect on reports: +2 members / +1 service vs official-only 63/90; present marks **2089** = 2088 official + 1 TEST.

**Restricted Drive backups:** pre-Stage C `church-cloud-complete-backup-2026-12-07_230013.json`; Admin-stamped post-C `church-recorder-complete-backup-2026-12-08_post-stageC.json` (SHA `C7E66661…`); **in-app** Download complete backup `church-recorder-backup-2026-12-08_091230.json` + validated copy `church-recorder-complete-backup-2026-12-08_091230-in-app-validated.json` (SHA `24D46CB1…781BCC66`, scope **complete**, 65/91/2089; embedded voting objects **65** = 63 official + 2 TEST blank templates; cloud `memberVoting` remains **63**).

**Accounts (Victor admin never changed):** Victor `victorwk.liu@gmail.com` / `apVuLBBlq8bFvXcrcPhzKRgGc3a2` = Administrator (only registry UID). Sole non-admin: `liukochien@gmail.com` — `approved` + three recorder roles.

**Branch tip (unpublished follow-up):** `feature/firebase-multi-user` · candidate Build **2026-12-08.12** (church-branded Hosting URL + Compose in Gmail / Open email app + init gate). Live Pages remain **2026-12-07.11**; preferred Hosting site created empty — **await deploy authorization**.

**Main vs isolated stacks:** Local emulator stack separate from Pages. Isolated cutover uses `firebase.cutover.json` (`:8090` / `:4610`) only.

Local test links (emulator only — **not** for this Prod acceptance pass): PC `http://localhost:4173/?emulator=1` · iPad `http://192.168.2.247:4173/?emulator=1`

---

## Authenticated read-only access

**Status:** Verified — Firebase CLI as `tjckw.cb@gmail.com`; ADC login completed for project `tjckw-service-membership`.

### gcloud location (installed this session)

Official Google Cloud SDK zip + quiet install (TLS verification kept on; Windows+Mozilla CA bundle used because stock Python lacked local issuers):

`%LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd`

```powershell
$gcloud = "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd"
$ca = "$env:LOCALAPPDATA\tjckw-rules-toolkit\certs\combined-trust.pem"
$env:SSL_CERT_FILE = $ca; $env:REQUESTS_CA_BUNDLE = $ca; $env:CURL_CA_BUNDLE = $ca
& $gcloud auth application-default login --project tjckw-service-membership
# Select tjckw.cb@gmail.com in the browser
```

---

## Cutover plan for approval (rehearsal complete)

### Rehearsal evidence (isolated emulator — synthetic old schema)

| Item | Result |
|---|---|
| Host | `127.0.0.1:8090` project `demo-tjckw-cutover` (`firebase.cutover.json`) — separate from demo `8080` |
| Seed | Fixed-role-era shape: legacy `roleCatalog` (permissions + `administratorUids`, **no** index), **no** `adminRegistry`, members with `corporateVoting`, **no** `memberVoting` |
| Admin UID used | `cloudLikeAdminUidRehearsal001` (synthetic) — **not** `fUll1pksBLxXskcDWNrLN4JfebwL` |
| Dry run | Planned `catalog=1`, `adminRegistry=1`, `votingCopy=2`; **no** `votingClear` |
| Apply | Converged (`remaining=0`); `--clear-legacy` **not** used |
| Legacy fields | `members/m1` and `m2` still carry `corporateVoting` after migration |
| Access model | Admin reads members + voting; viewer reads members, cannot write members, cannot read voting; pending cannot read members |
| Rollback | Restored pre-migration dump → registry/voting gone, catalog without index again |
| Artifacts | `emulator-backups/cutover-rehearsal-2026-12-07_192921/` (gitignored); summary `ok: true` |
| Emulator lifecycle | Rehearsal finished; isolated cutover Firestore (`:8090`) + hub (`:4610`) **stopped** 2026-12-07 evening. That left main Auth `:9099` / UI `:4000` / hub `:4400` down while orphan Firestore java kept `:8080` (from ~14:59 export). **Repaired ~21:45:** live FS dump preserved → full stack restarted with saved Auth → live dump restored. |

See **[Final cutover and rollback plan for approval](#final-cutover-and-rollback-plan-for-approval)** (replaces the earlier draft steps).

---

## Official JSON location and comparison

### Owner-identified source (authoritative)

| Field | Value |
|---|---|
| Folder | `H:\My Drive\Service Record\Service&Membership Record` |
| Exact file | **`church-recorder-backup-2026-12-07.json`** (only match; extension `.json`) |
| Bytes | 206,123 |
| SHA-256 | `74D3FBB8C4520C571C0405E91CD0A9A021D2DABFA571680C5375048AD1FEB195` |
| `analyzeImport` | **ok** (warnings: none in report) |
| Version / export.scope | `version: 1`; `meta.export` **absent** (still accepted as importable backup shape) |
| Validated counts | members **63** · services **90** · attendance marks **2088** · families **0** · familyMembers **0** · boardMinutes **0** · settings **1** · members with `corporateVoting` object **63** |

Nov 10 candidate is **superseded** for planning. Config default name `church-recorder-data.json` remains the in-app label; this dated backup is the file the owner designated.

### Comparison (cloud dump vs Dec 7 official) — IDs / content / planned ops

| Area | Result |
|---|---|
| ID verdict | **`no-id-overlap-cloud-records-preserved-official-would-create-new`** |
| Content duplicate scan | **0** possible member dupes · **0** possible service dupes (name+birth / date+type+title). Cloud-only look like **TEST** labels (`test member a/b`, `TEST – Sabbath Service` on 2026-12-03). **Do not auto-merge/delete** — flag for owner review only |
| Cloud-only members (preserve) | `81587e4e-…`, `c6a540a3-…` |
| Cloud-only service (preserve) | `94b43495-…` |
| Import dry-run ops | **2383** total · creates **2382** · patches **1** (settings) |
| By collection (planned) | members create 63 · memberVoting create 63 · services create 90 · attendance upsert **2166** · settings patch 1 |
| Reports | `official-import-dry-run-2026-12-08T02-30-36-820Z/` · `prep-reconcile-2026-12-08T02-33-34-027Z/` |

### Attendance: 2166 writes vs 2088 source marks

| Item | Count |
|---|---|
| Official present marks (`attendedBy` lengths) | **2088** |
| Planned `attendance` upserts with `kind=entry`, `present=true` | **2088** |
| Planned recorded-service **markers** (`kind=marker`, one per service that has marks) | **78** |
| **2166** | **2088 + 78** |
| `present=false` entry upserts in planImport | **0** (filtered out) |
| Dangling member/service refs in planned entries | **0** |
| Repeat import (same official file after apply, cloud-only kept) | **0** ops (idempotent) |
| Expected attendance docs after import | **2169** = union of existing cloud attendance ids (3) with planned upsert ids (2166); overlap 0 with official ids |

### Settings patch (exact planned fields)

Official labels/dates in the patch **replace** current cloud test settings for these keys (review before import authorize):

| Field | Cloud (base) | Official (patch) |
|---|---|---|
| `serviceTypes` | `["TEST – Sabbath Service"]` | `Bible Study`, `Sabbath Morning`, `Sabbath Afternoon`, `AGM`, `Prayer Section`, `Friday Nights`, `ESSC` |
| `groups` | Choir, Youth, Women, Men, Ushers | + `RE(E)`, `RE(J)`, `RE(K)`, `Culinary team`, `CB` |
| `memberStatuses` | Active, Inactive, Lost | + `N/A` |
| `membershipCategories` | Member, True Seeker, Visiting Member | + `Minister` |
| `memberColumns.phone/email/joined/address` | `true` | `false` |
| `meta.driveFolderLabel` / hint | (absent in base) | `Google Drive → My Drive → Service&Membership Record` |
| `meta.driveFolderUrl` | (absent) | Drive folder URL from backup meta |
| `meta.driveFileName` | (absent) | `church-recorder-data-2026-11-10.json` (**stale filename inside backup meta — flag for review**) |
| `meta.expectedOfficialFilename` | (absent) | `church-recorder-data.json` |
| `meta.liveAppUrl` | (absent) | `https://victorwkliu.github.io/tjckw-service-membership-recorder/` |

**Discrepancies for review:** serviceTypes, groups, memberStatuses, membershipCategories, memberColumns, and stale `meta.driveFileName`. Prefer keeping **official** service type / group labels on import; cloud TEST type remains only on the preserved cloud-only service doc.

**Expected counts if import authorized later:** members **65** (63+2) · services **91** (90+1) · attendance docs **2169**.

---

## Dump restore verification

| Check | Result |
|---|---|
| Target | Isolated emulator `demo-tjckw-cutover` `:8090` |
| Dump | `private-backups/cloud-inventory-2026-12-07_210445/complete-firestore-dump.json` |
| IDs | All collections: dumped count = restored count; id sets match |
| Field types / values | `typeMismatches: 0` for every collection (JSON equality after restore) |
| Report | `private-backups/restore-verify-2026-12-08T02-12-30-027Z/restore-verify-report.json` → `RESTORE_VERIFY_OK` |
| Emulator after | Cutover `:8090` stopped again; main `:4173` / `:8080` preserved |

---

## Migration dry-run (read-only)

Ran against **restored emulator dump** and again against **live** `tjckw-service-membership` (ADC). Both identical. Nothing written.

| Phase | Planned writes | Notes |
|---|---|---|
| `catalog` | **0** | `catalog-missing` — migration does **not** create a missing catalog; first admin sign-in on the new app seeds default `roleCatalog/app` + index |
| `adminRegistry` | **1 create/set** `adminRegistry/app` | Will list **1** approved administrator: Victor cloud UID `apVuLBBlq8bFvXcrcPhzKRgGc3a2` |
| `votingCopy` | **0** | Legacy `corporateVoting` on 1 member is **blank** → not copied; no conflicts; no orphans |
| `votingClear` | **0** | Not requested (`--clear-legacy` deferred) |

Preserved without migration writes: both `users/*` (including second user’s roles), both `members/*`, service, attendance, settings, auditLogs.

Reports: `private-backups/migration-dry-run-cloud-restore-2026-12-07_211231.json`, `private-backups/migration-dry-run-LIVE-cloud-2026-12-07_211312.json`.

### Administrator registry and second user

| Account | Cloud UID | After cutover migration apply |
|---|---|---|
| Victor (admin) | `apVuLBBlq8bFvXcrcPhzKRgGc3a2` | In `adminRegistry/app.uids`; remains approved administrator |
| Second user | `XM93gSEEnKe96Gtts7yfdwuyXQm1` | **Not** in registry (not administrator). `users/{uid}` roles `serviceRecorder` + `attendanceRecorder` + `serviceAttendanceRecorder` **unchanged** by migration. Access after rules publish depends on seeded catalog index (default presets include those roles) |

Emulator UID `fUll1pksBLxXskcDWNrLN4JfebwL` is **not** used.

### Catalog bootstrap + second-user access rehearsal (emulator)

Restored cloud dump → applied registry migration → seeded `roleCatalog/app` like first admin sign-in → access checks.

| Check | Result |
|---|---|
| Overall | **`CATALOG_BOOTSTRAP_OK`** |
| Registry | Victor only; second + emulator UID absent |
| Catalog | Default presets + index present (`attendanceRecorder`, `boardMember`, `membershipRecorder`, `serviceAttendanceRecorder`, `serviceRecorder`, `viewer`) |
| Second user | Keeps three recorder roles; **can** write services + attendance; **cannot** settings / voting / admin |
| Victor | Admin; reads members + settings |
| Report | `private-backups/catalog-bootstrap-2026-12-08T02-30-53-067Z/bootstrap-report.json` |

---

## Staged approval plan (final)

**Status: Stage A COMPLETE (2026-12-07 ~22:30). Stage B COMPLETE for published Build 2026-12-07.11 (2026-12-07 ~22:40).** Stage C remains **not authorized**. Build **2026-12-07.12** exists on the feature branch only (**pushed**, **not** published).

### Stage A client access-check evidence (label)

Stage A role/access matrix was **not** executed as live Google identities against deployed cloud Firestore. It was:

1. **Live cloud read** (Admin SDK) to snapshot `roleCatalog` / `adminRegistry` / users / sample records.  
2. **Client security-rules evaluation** via `@firebase/rules-unit-testing` against the **published repo `firestore.rules`** on an isolated local Firestore emulator (`firebase.rules-test.json` ports 8085/4600), using authenticated contexts for Victor / second user / pending / unsigned UIDs.  
3. Supplemental **live unsigned** Cloud REST `members?pageSize=1` → **403**.

Physical PC Victor cloud sign-in (`?cloud=1`) separately proved catalog seed (`roles.seed`) on deployed cloud. Do not conflate the rules-unit-testing matrix with a live multi-account Google session on Pages.

### Pinned versions (do not substitute)
| Item | Exact pin |
|---|---|
| **App release commit (Stage B only)** | **`d331de5f24f8098b4ddadf0f982b4ab26395f5ff`** — `Build 2026-12-07.11: V2 release checkpoint…` (`APP_BUILD` `2026-12-07.11`). Live Pages still on this pin. Feature-branch **`acff03f`** Build **2026-12-07.12** is pushed but **not** an authorized publish pin. Checklist-only commits (e.g. `180f26d`) are **not** app release pins. |
| **Rules to publish (Stage A)** | Repo `firestore.rules` at commit **`a6bfa42b8c2fe04a8806286fb95974148dacb142`** (Build 2026-12-04.9); git blob `13ad3ab481097ba800d3bdd9bb93a0c4937255e9`; **byte-identical** through `d331de5` / current branch tip |
| **Indexes to publish (Stage A)** | Repo `firestore.indexes.json` as at **`d331de5f24f8098b4ddadf0f982b4ab26395f5ff`** (git blob `01e1a7604cfa8d630595e446d7796b03a6485845`; SHA-256 `42CC813B05B820513FC37829425332165FA9E37E1E14045E5F99B7383B2292F9`) — composite indexes: `attendance(serviceDate ASC, serviceId ASC)`, `services(archived ASC, date DESC)` |
| Rules rollback file | `private-backups/published-rules-CURRENT-fixed-role.rules` (`be287e9` shape) |
| Pre-cutover cloud dump | `private-backups/cloud-inventory-2026-12-07_210445/` (`completeDump: true`; restore-verified) |
| Official import file (Stage C) | `church-recorder-backup-2026-12-07.json` SHA-256 **`74D3FBB8C4520C571C0405E91CD0A9A021D2DABFA571680C5375048AD1FEB195`** |
| Site rollback tag | `checkpoint/production-2026-11-11.6` |

### Stage A — Rules + registry + catalog bootstrap (authorize first; do not run Stage B/C)

**Goal:** Switch cloud project `tjckw-service-membership` to repo rules/indexes, create `adminRegistry`, seed `roleCatalog/app.index` via Victor on Build **2026-12-07.11**, verify access. **Does not** publish the site and **does not** import official JSON.

1. **Maintenance window** — stop church edits; keep main local emulator stack separate if still used for demos.
2. **Fresh backup verification (before any write)**  
   - Confirm existing dump `private-backups/cloud-inventory-2026-12-07_210445/` still present (`completeDump: true`, `restrictedExport: false`).  
   - Take a **new** complete Admin-SDK dump of live cloud into a fresh timestamped `private-backups/cloud-inventory-YYYY-MM-DD_HHMMSS/` and record counts (users / members / services / attendance / settings / auditLogs).  
   - Confirm rollback file `private-backups/published-rules-CURRENT-fixed-role.rules` is readable.  
   - Re-dry-run (no apply):  
     `node security-migration-cli.js --project tjckw-service-membership`  
     Expect: `adminRegistry` **1** create/set for Victor cloud UID only; `catalog` **0** (`catalog-missing` — app seeds); `votingCopy` **0**; **no** `--clear-legacy`.
3. **Publish rules + indexes (exact versions above)** to `tjckw-service-membership` from the pinned `firestore.rules` (`a6bfa42`) and `firestore.indexes.json` (`d331de5` blob). Wait until indexes are **Enabled** in console before relying on composite queries.
4. **Registry change (Admin SDK migration — no `--clear-legacy`)**  
   ```
   node security-migration-cli.js --project tjckw-service-membership --apply --operator <NAME> --confirm-project tjckw-service-membership --backup-confirmed
   ```  
   **Expected write:** create/set `adminRegistry/app` with `uids: ["apVuLBBlq8bFvXcrcPhzKRgGc3a2"]` only.  
   **Must not** include emulator UID `fUll1pksBLxXskcDWNrLN4JfebwL`.  
   **Unchanged:** second user `XM93gSEEnKe96Gtts7yfdwuyXQm1` roles; all members/services/attendance; no `votingClear`.  
   Verify report: `Remaining after verification: 0 write(s) (converged)`.
5. **Catalog bootstrap URL / procedure** (Build **2026-12-07.11** against **cloud**, before Stage B site publish)  
   - Serve the release tree locally (same files as pin `d331de5…`):  
     **URL:** `http://localhost:4173/?cloud=1`  
     (forces cloud; clears emulator session flag. Header must show **Build 2026-12-07.11**.)  
   - Sign in with Google as **`victorwk.liu@gmail.com`** (cloud UID `apVuLBBlq8bFvXcrcPhzKRgGc3a2`).  
   - First approved-admin session seeds default **`roleCatalog/app`** + **`roleCatalog/app.index`** (rehearsal: `CATALOG_BOOTSTRAP_OK`).  
   - Confirm Settings reachable; catalog index present; registry still Victor cloud UID only.  
   - **Do not** use `?emulator=1` / LAN emulator Auth for this step. Production Pages URL stays for **Stage B**.
6. **Access checks (same maintenance window)**  
   | Actor | Expect |
   |---|---|
   | Victor (admin) | Reads members/services/attendance; opens Settings; registry/catalog healthy |
   | Second user `XM93gSEEnKe96Gtts7yfdwuyXQm1` | Can write services + attendance; **cannot** settings / voting / admin |
   | Pending / unsigned | **Denied** church-record reads |
   | Negative | No emulator UID in `adminRegistry` or cloud `users/*` |
7. **Stop** — do **not** publish GitHub Pages (Stage B) and do **not** run official import (Stage C) until separately authorized.

### Stage B — App release (**COMPLETE** for .11 · 2026-12-07 ~22:40)
1. Preserved rollback tag **`checkpoint/production-2026-11-11.6`** → `1a4193e` (Build 2026-11-11.6).  
2. Merged exact pin **`d331de5f24f8098b4ddadf0f982b4ab26395f5ff`** into `main` (`341a1bc` merge). Unrelated feature-branch checklist/scripts work **not** included.  
3. Added public `firebase-config.js` on `main` (`projectId: tjckw-service-membership`) — required for Pages; not a service-account key (`772f252`, `1dfa6f0`).  
4. Pushed `origin/main` → live Pages serves **Build 2026-12-07.11**; config project verified; `private-backups/` / emulator-data / backups **404** on Pages.  
5. **Simulated browser:** live build string + cloud config + Google account chooser opens for Victor. Agent popup completion hit `auth/popup-blocked` — **not** a physical admin sign-in pass.  
6. **Physical live-site (Pages .11):** owner confirmed the live site **works on the already-confirmed device**. **Do not** mark both PC and iPad live acceptance without separate confirmation — unconfirmed device(s) remain **open/pending**.  
7. **Build 2026-12-07.12** (sign-in init gate, `acff03f` on `feature/firebase-multi-user`) is **committed + pushed** but **unpublished** — Pages must stay on .11 until a separate publish authorization.

### Stage C — Official import (separate approval)
1. Re-dry-run against live using the hashed Dec 7 file.  
2. Import: +63 members, +90 services, +63 memberVoting, +2166 attendance upserts (2088 present + 78 markers), 1 settings patch; **preserve** cloud-only TEST; expect totals **65 / 91 / 2169**.  
3. Review settings discrepancies (esp. stale `meta.driveFileName`).  
4. Defer `--clear-legacy`.

### Rollback
1. Redeploy `private-backups/published-rules-CURRENT-fixed-role.rules`.  
2. Restore the **fresh** pre-A dump (or `cloud-inventory-2026-12-07_210445` if that was the verified baseline).  
3. Site → `checkpoint/production-2026-11-11.6` if Stage B already ran.  
4. Never open database access.

### Console identity (verified)
1. Owner **`tjckw.cb@gmail.com`** — screenshot verified.  
2. Billing **Spark** — Project Overview screenshot verified.

---

## Published rules mismatch (2026-12-07) — historical through Stage A

**Historical verdict (pre–Stage A):** published Cloud Firestore rules matched fixed-role `be287e9`, not repo `firestore.rules` (`a6bfa42`).

**After Stage A:** repo rules + indexes from the Stage A pins **were published** to `tjckw-service-membership`. The comparison table below remains as the pre-cutover analysis.

| Topic | Published (console / fixed-role) | Local repo + tested model |
|---|---|---|
| Permission source | Hard-coded `hasRole('membershipRecorder'\|'serviceRecorder'\|'attendanceRecorder')` | `roleCatalog/app.index` lists (`hasView` / `hasEdit`); no configurable role id named in rules |
| `roleCatalog` | **No match** → client create/read/update **denied by default** | `roleCatalog/app` required; index validates 14 view/edit keys; admin + paired audit |
| `adminRegistry` | **No match** → denied by default | `adminRegistry/app` required for admin add/remove; never empty; paired audit |
| `memberVoting` | **No match** → denied by default | `memberVoting/{memberId}` for `corporateVoting`; Legal records grant; members must not carry voting |
| Members / families / services / attendance | Fixed role ids; any approved user may **read** most records | Index grants; Families vs Members field split; attendance edit can delete |
| Board minutes | Admin create/update; any approved **read** | `boardMinutesView` / `boardMinutesEdit` from index |
| Settings | Any approved **read**; admin write | **Admin-only** read/write |
| Users update | Admin + `stampsWriter` only (no self-demote guard, no registry, no audit pairing) | Admin + revision bump + `rolesAssignable` + `keepsOwnAdmin` + `registryFollows` + `userAudited` |
| Audit | Loose create (actorUid / action / at) | Strict shape; `serverAt == request.time`; admin-area ids reserved; pairing required for users / roles / registry |

### Incompatibilities that break cutover if ignored

1. **roleCatalog / permissions** — New app derives UI grants from `roleCatalog/app.index`. Under published rules that document cannot be written by the client. Non-admins would see “index not initialized” / empty grants even if an admin later pastes a catalog via console.
2. **adminRegistry / administrator protection** — New app batches user ↔ registry ↔ audit. Published rules deny `adminRegistry/*`, so “Set up administrator list” and safe admin add/remove fail. Published rules also allow an admin to demote themselves (lockout risk the new rules close).
3. **memberVoting** — New app stores corporate voting only in `memberVoting/{id}`. Published rules deny that collection; Legal-register saves fail. Legacy `members.*.corporateVoting` remains readable by any approved member-reader under fixed-role rules.
4. **Audit requirements** — New rules refuse users / catalog / registry writes without the paired audit id. Published rules do not enforce pairing; deploying the new app against old rules still cannot create catalog/registry docs.
5. **App vs rules skew** — Publishing the new app **before** new rules → catalog, registry, and voting writes fail closed. Publishing new rules **before** catalog data → non-admins lose church-record access until `roleCatalog/app.index` exists (fail-closed; admins still pass `isAdmin()`).

### What was verified this session (read-only)

| Check | Result |
|---|---|
| Owner statement | Console shows earlier fixed-role paste |
| Repo baseline for that paste | `be287e9` `firestore.rules` (`hasRole(...)`) |
| Unsigned Cloud REST `users?pageSize=1` | **403** `PERMISSION_DENIED` (access is not open) |
| Firebase CLI / console automation | Not logged in — cannot re-download rules text or list documents without owner sign-in |
| Emulator admin (contrast only) | `victorwk.liu@gmail.com` · Auth emulator UID `fUll1pksBLxXskcDWNrLN4JfebwL` · provider **password** · `adminRegistry/app.uids` contains that emulator UID |
| Emulator schema (export scan) | `roleCatalog`, `adminRegistry`, `memberVoting` present under `demo-tjckw-recorder` |

---

## Cloud schema and administrator UIDs

**Cloud Google Auth UID ≠ emulator UID.** Never copy the emulator UID into cloud `users/`, `adminRegistry`, or audit docs.

| Item | Emulator (`demo-tjckw-recorder`) | Cloud (`tjckw-service-membership`) — read-only 2026-12-07 |
|---|---|---|
| Admin email | `victorwk.liu@gmail.com` | `victorwk.liu@gmail.com` |
| Auth UID | `fUll1pksBLxXskcDWNrLN4JfebwL` | **`apVuLBBlq8bFvXcrcPhzKRgGc3a2`** (Google) |
| Provider | password (Auth emulator) | `google.com` |
| `users/{uid}` | approved + `administrator` | **approved** + `["administrator"]` |
| Second Auth user | — | `liukochien@gmail.com` · UID `XM93gSEEnKe96Gtts7yfdwuyXQm1` · approved · `serviceRecorder` + `attendanceRecorder` + `serviceAttendanceRecorder` |
| `adminRegistry/app` | present; uids = emulator UID | **Absent** (count 0) |
| `roleCatalog/app` | present with index | **Absent** (count 0) |
| `memberVoting/*` | present | **Absent** (count 0) |
| Legacy `members.*.corporateVoting` | present in export | **1 of 2** members still carry legacy field |
| Other counts | 13 members / 13 services / 87 present | **users 2 · members 2 · services 1 · attendance 3 · settings 1 · auditLogs 22** · families/boardMinutes 0 |

**Record classification:** **Uncertain / likely non-official.** Sparse counts (2 members, 1 service) do not match a full church import. Compare to the church Drive JSON before treating as official. Flagged in `private-backups/cloud-inventory-2026-12-07_210445/`.

**Complete private backup:** `private-backups/cloud-inventory-2026-12-07_210445/complete-firestore-dump.json` — `COMPLETENESS.txt` says complete dump YES, restricted export NO.

---

## Deployment and rollback plan (for review)

**Status:** plan only. Do **not** publish rules, migrate records, deploy the app, or temporarily open database access.

### Circular dependencies and lockout

| Risk | Why | Mitigation |
|---|---|---|
| First administrator | Client cannot mint the first approved admin under either rule set | Console-only: set `users/{cloudUid}` `status: approved`, `roles: ["administrator"]` **before** relying on the app |
| Catalog vs non-admin access | New rules grant non-admins only via `roleCatalog/app.index` | Create/repair catalog (Admin SDK migration or admin app) in the same window as rules publish |
| Registry vs admin changes | New rules require `adminRegistry` for adminness changes; create is allowed for an existing admin | After rules: press **Set up administrator list** (or migration `adminRegistry` phase) using the **cloud** UID |
| Client prep under old rules | Old rules have **no** match for `roleCatalog` / `adminRegistry` / `memberVoting` | Do **not** expect the browser app to prepare those docs while fixed-role rules remain published. Use Admin SDK migration (bypasses rules) and/or publish new rules first for admin-only client setup |
| Emulator UID in cloud registry | Wrong UID → registry/user mismatch; admin add/remove fails | Always use cloud Google UID |
| Temporary open rules | Forbidden | Never widen rules to “allow all” for migration |
| Self-demote under old rules | Fixed-role users update has no `keepsOwnAdmin` | Avoid demoting the sole admin until new rules + registry are live |

### Safe sequence (church project)

1. **Backup (no writes to rules/app)**
   - Save the full published fixed-role rules text offline (outside git).
   - If any church documents already exist, administrator **complete** backup JSON → church Drive (not this repo). If the database is empty of church records, note that explicitly.
   - Record cloud Auth UID(s), approved emails, and the collection inventory above.
2. **Configuration / data preparation**
   - Confirm Spark, Toronto (or documented location), Google sign-in, authorized domains.
   - Ensure **at least one** cloud user doc is approved administrator (console write if needed).
   - Dry-run `security-migration-cli.js` against the project (`docs/SECURITY_MIGRATION.md`). Resolve `error` / `high` findings. Prefer Admin SDK for `catalog` + `adminRegistry` (and later `votingCopy`) so clients need not write under mismatched rules.
3. **Rules publication** (only with explicit authorization)
   - Deploy repo `firestore.rules` (+ indexes) to `tjckw-service-membership`.
   - Expect fail-closed for non-admins until catalog index exists; admins continue via `isAdmin()`.
4. **Finish data under new rules**
   - Apply migration `catalog` + `adminRegistry` if not already converged; or admin UI: initialize index + **Set up administrator list**.
   - Confirm registry `uids` lists the **cloud** UID(s).
   - Run `votingCopy`; verify voter register; only then consider `--clear-legacy`.
5. **App release** (only with explicit authorization)
   - Publish Build **2026-12-07.11** (or the agreed commit) to the live host after rules + catalog + registry are healthy.
   - Smoke: admin Settings / Roles / Authorized users; one non-admin role; pending denied; board voting; backup download.

### Rollback (if cutover misbehaves)

1. Announce stop — no edits.
2. **Rules:** redeploy the saved fixed-role rules text (or `git show be287e9:firestore.rules` then deploy that file only). Access model returns to hard-coded roles.
3. **Site:** republish `checkpoint/production-2026-11-11.6` (Build 2026-11-11.6) for the public Pages app, or the previous agreed V2 build if rolling back only the V2 host.
4. **Data:** leave `adminRegistry`, `memberVoting`, and audit docs in place (older builds ignore them). Restore `roleCatalog/app` from backup only if the rolled-back build needs role-level permissions. If `--clear-legacy` ran, restore `corporateVoting` on members from backup.
5. Do **not** open the database. Fix forward from backups + Admin SDK / console as needed.

Detail checklists: `docs/DEV_DEPLOYMENT_CHECKLIST.md`, `docs/SECURITY_MIGRATION.md`, `docs/RECOVERY.md`.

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

1. Header shows **Build 2026-12-07.11** on PC and on iPad. — **Passed** (screenshots)  
2. In emulator mode, **Help** describes the shared database and that JSON exports are backups (not day-to-day Import from Drive). — **Passed** (screenshots)  
3. Settings → **App Information** shows the database blurb. — **Passed** (screenshots)  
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

**Status:** Verified complete  

**Dev criteria:** 3 / 3 verified · **Prod criteria:** 10 / 10 · **Blocked:** 0

### Dev acceptance criteria

- [x] `firebase-config.example.js` documents the web config shape
- [x] Gitignored local `firebase-config.js` present with `projectId` `tjckw-service-membership` (inspected; secrets not committed)
- [x] Emulator Auth/Firestore documented and running for Dev (`demo-tjckw-recorder`, ports 9099 / 8080) — **restored 2026-12-07 ~21:45**; re-exported to `emulator-data` ~21:52

### Prod requirements (owner / console — do not block stages 1, 3–7 Dev)

- [x] Project owner account is the church-owned Google account — **verified** owner screenshot: `tjckw.cb@gmail.com` has **Owner**
- [x] Billing plan is **Spark** — **verified** Firebase Project Overview screenshot
- [x] Firestore location is **northamerica-northeast2 (Toronto)** — verified via Firestore Admin API `(default)` database
- [x] Authentication → Google enabled — verified `defaultSupportedIdpConfigs/google.com` **enabled**
- [x] Authorized domains include `victorwkliu.github.io` and `localhost` (also `127.0.0.1`, `*.firebaseapp.com`, `*.web.app`)
- [x] Published rules **identified** (fixed-role `hasRole` paste / `be287e9` shape) — **mismatch vs repo**; not a cutover pass
- [x] Repo `firestore.rules` (+ indexes) published (index / `adminRegistry` / `memberVoting` / audit pairing) — Stage A 2026-12-07 ~22:11; pins `a6bfa42` rules + `d331de5` indexes blob
- [x] Offline copy of published fixed-role rules saved under gitignored `private-backups/` (`published-rules-CURRENT-fixed-role.rules` from `be287e9`; owner-confirmed console match). Optional: re-download after CLI login to confirm byte-identical.
- [x] First administrator: cloud Google Auth UID **`apVuLBBlq8bFvXcrcPhzKRgGc3a2`** (`victorwk.liu@gmail.com`) approved + `administrator` — **not** emulator UID `fUll1pksBLxXskcDWNrLN4JfebwL`
- [x] Read-only cloud inventory complete: `roleCatalog`/`adminRegistry`/`memberVoting` **absent**; cloud-only vs official Dec 7: **no content duplicates flagged**

### Exact console information / owner actions needed

Console identity items are verified (Owner + Spark + location + Google + domains). Remaining Prod item for this stage is **authorize rules publish** (Stage A). No further screenshots needed for Spark/Owner.

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Example + local config + `docs/FIREBASE_SETUP.md` | Docs inspect | 2026-12-07 | — |
| Emulators / export schema | Ops | 2026-12-07 | `adminRegistry` + `roleCatalog` + `memberVoting` in emulator export |
| Published rules = fixed-role | Ops / owner | 2026-12-07 | console paste ≡ `be287e9`; unsigned REST 403 |
| Offline fixed-role rules file | Ops | 2026-12-07 | `private-backups/published-rules-CURRENT-fixed-role.rules` |
| Cloud admin UID + inventory | Ops | 2026-12-07 | `apVuLBBlq8bFvXcrcPhzKRgGc3a2`; dump `cloud-inventory-2026-12-07_210445` |
| Firebase CLI + ADC | Ops | 2026-12-07 | CLI `tjckw.cb@gmail.com`; ADC login saved |
| Owner + Spark | Owner screenshot | 2026-12-07 | `tjckw.cb@gmail.com` Owner; Project Overview Spark |

### Remaining / next

Stage complete. Rules/indexes published in Stage A; catalog bootstrap / access checks remain under Stage 8 / Stage A execution notes.

---

## Stage 3 — JSON-to-database collections

**Status:** Verified complete  

**Dev criteria:** 4 / 4 verified · **Prod criteria:** 2 / 2 · **Blocked:** 0

### Dev acceptance criteria

- [x] Collections documented (`docs/DATA_MODEL.md`)
- [x] Synthetic/demo JSON imports through the normal import workflow (emulator)
- [x] Emulator holds 13 members, 13 services, 13 attendance markers, 87 present (verified REST 2026-12-07)
- [x] Import / model automated coverage

### Prod requirements

- [x] Official church JSON dry-run import authorized and executed — Dec 7 hashed file; 2383 planned writes; cloud-only TEST preserved
- [x] Official counts reconciled to Drive JSON — 63/90/2088 present; attendance plan 2166 = 2088+78 markers; final expected 65/91/2169

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Demo import + counts | Ops / REST | 2026-12-07 | demo-tjckw-recorder |
| Import/model tests | Automated | 2026-12-07 | npm test |
| Official dry-run + reconcile | Ops | 2026-12-07 | SHA-256 `74D3FBB8…EB195`; prep notes |

### Remaining / next

Stage Prod-complete for dry-run/reconcile. Official import later applied under Stage 8 / Stage C (2026-12-08).

---

## Stage 4 — Individual-record updates

**Status:** Verified complete  

**Dev criteria:** 5 / 5 verified · **Prod criteria:** 1 / 1 · **Blocked:** 0

### Dev acceptance criteria

- [x] Per-record Firestore saves (emulator) without full-file overwrite
- [x] Unsaved edits survive remote snapshots (harness)
- [x] Connected browsers receive saved attendance without full reload
- [x] Future / unrecorded services excluded from % and averages (automated + simulated)
- [x] Physical: both devices updated after Save Attendance (carried forward; behaviour unchanged in .11)

### Prod requirements

- [x] Same live-update behaviour confirmed against the church cloud project (not emulator) — physical live .11: service **topic** saved on one device appeared on the other **without refresh**

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Conflict / attendance harnesses | Automated | 2026-12-07 | firebase-client.test.js |
| Dec 12 excluded from basis; last = Dec 5 AM | Simulated browser | 2026-12-07 | 2026-12-07.11 |
| Noah mark → live second tab → revert | Simulated browser | 2026-12-07 | 2026-12-07.11 |
| Live Save Attendance on real PC/iPad | Physical PC/iPad | 2026-12-07 | pre-.11; still valid per retest policy |
| Live service topic sync PC↔iPad (cloud) | Physical PC/iPad | 2026-12-08 | Pages Build .11; TEST service |

### Remaining / next

Stage 4 Prod complete for live .11.

---

## Stage 5 — Permissions and conflict handling

**Status:** Verified complete  

**Dev criteria:** 4 / 4 verified · **Prod criteria:** 2 / 2 · **Blocked:** 0

### Dev acceptance criteria

- [x] Pending / disabled cannot read church records (rules + client)
- [x] Viewer cannot edit; role composition (client harness)
- [x] Administrator list safeguards (rules suite)
- [x] Concurrent attendance / member merge (client harness)

### Prod requirements

- [x] Viewer / pending behaviour confirmed on a physical device against the target environment — live .11 iPad: full Viewer + pending (approval-required, records inaccessible, Sign out)
- [x] Two-device conflict scenario signed off on physical devices (beyond attendance live sync) — live .11 same-field conflict dialog; **Keep the saved value** → both devices match without refresh (TEST service)

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Client role / pending / disabled tests | Automated | 2026-12-07 | firebase-client.test.js |
| 86 rules checks | Automated | 2026-12-07 | test:rules |
| Victor admin + pending tester in emulator | Ops | 2026-12-07 | demo-tjckw-recorder |
| Same-field conflict + Keep saved value | Physical PC/iPad | 2026-12-08 | Pages Build .11; TEST service topic |
| Viewer full (incl. attendance mark/save unavailable) | Physical iPad | 2026-12-08 | Screenshots; then restored to recorders |
| Pending: approval-required, records inaccessible, Sign out | Physical iPad | 2026-12-08 | Screenshots; then restored |
| Restore after pending | Ops | 2026-12-08 | `private-backups/pending-restore-2026-12-08T13-57-32-219Z/` |

### Remaining / next

Stage5 Prod **2/2** complete. `liukochien@gmail.com` restored and verified.

---

## Stage 6 — Synchronization, backup and recovery

**Status:** Verified complete  

**Dev criteria:** 4 / 4 verified · **Prod criteria:** 3 / 3 · **Blocked:** 0

### Dev acceptance criteria

- [x] Live attendance sync between sessions (physical + simulated)
- [x] Matching service lists when filters match (physical carried forward; simulated .9+ parity)
- [x] Emulator export / import restore path works
- [x] Administrator complete-backup path works on emulator (`exportScope` complete; stamp includes 13 members / 13 services)

### Prod requirements

- [x] Backup JSON file stored in church restricted Drive folder — `church-cloud-complete-backup-2026-12-07_230013.json` verified in `Service Record\Service&Membership Record`
- [x] Restore-from-backup rehearsal signed off — **satisfied by** Admin complete-dump → isolated emulator restore (`RESTORE_VERIFY_OK`, ids + field types). In-app Import against live cloud was **not** repeated (destructive / Stage C–adjacent); no other untested recovery path required for this criterion.
- [x] Sync behaviour confirmed on church cloud project — live .11 PC↔iPad: admin Connected; service topic without refresh; conflict Keep-saved both match without refresh

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Matching lists; live Save | Physical PC/iPad | 2026-12-07 | carried forward (emulator era) |
| Dropdown parity / live mark | Simulated browser | 2026-12-07 | .9–.11 |
| Export; restart `--import`; re-export 14:59 | Ops | 2026-12-07 | emulator-data |
| `ChurchCloud.stampExport` complete backup, 13/13 | Simulated browser | 2026-12-07 | 2026-12-07.11 Victor admin |
| Cloud dump restore verify | Ops | 2026-12-07 | `restore-verify-…` `RESTORE_VERIFY_OK` |
| Restricted Drive complete backup | Ops | 2026-12-07 ~23:00 | Drive file SHA-256 `D3972221…292DE79`; counts 2/1/3 |
| TEST records pre-check backup | Ops | 2026-12-07 ~23:00 | `private-backups/test-records-backup-2026-12-07_230013/` |
| Live .11 cloud sync + conflict Keep saved | Physical PC/iPad | 2026-12-08 | Pages; TEST service |

### Remaining / next

Stage 6 Prod complete. Dev complete.

---

## Stage 7 — PC/iPad acceptance testing

**Status:** Verified complete  

**Dev criteria:** 7 / 7 verified · **Prod criteria:** 0 / 0 · **Blocked:** 0  

(Physical acceptance is Dev-track for shipping confidence; not church-console Prod.)

### Dev acceptance criteria

- [x] Physical: layout acceptable
- [x] Physical: Sabbath service types correct
- [x] Physical: attendance figures correct after fixes
- [x] Physical: matching service lists PC ↔ iPad
- [x] Physical: live updates after Save Attendance
- [x] Physical: Build **2026-12-07.11** string visible (delta) — PC and iPad screenshots
- [x] Physical: Help + App Information show database-mode wording (delta) — PC and iPad screenshots

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Layout; types; figures; lists; live Save | Physical PC/iPad | 2026-12-07 | conversation; retained |
| .11 build string; Help; App Information | Physical PC/iPad | 2026-12-07 | owner screenshots both devices |

### Remaining / next

Stage Dev-complete. No further physical Dev criteria.

---

## Stage 8 — Official migration and production publication

**Status:** Verified complete · **Stages A+B+C + post-cutover smoke done**  

**Dev criteria:** 3 / 3 verified · **Required Prod criteria:** 10 / 10 · **Blocked:** 0  
**(Conditional rollback listed separately — not in required Prod denominator.)**

### Dev acceptance criteria

- [x] Isolated emulator cutover rehearsal: old schema → dry-run → apply **without** `--clear-legacy` → admin/viewer/pending access checks → rollback restore → re-apply. Artifacts under `emulator-backups/cutover-rehearsal-2026-12-07_192921/`. Script: `scripts/cutover-rehearsal.js`.
- [x] Private cloud dump restore-verified in isolated emulator (ids + field types): `RESTORE_VERIFY_OK`
- [x] Catalog bootstrap + second-user access rehearsal on restored cloud dump: `CATALOG_BOOTSTRAP_OK`

### Prod requirements (required)

- [x] Complete restorable cloud Firestore dump in `private-backups/` with completeness verification (**not** a restricted export) — includes pre-C `cloud-inventory-2026-12-08_085856/` + post-C `cloud-inventory-2026-12-08_090322/`
- [x] Security migration dry run clean on live project (Admin SDK; no writes; no temporary open rules) — `adminRegistry=1`; catalog missing (app seed); votingCopy=0
- [x] Official backup path confirmed by owner: `church-recorder-backup-2026-12-07.json` + SHA-256 recorded
- [x] Official vs cloud import dry-run regenerated (no overlap; cloud-only preserved; settings patch flagged)
- [x] Official import applied — Stage C 2026-12-08; SHA `74D3FBB8…`; +63 members / +90 services / +63 memberVoting / +2166 attendance / settings patch; TEST preserved; users/registry/catalog unchanged; no `--clear-legacy`
- [x] Ordered cutover executed only with explicit authorization: backup → config/data prep → **rules** → catalog/registry → **app** → **import** — **A+B+C import done**
- [x] After rules: `roleCatalog/app.index` initialized; `adminRegistry/app.uids` lists **cloud** UID(s); no emulator UID — Victor `apVuLBBlq8bFvXcrcPhzKRgGc3a2`; seed audit `roles_r1` / `roles.seed`
- [x] Official import / count sign-off — totals **65 / 91 / 2169**; `verifyImport` ok; refs clean; repeat dry-run **0** ops
- [x] Production publication from agreed commit (Build 2026-12-07.11) — pin `d331de5…` merged to `main` + public web config; live Pages verified **Simulated browser**; owner later confirmed live .11 **works on the already-confirmed device** (not a dual PC+iPad claim)
- [x] Post-cutover smoke: admin / Viewer / pending physical-passed; PC + **iPad** post-import official display passed (iPad: Dec 5 services; Members **65** with official records); in-app **Download complete backup JSON** validated; Admin-stamped complete backup filed. Do not `--clear-legacy`. **.12** publish and TEST cleanup are **separate follow-ups**, not open required criteria.

### Conditional (not a required launch fail if unused)

- [ ] Rollback path: redeploy `private-backups/published-rules-CURRENT-fixed-role.rules` + restore complete dump; site `checkpoint/production-2026-11-11.6` as needed — **files/tag preserved**; exercise **only if** rolling back.

### Evidence

| Check | Kind | Date | Ref |
|---|---|---|---|
| Rules mismatch comparison | Docs / Ops | 2026-12-07 | [mismatch](#published-rules-mismatch-2026-12-07) |
| Cutover rehearsal OK | Automated / Ops | 2026-12-07 | `cutover-rehearsal-2026-12-07_192921` summary `ok: true` |
| Complete cloud dump | Ops | 2026-12-07 | `private-backups/cloud-inventory-2026-12-07_210445/` |
| Dump restore verify | Ops | 2026-12-07 | `restore-verify-…` `ok: true` |
| Live migration dry-run | Ops | 2026-12-07 | `migration-dry-run-LIVE-cloud-…` planned `adminRegistry` only |
| Official Dec 7 backup | Ops | 2026-12-07 | `church-recorder-backup-2026-12-07.json` SHA-256 `74D3FBB8…` |
| Import dry-run vs cloud | Ops | 2026-12-07 | 2383 ops; cloud-only preserved; no member/service id conflicts |
| Catalog bootstrap rehearsal | Ops | 2026-12-07 | `CATALOG_BOOTSTRAP_OK` |
| Stage A rules+registry+catalog | Ops / Physical PC | 2026-12-07 | Published pins; Victor seed; rules-unit matrix |
| Stage B Pages publish (.11) | Ops / Simulated browser | 2026-12-07 | `d331de5` on `main`; live .11 |
| Live .11 on confirmed device | Physical (one device) | 2026-12-07 | Owner confirmed works; **not** dual PC+iPad |
| Live .11 admin + sync + conflict Keep saved | Physical PC/iPad | 2026-12-08 | Both devices; TEST service |
| Live .11 Viewer + pending physical | Physical iPad | 2026-12-08 | Full Viewer + pending; account restored |
| Stage C official import apply | Ops | 2026-12-08 | `official-import-apply-2026-12-08T13-59-57-853Z`; 65/91/2169 |
| Repeat dry-run 0 + verifyImport | Ops | 2026-12-08 | `official-import-dry-run-2026-12-08T14-04-16-690Z`; post-verify |
| Post-C Admin-stamped complete backup (Drive) | Ops | 2026-12-08 | `church-recorder-complete-backup-2026-12-08_post-stageC.json` |
| In-app Download complete backup JSON | Physical PC | 2026-12-08 | `church-recorder-backup-2026-12-08_091230.json` → validated copy; scope complete; 65/91/2089; voting note 63+2 TEST |
| Official records on PC UI | Physical PC | 2026-12-08 | **Passed** |
| Official records on iPad UI | Physical iPad | 2026-12-08 ~10:12 | Dec 5 services visible; Members 65 with official records |
| Build .12 unpublished | git / follow-up | 2026-12-07 | `acff03f` — separate follow-up, not a checklist gap |
| Restricted Drive complete backup | Ops | 2026-12-07 ~23:00 | `church-cloud-complete-backup-2026-12-07_230013.json` |

### Remaining / next

**Stage 8 / required checklist closed.** Separate follow-ups only: review/deploy church-branded Hosting candidate **2026-12-08.12** if desired (Pages stay until verified); TEST cleanup only with separate approval. Prefer retaining legacy fields. **Never** temporarily open database access. Rollback remains conditional (unused ≠ fail).

---

## Criteria totals (measurable)

| Stage | Status | Dev verified / Dev total | Prod verified / Prod total | Blocked |
|---|---|---:|---:|---:|
| 1 Development branch | Verified complete | 7 / 7 | 0 / 0 | 0 |
| 2 Firebase configuration | Verified complete | 3 / 3 | 10 / 10 | 0 |
| 3 JSON → collections | Verified complete | 4 / 4 | 2 / 2 | 0 |
| 4 Individual-record updates | Verified complete | 5 / 5 | 1 / 1 | 0 |
| 5 Permissions & conflicts | Verified complete | 4 / 4 | 2 / 2 | 0 |
| 6 Sync, backup, recovery | Verified complete | 4 / 4 | 3 / 3 | 0 |
| 7 PC/iPad acceptance | Verified complete | 7 / 7 | 0 / 0 | 0 |
| 8 Official migration / publish | Verified complete | 3 / 3 | 10 / 10 | 0 |
| **Overall (required Prod)** | — | **37 / 37** | **28 / 28** | **0** |

Conditional Stage 8 rollback is tracked separately and is **not** included in the 28 required Prod total.

---

## Session notes (append-only)

- **2026-12-07 — Checklist refined.** Dev vs Prod criteria separated; measurable verified/total counts; Build .11 delta limited to Help / App Information / build string. `npm test` reconfirmed 198 ok. Stages 1, 3, 4, 5, 6 Verified complete for Dev. Admin backup stamp verified on emulator. No merge / deploy / official migrate.
- **2026-12-07 — Production-readiness comparison (read-only).** Owner console shows fixed-role rules (`be287e9` / conversation paste), not repo `firestore.rules` (`a6bfa42`). Incompatibilities: `roleCatalog` index, `adminRegistry`, `memberVoting`, permissions, administrator protection, audit pairing. Cloud unsigned REST 403. Emulator admin UID `fUll1pksBLxXskcDWNrLN4JfebwL` (password) must not be copied to cloud. Cloud Google UID + collection inventory still outstanding (no Firebase CLI/console login in this environment). Deployment/rollback plan added for review. No rules publish, no migration apply, no app deploy, no temporary open access.
- **2026-12-07 evening — Production prep (no publish / no cloud writes).** Saved fixed-role rules to `private-backups/`. Isolated cutover rehearsal on `:8090` **OK** (catalog + registry + votingCopy; legacy voting retained; rollback verified). Cloud inventory script ready (`scripts/cloud-readonly-inventory.js`) but **blocked** without ADC. Criterion totals: Dev 33/35, Prod 2/27, Blocked 3. Next: owner `npx firebase-tools login` + `gcloud auth application-default login`, then inventory. `--clear-legacy` deferred by design.
- **2026-12-07 ~20:23 — Cutover emulator stopped.** Terminal had stayed on “Waiting for terminal” because `emulators:start` for `demo-tjckw-cutover` was still running after rehearsal finished. Confirmed `00-summary.json` `ok: true`, then stopped only cutover hub PID (port 4610) and Firestore java (port 8090). Preserved `:4173` and `:8080`. No cloud cutover. Auth blocker unchanged.
- **2026-12-07 ~21:05 — ADC + cloud inventory.** Firebase CLI already `tjckw.cb@gmail.com`. Installed official Cloud SDK to `%LOCALAPPDATA%\Google\Cloud SDK\...` (winget admin installer failed; zip+quiet install with verified CA bundle). ADC login completed. Read-only inventory: admin UID `apVuLBBlq8bFvXcrcPhzKRgGc3a2`; no `roleCatalog`/`adminRegistry`/`memberVoting`; complete dump in `private-backups/cloud-inventory-2026-12-07_210445/` (not restricted). Records classified **uncertain** (2 members / 1 service). Prod criteria 5/27. No cloud writes, no rules publish, no deploy.
- **2026-12-07 ~21:15 — Dump restore + JSON compare + live dry-run.** Private dump restore-verified on `:8090` (`RESTORE_VERIFY_OK`). Compared to newest Drive data file `Service records\11\church-recorder-data-2026-11-10.json`: **no ID overlap** (cloud 2/1/3 vs JSON 63/82/1888). Live migration dry-run: create `adminRegistry/app` for Victor `apVuLBBlq8bFvXcrcPhzKRgGc3a2` only; catalog missing (app seed); votingCopy 0 (blank legacy); second user roles preserved. Cutover `:8090` stopped. Final cutover/rollback plan ready for approval. No deletes, no `--clear-legacy`, no publish/deploy.
- **2026-12-07 ~21:30 — Official Dec 7 backup.** Single file `H:\My Drive\Service Record\Service&Membership Record\church-recorder-backup-2026-12-07.json` (SHA-256 `74D3FBB8…EB195`). Validated counts 63/90/2088. Import dry-run vs cloud: no id overlap; preserve cloud-only; 2383 planned writes (settings patch 1). Catalog bootstrap rehearsal **OK** (Victor registry; second user service/attendance write; no settings/voting). No official import, no rules publish, no deploy.
- **2026-12-07 ~21:35 — Final prep reconcile.** Content compare: 0 possible dupes (cloud-only TEST-named). Attendance 2166 = 2088 present + 78 markers; refs clean; repeat import 0 ops; final attendance docs 2169. Settings patch detailed (official serviceTypes/groups; flag stale meta.driveFileName). Console read-only: Firestore `northamerica-northeast2`, Google IdP enabled, domains include `victorwkliu.github.io`+`localhost`. Still ask owner: project owner email, Spark plan. Dev open = 2 physical .11 checks only. Staged approval plan recorded. No publish/import/deploy.
- **2026-12-07 ~21:45 — Local Auth restore.** Cause: earlier cutover/hub teardown left Auth `:9099`, UI `:4000`, and hub `:4400` stopped; orphan Firestore java alone kept `:8080` (started ~14:59). PC Google popup → `127.0.0.1:9099` `ERR_CONNECTION_REFUSED`; PC and iPad could not sign in. Preserved live FS (`emulator-backups/live-preserve-20261207-214307/`, attendance **110**) + saved Auth accounts; restarted `emulators:start --import` (staging + `--export-on-exit=emulator-data`); restored live dump over older import. Victor emulator UID **`fUll1pksBLxXskcDWNrLN4JfebwL`** unchanged, `status=approved`, `roles=[administrator]`, in `adminRegistry/app.uids`. Auth bound `0.0.0.0:9099`; LAN `192.168.2.247` Auth OK; iPad on-page email sign-in path preserved. Browser: PC `localhost:4173/?emulator=1` and iPad LAN URL both Connected as Victor Administrator with shared records. Owner screenshot: `tjckw.cb@gmail.com` **Owner**. Prior Stage 7 physical passes stay historical; availability was blocked until this repair. No cloud writes, no rules publish, no deploy. Servers left running (`4173`/`9099`/`8080`/`4000`/`4400`).
- **2026-12-07 ~21:55 — Spark + export + recount.** Project Overview screenshot: **Spark** verified. `firebase emulators:export ./emulator-data --force` against live hub (Auth Victor+iPad tester; Firestore attendance **110**). Both URLs serve **Build 2026-12-07.11**. Checklist totals recounted from criteria: Dev **35/37**, Prod **16/29** (Stage2 **9/10**, Stage3 dry-run/reconcile **2/2**, Stage8 prep **5/11**). Policy: tear down isolated cutover (`:8090`/`4610`) only — never the main `demo-tjckw-recorder` stack. No cloud writes, no rules publish, no deploy.
- **2026-12-07 ~22:05 — Stage 7 physical complete.** Owner screenshots: PC + iPad show Build **2026-12-07.11**, Help database/backup wording, App Information database blurb. Stage 7 → Verified complete. Dev **37/37**; verified stages **6/8**. Stage A approval plan expanded with exact rules (`a6bfa42` / blob `13ad3ab4…`), indexes (`d331de5` blob `01e1a760…` / SHA-256 `42CC813B…`), registry UID, catalog bootstrap URL `http://localhost:4173/?cloud=1`, fresh backup steps, access matrix. App release commit pinned separately for Stage B: **`d331de5f24f8098b4ddadf0f982b4ab26395f5ff`**. No production changes executed.
- **2026-12-07 ~22:25 — Stage A partial; stopped for catalog.** Fresh dump `private-backups/cloud-inventory-2026-12-07_221034/` (`completeDump: true`). Rollback rules file confirmed (`hasRole`). Dry-run matched (`adminRegistry=1`, catalog-missing, `votingCopy=0`). Published pinned rules+indexes. Applied registry as operator **Victor Liu** → `adminRegistry/app.uids=["apVuLBBlq8bFvXcrcPhzKRgGc3a2"]`, converged, no emulator UID; members/services/attendance unchanged (2/1/3). **Stop:** cloud `roleCatalog/app` still absent (no `roles.seed` audit). Agent `?cloud=1` tab not signed in (earlier popup-blocked). Emulator still has Administrator+catalog — likely the session reported as signed-in. Client access checks **not** run. Stage B/C not started. No rollback (rules+registry intentional; catalog seed still required on exact cloud URL). Prod **17/29** (Stage2 rules publish checked).
- **2026-12-07 ~22:30 — Stage A complete.** Physical PC screenshots confirmed `?cloud=1`, Build **2026-12-07.11**, Victor Administrator, Cloud `tjckw-service-membership` Toronto. Cloud verify: `roleCatalog/app` revision 1, **14** index keys, updatedBy Victor cloud UID; audit `roles_r1` action **`roles.seed`** actor `apVuLBBlq8bFvXcrcPhzKRgGc3a2` at `2026-12-08T03:24:35.425Z`; registry Victor-only. **Access matrix evidence label:** rules-unit-testing against published `firestore.rules` using a **live cloud snapshot** (not live Google client sessions on deployed cloud), plus live unsigned REST **403**. Report `private-backups/stage-a-client-rules-2026-12-08T03-28-59-873Z/`. Counts unchanged 2/1/3. Stopped before Stage B/C at that time.
- **2026-12-07 ~22:40 — Stage B complete.** Rollback tag `checkpoint/production-2026-11-11.6` → `1a4193e` preserved. Merged pin `d331de5…` into `main` (`341a1bc`); added public `firebase-config.js` for Pages (`772f252`/`1dfa6f0`); pushed `origin/main`. Live URL serves Build **2026-12-07.11**, `projectId=tjckw-service-membership`, no private_key; private-backups/emulator-data/backups **404**. **Simulated browser:** build+config+Google chooser OK; admin popup completion **blocked** in agent (`auth/popup-blocked`) — physical live sign-in still required at that time. Feature-branch unrelated work restored (checklist/scripts). **Stage C not authorized.** Prod **19/29**.
- **2026-12-07 ~22:45 — .12 pushed unpublished; live .11 confirmed on one device.** Feature branch commit `acff03f` (**Build 2026-12-07.12** sign-in init gate) pushed to `origin/feature/firebase-multi-user` (remote SHA `acff03fbd9802c0ac1dc37deb187c488e5243018`). **Not** merged to `main`, **not** published to Pages (live remains **2026-12-07.11**), **Stage C not authorized**. Owner confirmed live Pages **.11 works on the already-confirmed device**; do **not** mark both PC and iPad live-site acceptance without separate confirmation — unconfirmed physical live checks stay open. Prod counts unchanged **19/29**; Dev **37/37**.
- **2026-12-07 ~23:00 — Prod acceptance prep (live .11; no .12 publish; no Stage C).** Fresh cloud dump `private-backups/cloud-inventory-2026-12-07_230013/` (2/1/3 TEST; catalog+registry present). TEST-only backup `private-backups/test-records-backup-2026-12-07_230013/`. Restricted Drive complete backup filed and verified: `church-cloud-complete-backup-2026-12-07_230013.json` (SHA-256 `D3972221…292DE79`). Stage 6 restore criterion **passed** via existing dump→emulator `RESTORE_VERIFY_OK` (in-app live Import not repeated). Required Prod recount **21/28** (Stage6 **2/3**; Stage8 required **7/10**; rollback conditional / excluded from denom). Second cloud user `liukochien@gmail.com` is approved recorder (not Viewer/pending) — **ask before role changes**. Next: physical check 1 admin sign-in both devices on live URL.
- **2026-12-08 ~08:35 — Live .11 physical passes recorded.** PC+iPad Administrator sign-in; service topic live update without refresh; same-field conflict dialog; **Keep the saved value** both devices match without refresh. Stage4 Prod **1/1**; Stage5 conflict **done** (Viewer/pending still open); Stage6 sync **3/3**. Required Prod **24/28**. Sole non-admin candidate for restricted checks: `liukochien@gmail.com` (approved recorders). Victor admin + registry untouched. Temporary Viewer change **proposed, not applied**. .12 unpublished; Stage C unauthorized.
- **2026-12-08 ~08:33 — Temporary Viewer applied (owner-approved).** Preserved `liukochien@gmail.com` profile under `private-backups/viewer-temp-2026-12-08T13-33-37-306Z/` (`status:approved`, roles serviceRecorder+attendanceRecorder+serviceAttendanceRecorder). Set roles to `["viewer"]` only; status stayed approved. Victor administrator + `adminRegistry` unchanged (Victor-only UID). Pending change **not** applied. Restore after physical Viewer check (pass or fail). .12 unpublished; Stage C unauthorized.
- **2026-12-08 ~08:40 — Viewer partial + restore verified.** iPad screenshots: Viewer role, TEST members/service visible, no member/service editing controls. **Attendance restriction not confirmed** — criterion left open. Restored `liukochien@gmail.com` to `status:approved` + exact roles `serviceRecorder`/`attendanceRecorder`/`serviceAttendanceRecorder` (verify `private-backups/viewer-restore-2026-12-08T13-40-42-839Z/`). Victor administrator + `adminRegistry` Victor-only unchanged. Pending-account testing **unauthorized**. Required Prod still **24/28**. .12 unpublished; Stage C unauthorized.
- **2026-12-08 ~08:55 — Full Viewer pass; pending applied.** Owner confirmed Viewer attendance mark/save unavailable on iPad — **full Viewer check passed**. Account was **already restored** (not still Viewer) when pending requested; reported then applied temporary pending. Preserved recorder profile `private-backups/pending-temp-2026-12-08T13-53-49-535Z/`. Set `liukochien@gmail.com` → `status:pending`, `roles:[]`. Victor + `adminRegistry` unchanged. Awaiting physical pending result then restore. Required Prod still **24/28** (Stage5 pending open). .12 unpublished; Stage C unauthorized.
- **2026-12-08 ~08:57 — Pending pass + restore verified.** iPad: approval-required message, church records inaccessible, Sign out works. Restored `liukochien@gmail.com` → `approved` + exact `serviceRecorder`/`attendanceRecorder`/`serviceAttendanceRecorder` (`private-backups/pending-restore-2026-12-08T13-57-32-219Z/`). Victor + `adminRegistry` unchanged. Stage5 Prod **2/2**. Required Prod **25/28**. Remaining required = Stage8 **3** open (Stage C import/cutover/sign-off + post-cutover smoke gaps). .12 unpublished; Stage C unauthorized.
- **2026-12-08 ~09:05 — Stage C official import applied.** Pre-write: source SHA matched `74D3FBB8…`; fresh dump `cloud-inventory-2026-12-08_085856/` (2/1/3); dry-run **2383** ops identical to reviewed plan. Apply `scripts/official-import-apply.js` → members **65**, services **91**, attendance **2169**, memberVoting **63**; TEST ids preserved; users/registry/catalog unchanged; no legacy clear; source file untouched. Post dump `cloud-inventory-2026-12-08_090322/`. Fixed dry-run state assembly for memberVoting; repeat dry-run **0**. `verifyImport` ok; attendance refs clean (2088 official present + 1 TEST). Admin complete backup stamped (`scope:complete`) → Drive `church-recorder-complete-backup-2026-12-08_post-stageC.json` (SHA `C7E66661…`). TEST effect: +2 members/+1 service in denominators; service title currently *iPad conflict test*. Required Prod **27/28**. Remaining: physical PC/iPad official-record confirmation. .12 unpublished.
- **2026-12-08 ~09:15 — PC post-import + in-app complete download.** Owner: PC official display **passed**; used **Download complete backup JSON**. Located sole new candidate `H:\My Drive\Service Record\Service&Membership Record\church-recorder-backup-2026-12-08_091230.json` (SHA `24D46CB1…81BCC66`). Validated: `meta.export.scope=complete`, members **65**, services **91**, present marks **2089**. Voting nuance: file embeds corporateVoting on **65** members = **63** official + **2** TEST blank templates (cloud `memberVoting` still **63**). Validated copy saved without overwrite: `church-recorder-complete-backup-2026-12-08_091230-in-app-validated.json`. **iPad post-import still open.** .12 unpublished.
- **2026-12-08 ~10:12 — Checklist closed.** iPad post-import **passed**: official Dec 5 services visible; Members shows **65** with official records. Stage8 Prod **10/10**; required Prod **28/28**; verified stages **8/8**. Required launch gates **none**. Separate follow-ups retained: unpublished Build **.12** (`acff03f`); TEST cleanup only with approval. Rollback conditional / unused.
- **2026-12-08 ~10:24 — Post-launch enhancement (not a reopen):** Administrator-only Settings **Invite users** (mailto + copy invitation + copy live link); Build candidate **2026-12-08.11** includes .12 sign-in init gate. Launch checklist remains closed. TEST records not deleted.
- **2026-12-08 ~10:35 — Candidate Build 2026-12-08.11 prepared on branch (unpublished):** Invite users Settings panel + retained .12 Firebase init gate; `npm test` green including `invite-users.test.js`. Feature branch push only — **do not publish** Pages until reviewed. Launch checklist still closed **8/8 · 28/28**. TEST records retained.
- **2026-12-08 ~12:00 — Hosting URL cutover prepared (not deployed):** Preferred Hosting site `tjckw-service-membership-recorder` created in project `tjckw-service-membership` (URL `https://tjckw-service-membership-recorder.web.app/`). Candidate Build **2026-12-08.12** centralizes that canonical URL, adds Compose in Gmail + Open email app invite flow, Hosting allowlist in `firebase.json` / `.firebaserc`. Pages left unchanged; no redirect/disable. Awaiting review before Hosting deploy and Auth domain confirmation. TEST/records/roles/rules untouched.
- **2026-12-08 ~12:05 — Hosting deploy authorized and completed:** Build **2026-12-08.12** (`7f85413`) deployed `--only hosting:app` to `https://tjckw-service-membership-recorder.web.app/`. Auth domain confirmed. Pages unchanged.
- **2026-12-08 ~12:30 — Post-hosting UI candidate (unpublished):** Build **2026-12-08.13** — invite draft wording, neutral light buttons with pressed states, Appearance System/Light/Dark (local only). Hosting/Pages not updated until review.
- **2026-12-08 ~12:45 — Remove user candidate (unpublished):** Build **2026-12-08.14** adds administrator **Remove user** (profile delete + audit; Auth account kept; pending on re-sign-in). Includes prepared `firestore.rules` delete path — **do not deploy rules/Hosting until review**. No live users removed.
