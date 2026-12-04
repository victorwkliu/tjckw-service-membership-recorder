# Development deployment and rollback checklists

For the Firebase **development** project only. This branch is not the production site. Do not use these steps for official church records, and do not merge to `main` or publish to GitHub Pages from them.

Nothing here has been run. Each box is for the person doing the deployment.

## A. Before deploying

- [ ] On branch `feature/firebase-multi-user`, working tree clean, commit recorded
- [ ] `npm test` passes
- [ ] `npm run test:rules` passes (emulator, all checks)
- [ ] The build label in the app and `APP_BUILD` agree
- [ ] The target is the development project, not the production project. Check `firebase use` or pass `--project YOUR_DEV_PROJECT`
- [ ] The development project holds only synthetic data. If it holds anything real, stop
- [ ] A complete backup JSON of the development data exists (administrator download), or the project is disposable
- [ ] The previous rules are saved. Copy the currently published rules from the console (Firestore, Rules) into a file outside the repository, or write down the commit that deployed them
- [ ] At least one approved administrator account exists, and you can sign in as it

## B. Deploy rules first, then migrate, then the site

The Build .9 rules are stricter than .8. An app that does not know them cannot change users or roles, and a catalog without an index grants non-administrators nothing. Order matters.

1. [ ] Dry run the migration against the project (`docs/SECURITY_MIGRATION.md`)
2. [ ] Deploy the rules: `npx firebase-tools deploy --only firestore:rules --project YOUR_DEV_PROJECT`
3. [ ] Apply the migration phases `catalog` and `adminRegistry` (apply with `--phases catalog,adminRegistry`, then again without it to see `converged`)
4. [ ] Publish the Build .9 site to the development location only
5. [ ] Sign in as an administrator. Confirm Authorized users shows no setup notice and Roles shows no index banner
6. [ ] If the administrator list shows "Set up administrator list", press it once, then check every approved administrator is listed
7. [ ] Run `votingCopy`. Open the voter register as a Board member and compare a few members
8. [ ] Only after that is checked, consider `--clear-legacy`

If step 2 happens before step 3, non-administrators lose access until step 3 is done. That is safe, and it fixes itself when the catalog index is written.

## C. Smoke checks after deployment

Sign in as each synthetic account and check.

- [ ] Administrator: opens Settings, Roles, Authorized users. Cannot remove their own administrator access
- [ ] Administrator: removing another administrator updates the administrator list and writes two audit entries
- [ ] Membership recorder: edits a member's phone. Cannot change the member's family link unless the role also has Families edit
- [ ] Families-only role: sees families, not the members list
- [ ] Board member: opens legal records and board minutes
- [ ] Viewer: reads only. Cannot see board minutes, voting, or audit logs
- [ ] A non-administrator with the export action gets `church-recorder-restricted-export-*.json`. Only an administrator gets `church-recorder-backup-*.json`
- [ ] Pending and disabled accounts see nothing
- [ ] Settings shows no permission errors in the browser console during normal use

## D. Rollback

Decide quickly. Rolling back the rules is safe. Rolling back data needs the backup.

1. [ ] Announce a stop. No one edits during rollback
2. [ ] Rules: redeploy the previous rules (`git checkout PREVIOUS_COMMIT -- firestore.rules`, then deploy to the development project), or paste the saved copy into the console
3. [ ] Site: republish the previous development build
4. [ ] Data: leave `adminRegistry/app`, `memberVoting/*`, and audit entries in place. Older builds ignore them
5. [ ] Catalog: if the older build needs role-level permissions, restore `roleCatalog/app` from the backup. The older rules expect their own shape
6. [ ] If `--clear-legacy` ran, restore `corporateVoting` on members from the backup
7. [ ] Sign in as an administrator on the older build and repeat section C where it applies
8. [ ] Write down what failed and the exact error text before trying again

## E. Never in this step

- Do not import the official church JSON
- Do not merge to `main`
- Do not publish to the production GitHub Pages site
- Do not commit backups, exports, migration reports, `firebase-config.js`, or emulator logs
