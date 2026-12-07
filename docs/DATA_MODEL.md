# Version 2 data model

The app state is still the official JSON shape the current screens use. Firestore stores each record separately. A save uploads the changed documents, not the whole JSON file.

## Collections

| Collection | Document id | Purpose |
|---|---|---|
| `members` | existing member id | One member, including address and ESSC dates. Carries cached `familyId` and `family` fields. Never carries `corporateVoting` (rules refuse it) |
| `memberVoting` | member id | Corporate voting legal-register fields (`corporateVoting`). Follows the Legal records permission, not Members |
| `families` | existing family id | Household. Read with Families view |
| `familyMembers` | `{familyId}__{memberId}` | One family relationship. Ending it sets `active: false`. Read with Families view |
| `services` | existing service id | Service details and ESSC counts. Attendance is not stored as one array |
| `attendance` | `entry__{serviceId}__{memberId}` | One present/absent mark. The id prevents duplicates |
| `attendance` | `record__{serviceId}` | Marker that attendance was saved for that service |
| `boardMinutes` | existing minute id | Board meeting record |
| `settings` | `app` | Lists, column prefs, and shared Drive/app links |
| `users` | Firebase Auth uid | `status` and `roles` |
| `roleCatalog` | `app` | `roles` (id, name, predefined, preset, actions) and `index`. Permissions are stored only in `index` |
| `adminRegistry` | `app` | `uids` of every approved administrator, `change` (the last add or remove), `revision`. Administrators only |
| `auditLogs` | see below | Append-only. Administrators can read them |

Each church document stores `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, and `revision`. Deletes of members, families, services, and board minutes set `archived: true` so the id and links remain.

### Service types and dates

Sabbath services are held on Saturdays. The standard service types are **Sabbath Morning**, **Sabbath Afternoon**, and **ESSC**. They are added only through the Settings button "Add standard service types", which appears while the list is empty and never replaces existing types. Custom service types stay as the church entered them.

On one date, a Morning service sorts before an Afternoon service. The order uses the start time first. When a start time is missing, it uses the words "morning" and "afternoon" in the type name, so older and custom names keep their order.

Synthetic demos and test fixtures place Sabbath services on Saturdays. Existing saved types, service ids, dates, and attendance links are never renamed or moved by the app. See [SABBATH_TERMINOLOGY.md](SABBATH_TERMINOLOGY.md) for reviewing records that still say Sunday.

## One permission configuration

`roleCatalog/app.index` has fourteen fixed keys (`membersView`, `membersEdit`, `familiesView`, `familiesEdit`, `servicesView`, `servicesEdit`, `attendanceView`, `attendanceEdit`, `boardMinutesView`, `boardMinutesEdit`, `legalRecordsView`, `legalRecordsEdit`, `reportsView`, `reportsEdit`). Each is a list of role ids. The security rules read this index. The app also derives every permission it displays from it. Role records do not store permissions, and a `permissions` field written by hand is ignored.

A catalog with no valid index grants nothing to non-administrators, in the app and in the rules. An administrator initializes it from Settings, Roles & Permissions, or the migration does (`docs/SECURITY_MIGRATION.md`).

`actions` (such as `backupExport`) are client-side gates. The rules do not enforce them. The data they would expose is already limited by the area permissions.

## Members and Families are independent

- Members view reads `members`. Families view reads `families` and `familyMembers`.
- Changing a member's `familyId` or `family` changes a family relationship, so it needs Families edit.
- Families edit alone can change only those two fields of a member, plus the revision stamp.
- Creating a member with blank family fields needs only Members edit.

## Administrator list

Any change that adds or removes an approved administrator (a status change to or from `approved`, or adding or removing the `administrator` role) must change `adminRegistry/app` by exactly that account in the same commit. The rules compare both documents after the commit, so a stale read fails. The list can never be empty. Two administrators who each remove the other cannot both succeed.

The first list is created by an administrator from Settings, Authorized users. It names only the creator, and the others are added one at a time.

## Audit entries

Every `users`, `roleCatalog`, and `adminRegistry` write is committed with its own audit entry, named by what it changes: `user_{uid}_r{revision}`, `roles_r{revision}`, `adminRegistry_r{revision}`. The rules refuse the write without it.

Each entry holds `id` (equal to the document id), `actorUid` (the signed-in user), `action`, `at` (the browser clock, for display), and `serverAt` (the server clock, which the browser cannot choose). Only administrators may use the `users.`, `roles.`, `adminRegistry.`, and `migration.` actions or the `area` field. Other users' entries use ids beginning `a_`. Entries cannot be changed or deleted.

## Backups and exports

- A **complete backup** (`church-recorder-backup-*.json`) is administrator-only. It carries `meta.export.scope: "complete"` and can be imported.
- A **restricted export** (`church-recorder-restricted-export-*.json`) is what a non-administrator with the export action receives. It holds only what that account can read, lists `omittedCollections`, and carries `meta.export.scope: "restricted"`. Import refuses it.

`corporateVoting` is the legal register for a member and lives in `memberVoting`. Only roles with Legal records edit can change it.

## Writes that used to save the whole file

These actions still update the screen immediately and then save only the affected documents:

- Add, edit, delete, or archive a member
- Add, edit, or archive a service, including ESSC counts
- Save attendance. Only checkboxes changed since the list was opened are written. Other people's marks on untouched names are left alone
- Create, rename, merge, unlink, or delete a family. The family, its links, and the members' family fields are one transaction
- Edit service types, groups, statuses, membership categories, or column settings
- Import a legal-register file or board minutes
- Import member addresses
- Save the Drive folder label

JSON import is a separate administrator action. It upserts by id, can be dry-run, and a repeated import does not create a second copy. Export rebuilds the previous JSON shape, including `attendedBy`, for Google Drive.

## Conflict handling

A transaction reads the server document first.

- Another person changed a different field: both values are kept.
- Another person changed the same field: the save stops and the screen shows the original, current, and proposed values.
- The same save sent again writes nothing new when the server already has those values.
- A failed save leaves the edits on screen. Retry uses the same document ids.

## Queries

Member, family, service, board-minute, and settings listeners stay open. Attendance is loaded with a `serviceDate` range for the services on screen, plus a listener for the service currently being marked. Reports recalculate from the records loaded after a successful update.
