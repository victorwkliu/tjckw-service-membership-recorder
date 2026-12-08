# Security migration (Build 2026-12-04.9)

This procedure brings a **development** Firestore project from the older data shape to the shape the Build .9 rules expect. It is safe to repeat. A run that has nothing left to do writes nothing.

Do not run it against official church records until the security review is approved. Nothing in this repository runs it automatically.

## What it changes

| Phase | Writes | Why |
|---|---|---|
| `catalog` | `roleCatalog/app` | Stores permissions only in `index`. Removes role-level `permissions` copies and the legacy `administratorUids` field |
| `adminRegistry` | `adminRegistry/app` | Creates or repairs the list of approved administrators from `users/` |
| `votingCopy` | `memberVoting/{id}` | Copies each legacy `members/{id}.corporateVoting` map. Uses create, so it never overwrites |
| `votingClear` | `members/{id}` | Removes the legacy field, only where `memberVoting/{id}` already holds an identical copy that was read in this run. Needs `--clear-legacy` |

Each applied phase also writes an audit entry `migration_{phase}_{timestamp}` with the operator name and the server time.

Until `catalog` has run, an old catalog has no `index`. The rules fail closed: only administrators can read church records. That is expected, and the first phase fixes it.

## Before you start

1. Use the emulator first. Seed it with the synthetic file, then rehearse the whole procedure.
2. For a real development project, export a **complete backup** (Settings, Download complete backup JSON, signed in as an administrator). A restricted export is not a backup. Store it in the church Drive folder, not in this repository.
3. Confirm there is at least one approved administrator. The migration stops if there is none, because the administrator list can never be empty.
4. The command line tool needs `firebase-admin` or `@google-cloud/firestore`. These are not project dependencies. Install them outside the synced folder and set `NODE_PATH` to that `node_modules`. The tool uses Application Default Credentials.

## Procedure

Dry run first. It reads and plans, and never writes.

```
node security-migration-cli.js --project demo-tjckw-recorder --emulator 127.0.0.1:8080
```

Read the findings.

- `error` stops the run. Fix it first.
- `high` needs a person to decide. `voting-conflict` means `members/{id}` and `memberVoting/{id}` hold different values. Neither is changed.
- `warning` explains something that was adjusted, such as `permission-drift` (below).
- `info` is routine.

Apply to the emulator:

```
node security-migration-cli.js --project demo-tjckw-recorder --emulator 127.0.0.1:8080 --apply --operator YOUR_NAME
```

Apply to a real development project. The tool refuses unless the project is named twice and a backup is confirmed:

```
node security-migration-cli.js --project YOUR_DEV_PROJECT --apply --operator YOUR_NAME --confirm-project YOUR_DEV_PROJECT --backup-confirmed
```

After applying, the tool reads the database again and plans again. `Remaining after verification: 0 write(s) (converged)` means it is finished. If it reports remaining writes, run it again, then read the findings.

The report file `security-migration-report-*.json` lists phases, paths, and finding codes. It holds no names or values. It is gitignored. Keep it with the backup.

### Removing the legacy voting fields

Run this separately, after the app has been checked against the copied `memberVoting` records:

```
node security-migration-cli.js --project YOUR_DEV_PROJECT --apply --operator YOUR_NAME --confirm-project YOUR_DEV_PROJECT --backup-confirmed --clear-legacy
```

Members with a `voting-conflict` keep their legacy field until a person resolves the difference. Until then the field stays readable by anyone who can read members.

### If role permissions and the index disagree

By default the stored index stays authoritative, because it is what the rules enforced. No one's access changes, and the finding `permission-drift` lists the roles. If the role-level permissions are the intended ones, rerun the dry run with `--prefer-role-permissions`. That reports `access-change` findings. Read them before applying.

### After the migration

1. Sign in as an administrator. Settings, Authorized users should no longer offer to set up the administrator list.
2. Settings, Roles & Permissions should show no "index not initialized" banner.
3. Sign in as a non-administrator for each preset role and confirm the expected screens.
4. Confirm a Board member can open the voter register, and a Viewer cannot.

## Rollback

The migration only adds or replaces documents it names, and removes one field.

1. Stop. Do not run anything else.
2. Restore the catalog from the backup JSON (administrator import), or put back the previous `roleCatalog/app` from the pre-migration export of that document.
3. `adminRegistry/app` and `memberVoting/*` can stay. They are ignored by older builds. If you must remove them, an administrator does it in the console.
4. If `--clear-legacy` ran, restore `corporateVoting` on members from the backup, or from `memberVoting`.
5. Audit entries are append-only and stay. They record that the migration ran.

## Limits

- The command line tool has been tested against the emulator and an in-memory database, not a real project.
- The planner trusts the database at read time. Run it while no one is editing, or accept that a rerun may be needed.
- The administrator list is created from users who are approved administrators when the tool reads them. It cannot prove who should be an administrator.
