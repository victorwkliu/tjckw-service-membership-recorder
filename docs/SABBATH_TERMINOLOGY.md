# Sabbath service terminology

Sabbath services are held on Saturdays and are labelled **Sabbath Morning** and **Sabbath Afternoon**. Earlier builds used "Sunday Morning" and "Sunday Afternoon" as examples and defaults.

## What changed in the code

- The standard service types, the Settings example text, the synthetic demo (`synthetic/seed-church.json`), and the test fixtures use Sabbath wording.
- Synthetic Sabbath services are dated on Saturdays. Their ids (`syn-s-morning`, `syn-s-afternoon`) and attendance links are unchanged.
- Morning still sorts before Afternoon on the same date.
- The app does not rename saved service types, change saved dates, or edit saved records. Custom types such as "Youth Night" are untouched.

## Reviewing existing Sunday-labelled data

The read-only tool `sabbath-label-review.js` reads a church backup JSON and lists every Sunday-labelled type and service, with a proposed correction. It writes nothing.

```
node sabbath-label-review.js church-recorder-backup-YYYY-MM-DD_HHmmss.json --markdown
```

Keep the output with the backup in the church Google Drive folder. Do not commit it.

## Proposed correction for official records (for review, nothing applied)

1. Take a complete backup first (Settings, Database, backup, import and recovery).
2. Type names: rename "Sunday X" to "Sabbath X". If the Sabbath name already exists, approve a merge first.
3. Records: keep each service id and its attendance. Change the type only after approval.
4. Dates: a Sunday date on a Sunday-labelled service is flagged. The tool proposes the Saturday before, but a date changes only after the church confirms it.
5. Services on a Sunday that are not Sunday-labelled are listed for information only.

## Findings in the local emulator (synthetic test data)

The emulator `settings/app` document held two types that said Sunday: "Sunday Morning" and "Sunday Afternoon". They were added with the earlier "Add standard service types" button, before this change. No services used them (the emulator has 0 services).

Applied on 2026-12-07 through the normal Settings workflow in the running `demo-tjckw-recorder` emulator: "Sabbath Morning" and "Sabbath Afternoon" were added with the Add box, then the two Sunday types were removed. The saved list is now ESSC, Sabbath Morning, Sabbath Afternoon. Both the Service Records filter and the Add Service dropdown show the Sabbath names, and a second signed-in browser received the change without a reload or sign-out. The corrected state was exported to `emulator-data` so the names survive a restart. No service records were created, changed or deleted.

Code defaults only apply to an empty list. A saved list is never overwritten by a default, so a saved Sunday label needs this Settings correction in every environment.

Official church records have not been inspected or migrated. Run the tool on an official backup when the church is ready to review it.
