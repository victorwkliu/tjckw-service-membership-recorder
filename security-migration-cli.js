#!/usr/bin/env node
/**
 * Command line runner for security-migration.js. See docs/SECURITY_MIGRATION.md.
 *
 *   node security-migration-cli.js --project demo-tjckw-recorder --emulator 127.0.0.1:8080
 *   node security-migration-cli.js --project demo-tjckw-recorder --emulator 127.0.0.1:8080 --apply --operator victor
 *   node security-migration-cli.js --project YOUR_DEV_PROJECT --apply --operator victor \
 *        --confirm-project YOUR_DEV_PROJECT --backup-confirmed [--clear-legacy]
 *
 * Dry run is the default. It never writes. A real project needs Application
 * Default Credentials and either firebase-admin or @google-cloud/firestore,
 * installed outside the synced project folder (set NODE_PATH to its
 * node_modules). Nothing here is bundled with the web app.
 */
'use strict';

const fs = require('fs');
const Migration = require('./security-migration.js');

const FLAGS_WITH_VALUE = ['project', 'emulator', 'operator', 'confirm-project', 'phases', 'report'];
const FLAGS = ['apply', 'clear-legacy', 'backup-confirmed', 'prefer-role-permissions', 'help'];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (!raw.startsWith('--')) throw new Error('Unexpected argument: ' + raw);
    const key = raw.slice(2);
    if (FLAGS.includes(key)) out[key] = true;
    else if (FLAGS_WITH_VALUE.includes(key)) {
      i += 1;
      if (i >= argv.length || argv[i].startsWith('--')) throw new Error('--' + key + ' needs a value');
      out[key] = argv[i];
    } else throw new Error('Unknown option: ' + raw);
  }
  return out;
}

// Refuse to write unless the operator has named the project twice and said a
// backup exists. The emulator needs none of that.
function checkOptions(args) {
  if (!args.project) throw new Error('--project is required');
  if (args.apply) {
    if (!args.operator) throw new Error('--operator is required with --apply so the audit entries name who ran it');
    if (!args.emulator) {
      if (args['confirm-project'] !== args.project) throw new Error('--confirm-project must repeat the --project value to write to a real project');
      if (!args['backup-confirmed']) throw new Error('--backup-confirmed is required to write to a real project. Export a complete backup first.');
    }
  }
  if (args.phases) {
    const unknown = args.phases.split(',').filter((phase) => !Migration.PHASES.includes(phase));
    if (unknown.length) throw new Error('Unknown phase: ' + unknown.join(', ') + '. Phases: ' + Migration.PHASES.join(', '));
  }
}

function adminAdapter(db, FieldValue) {
  return {
    async readCollection(name) {
      const snap = await db.collection(name).get();
      const out = {};
      snap.forEach((doc) => { out[doc.id] = doc.data(); });
      return out;
    },
    async readDoc(path) {
      const snap = await db.doc(path).get();
      return snap.exists ? snap.data() : null;
    },
    async commit(writes) {
      const batch = db.batch();
      for (const write of writes) {
        const ref = db.doc(write.path);
        if (write.kind === 'create') batch.create(ref, write.data);
        else if (write.kind === 'update') {
          const data = Object.assign({}, write.data);
          for (const field of write.deleteFields || []) data[field] = FieldValue.delete();
          batch.update(ref, data);
        } else batch.set(ref, write.data);
      }
      await batch.commit();
    },
    serverTimestamp() { return FieldValue.serverTimestamp(); }
  };
}

function loadFirestore(args) {
  if (args.emulator) process.env.FIRESTORE_EMULATOR_HOST = args.emulator;
  process.env.GCLOUD_PROJECT = args.project;
  try {
    const admin = require('firebase-admin');
    if (!admin.apps.length) admin.initializeApp({ projectId: args.project });
    return adminAdapter(admin.firestore(), admin.firestore.FieldValue);
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
  }
  try {
    const { Firestore, FieldValue } = require('@google-cloud/firestore');
    return adminAdapter(new Firestore({ projectId: args.project }), FieldValue);
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
    throw new Error('Install firebase-admin or @google-cloud/firestore outside the project folder and set NODE_PATH to its node_modules.');
  }
}

function summarize(result) {
  const lines = [];
  lines.push((result.dryRun ? 'DRY RUN. Nothing was written.' : 'APPLIED.') + ' Phases: ' + result.plan.phases.join(', '));
  for (const finding of result.plan.findings) lines.push('  [' + finding.severity + '] ' + finding.code + (finding.memberId ? ' ' + finding.memberId : '') + ': ' + finding.message);
  const planned = result.plan.writesByPhase;
  lines.push('Planned writes: ' + (Object.keys(planned).length ? Object.entries(planned).map(([phase, n]) => phase + '=' + n).join(', ') : 'none'));
  if (result.plan.summary.voting) lines.push('Voting: ' + JSON.stringify(result.plan.summary.voting));
  if (result.applied) {
    lines.push('Applied: ' + JSON.stringify(result.applied));
    lines.push('Remaining after verification: ' + result.remaining.writes.length + ' write(s)' + (result.remaining.writes.length ? ' (run again, or review findings)' : ' (converged)'));
  }
  if (result.plan.blocked) lines.push('BLOCKED: fix the error findings above. Nothing was written.');
  return lines.join('\n');
}

function reportFor(result) {
  // Counts and record ids only. No names, no field values.
  return {
    generatedAt: new Date().toISOString(),
    dryRun: result.dryRun,
    operator: result.plan.operator,
    phases: result.plan.phases,
    blocked: result.plan.blocked,
    findings: result.plan.findings,
    plannedWrites: result.plan.writes.map((write) => ({ phase: write.phase, path: write.path, kind: write.kind })),
    applied: result.applied,
    remainingWrites: result.remaining ? result.remaining.writes.map((write) => ({ phase: write.phase, path: write.path, kind: write.kind })) : null
  };
}

async function main(argv, deps) {
  const args = parseArgs(argv);
  if (args.help) {
    return { exitCode: 0, output: fs.readFileSync(__filename, 'utf8').split('*/')[0] };
  }
  checkOptions(args);
  const adapter = deps && deps.adapter ? deps.adapter : loadFirestore(args);
  const result = await Migration.runMigration(adapter, {
    apply: args.apply === true,
    operator: args.operator || 'dry-run',
    phases: args.phases ? args.phases.split(',') : undefined,
    clearLegacy: args['clear-legacy'] === true,
    preferRolePermissions: args['prefer-role-permissions'] === true
  });
  const reportPath = args.report || ('security-migration-report-' + new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14) + '.json');
  if (!(deps && deps.noReport)) fs.writeFileSync(reportPath, JSON.stringify(reportFor(result), null, 2));
  const unresolved = result.plan.blocked || (result.remaining && result.remaining.writes.length > 0);
  return { exitCode: unresolved ? 2 : 0, output: summarize(result) + '\nReport: ' + reportPath, result };
}

if (require.main === module) {
  main(process.argv.slice(2)).then((outcome) => {
    console.log(outcome.output);
    process.exit(outcome.exitCode);
  }).catch((err) => {
    console.error('Migration stopped: ' + err.message);
    process.exit(1);
  });
}

module.exports = { parseArgs, checkOptions, adminAdapter, main, summarize, reportFor };
