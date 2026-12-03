# Recovery procedure

Use this if Version 2 must be taken offline and the church needs the previous official file again.

## What is already saved

- Production checkpoint tag: `checkpoint/production-2026-11-11.6`
- That tag is Build **2026-11-11.6**, commit `1a4193e`, which is the current GitHub Pages app
- The Version 2 work is on branch `feature/firebase-multi-user` and is not the live site until it is merged
- Before any production import, export `church-recorder-backup-YYYY-MM-DD_HHmmss.json` (America/Toronto) and store it in the church Google Drive folder, outside this public repository

## Return to the file-based app

1. Stop new official edits in Version 2.
2. In Version 2 Settings, download a backup JSON and confirm the member, service, and attendance counts.
3. Put that file in the church Drive folder. Keep the pre-migration JSON as well.
4. On GitHub, the live site is whatever is published from the production branch. To restore Build 2026-11-11.6, check out `checkpoint/production-2026-11-11.6` and publish that commit again. Do not force-push unless the project owner asks.
5. Open the restored site and use **Load official file** to open the JSON backup.
6. Confirm member counts, the latest service date, and one attendance list before recording anything new.

## If a Firestore write was wrong

- Export the current database to JSON first.
- An administrator can import an earlier official JSON. Import matches existing ids, so retrying it does not create a second copy of the same member or service.
- Import does not delete database records that are missing from the file. Review the preview counts and warnings before turning off dry run.
- Archived members remain in Firestore with `archived: true` and are hidden in the app. Family links for an archived member are kept with `active: false`.

## What not to commit

Church JSON, `firebase-config.js`, service-account keys, and files named `church-recorder-backup-*.json` stay out of the public repository.
