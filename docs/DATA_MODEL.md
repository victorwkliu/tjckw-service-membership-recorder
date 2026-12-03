# Version 2 data model

The app state is still the official JSON shape the current screens use. Firestore stores each record separately. A save uploads the changed documents, not the whole JSON file.

## Collections

| Collection | Document id | Purpose |
|---|---|---|
| `members` | existing member id | One member, including address, ESSC dates, and `corporateVoting` legal-register fields |
| `families` | existing family id | Household |
| `familyMembers` | `{familyId}__{memberId}` | One family relationship. Ending it sets `active: false` |
| `services` | existing service id | Service details and ESSC counts. Attendance is not stored as one array |
| `attendance` | `entry__{serviceId}__{memberId}` | One present/absent mark. The id prevents duplicates |
| `attendance` | `record__{serviceId}` | Marker that attendance was saved for that service |
| `boardMinutes` | existing minute id | Board meeting record |
| `settings` | `app` | Lists, column prefs, and shared Drive/app links |
| `users` | Firebase Auth uid | `status` and `roles` |
| `auditLogs` | hash of the write | Append-only. Administrators can read them |

Each church document stores `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, and `revision`. Deletes of members, families, services, and board minutes set `archived: true` so the id and links remain.

`corporateVoting` is the legal register for a member. Security rules allow only an administrator to change that object. Other membership fields can be edited by a membership recorder.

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
