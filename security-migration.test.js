/**
 * Tests for the security migration planner and command line wrapper, against an
 * in-memory database. The Firebase Emulator run in firestore-rules.test.js
 * exercises the same code against the real rules.
 */
'use strict';

const assert = require('assert');
const Model = require('./church-model.js');
const Migration = require('./security-migration.js');
const Cli = require('./security-migration-cli.js');

const NOW = '2026-12-04T19:00:00.000Z';

let passed = 0;
function test(name, fn) {
  try {
    const out = fn();
    if (out && typeof out.then === 'function') {
      return out.then(() => { passed += 1; console.log('ok - ' + name); });
    }
    passed += 1;
    console.log('ok - ' + name);
  } catch (err) {
    console.error('FAIL - ' + name);
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  }
  return Promise.resolve();
}

function memoryDb(seed) {
  const docs = new Map(Object.entries(Model.clone(seed || {})));
  const log = [];
  const adapter = {
    async readDoc(path) { return docs.has(path) ? Model.clone(docs.get(path)) : null; },
    async readCollection(name) {
      const out = {};
      for (const [path, data] of docs) {
        const parts = path.split('/');
        if (parts[0] === name && parts.length === 2) out[parts[1]] = Model.clone(data);
      }
      return out;
    },
    serverTimestamp() { return { __serverTimestamp: true }; },
    async commit(writes) {
      for (const write of writes) {
        log.push(write.kind + ' ' + write.path);
        if (write.kind === 'create') {
          if (docs.has(write.path)) throw new Error('already exists: ' + write.path);
          docs.set(write.path, Model.clone(write.data));
        } else if (write.kind === 'update') {
          if (!docs.has(write.path)) throw new Error('missing: ' + write.path);
          const next = Object.assign({}, docs.get(write.path), Model.clone(write.data));
          for (const field of write.deleteFields || []) delete next[field];
          docs.set(write.path, next);
        } else {
          docs.set(write.path, Model.clone(write.data));
        }
      }
    }
  };
  return { docs, log, adapter };
}

function legacyCatalog() {
  let catalog = Model.defaultRoleCatalog();
  catalog = Model.createCustomRole(catalog, 'Youth', 'role_youth').catalog;
  catalog = Model.configureRole(catalog, 'role_youth', { services: 'edit' }, {}).catalog;
  return { roles: Model.clone(catalog.roles), administratorUids: ['admin'], revision: 3, updatedAt: NOW, updatedBy: 'admin' };
}

function person(status, roles) {
  return { email: 'x@example.test', displayName: 'X', status, roles, revision: 1 };
}

function legacyDb() {
  return memoryDb({
    'roleCatalog/app': legacyCatalog(),
    'users/admin': person('approved', ['administrator']),
    'users/admin2': person('approved', ['administrator']),
    'users/gone': person('disabled', ['administrator']),
    'users/viewer': person('approved', ['viewer']),
    'members/a': { id: 'a', firstName: 'A', revision: 2, corporateVoting: { boardAdmitted: true } },
    'members/b': { id: 'b', firstName: 'B', revision: 1, corporateVoting: { boardAdmitted: true } },
    'members/c': { id: 'c', firstName: 'C', revision: 1, corporateVoting: { boardAdmitted: '' } },
    'members/d': { id: 'd', firstName: 'D', revision: 1 },
    'members/e': { id: 'e', firstName: 'E', revision: 1, corporateVoting: 'yes' },
    'memberVoting/b': { id: 'b', memberId: 'b', corporateVoting: { boardAdmitted: false }, revision: 1 },
    'memberVoting/zz': { id: 'zz', memberId: 'zz', corporateVoting: {}, revision: 1 }
  });
}

const options = { operator: 'tester', now: NOW };
// A later run uses a later clock, as a real run does, so its audit ids differ.
const LATER = { operator: 'tester', now: '2026-12-04T20:00:00.000Z' };

async function main() {
  await test('a dry run plans the migration and writes nothing', async () => {
    const db = legacyDb();
    const result = await Migration.runMigration(db.adapter, options);
    assert.strictEqual(result.dryRun, true);
    assert.strictEqual(result.applied, null);
    assert.deepStrictEqual(db.log, []);
    assert.deepStrictEqual(result.plan.writesByPhase, { catalog: 1, adminRegistry: 1, votingCopy: 1 });
    assert.ok(result.plan.writes.every((write) => write.phase !== 'votingClear'));
  });

  await test('the catalog keeps permissions in the index only and drops the legacy administrator list', async () => {
    const db = legacyDb();
    await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    const catalog = db.docs.get('roleCatalog/app');
    assert.deepStrictEqual(Object.keys(catalog).sort(), ['index', 'revision', 'roles', 'updatedAt', 'updatedBy']);
    assert.strictEqual(catalog.revision, 4);
    assert.strictEqual(catalog.updatedBy, 'migration:tester');
    assert.ok(Object.values(catalog.roles).every((role) => role.permissions === undefined));
    assert.deepStrictEqual(catalog.index.servicesEdit.slice().sort(), ['role_youth', 'serviceAttendanceRecorder', 'serviceRecorder']);
    // Reading it back through the app's own normalizer reproduces the same permissions.
    const shown = Model.normalizeRoleCatalog(catalog);
    assert.strictEqual(shown.indexInitialized, true);
    assert.strictEqual(shown.roles.role_youth.permissions.services, 'edit');
    assert.strictEqual(Model.canWrite({ uid: 'u', status: 'approved', roles: ['role_youth'] }, 'services', shown), true);
    assert.strictEqual(Model.canWrite({ uid: 'u', status: 'approved', roles: ['role_youth'] }, 'members', shown), false);
  });

  await test('index and role permissions that disagree keep the index unless the operator chooses otherwise', async () => {
    const raw = Model.serializeRoleCatalog(Model.defaultRoleCatalog());
    raw.revision = 2;
    raw.roles = Model.clone(raw.roles);
    raw.roles.viewer.permissions = { members: 'edit' };
    const plan = Migration.planCatalog(raw, { operator: 'tester', now: NOW, preferRolePermissions: false });
    assert.ok(plan.findings.some((finding) => finding.code === 'permission-drift' && finding.severity === 'warning'));
    assert.deepStrictEqual(plan.writes[0].data.index, raw.index, 'the enforced index is unchanged');
    assert.ok(plan.writes[0].data.roles.viewer.permissions === undefined);

    const preferred = Migration.planCatalog(raw, { operator: 'tester', now: NOW, preferRolePermissions: true });
    assert.ok(preferred.findings.some((finding) => finding.code === 'access-change' && finding.severity === 'high'));
    assert.ok(preferred.writes[0].data.index.membersEdit.includes('viewer'));
  });

  await test('a missing or invalid catalog is reported, never invented', async () => {
    const missing = Migration.planCatalog(null, { operator: 'tester', now: NOW });
    assert.deepStrictEqual(missing.writes, []);
    assert.strictEqual(missing.findings[0].code, 'catalog-missing');
    const invalid = Migration.planCatalog({ roles: { viewer: { id: 'wrong' } }, revision: 1 }, { operator: 'tester', now: NOW });
    assert.deepStrictEqual(invalid.writes, []);
    assert.strictEqual(invalid.findings.some((finding) => finding.code === 'catalog-invalid' && finding.severity === 'error'), true);
  });

  await test('the administrator list is created from approved administrators and repaired when it drifts', async () => {
    const db = legacyDb();
    await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    assert.deepStrictEqual(db.docs.get('adminRegistry/app').uids, ['admin', 'admin2']);
    assert.strictEqual(db.docs.get('adminRegistry/app').revision, 1);
    db.docs.set('adminRegistry/app', { uids: ['admin', 'gone', 'viewer'], revision: 4, updatedAt: NOW, updatedBy: 'x' });
    const repair = await Migration.runMigration(db.adapter, Object.assign({ apply: true, phases: ['adminRegistry'] }, LATER));
    assert.ok(repair.plan.findings.some((finding) => finding.code === 'registry-drift'));
    assert.deepStrictEqual(db.docs.get('adminRegistry/app').uids, ['admin', 'admin2']);
    assert.strictEqual(db.docs.get('adminRegistry/app').revision, 5);
  });

  await test('with no approved administrator the migration is blocked and writes nothing', async () => {
    const db = memoryDb({
      'roleCatalog/app': legacyCatalog(),
      'users/gone': person('disabled', ['administrator']),
      'users/viewer': person('approved', ['administrator-not'])
    });
    const result = await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    assert.strictEqual(result.plan.blocked, true);
    assert.strictEqual(result.applied, null);
    assert.deepStrictEqual(result.plan.writes, []);
    assert.deepStrictEqual(db.log, []);
    assert.ok(result.plan.findings.some((finding) => finding.code === 'no-approved-administrator'));
    await assert.rejects(() => Migration.applyPlan(db.adapter, result.plan), /blocking findings/);
  });

  await test('legacy voting is copied without overwriting, and conflicts are reported', async () => {
    const db = legacyDb();
    const result = await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    assert.deepStrictEqual(db.docs.get('memberVoting/a').corporateVoting, { boardAdmitted: true });
    assert.strictEqual(db.docs.get('memberVoting/a').memberId, 'a');
    assert.strictEqual(db.docs.get('memberVoting/a').revision, 1);
    assert.deepStrictEqual(db.docs.get('memberVoting/b').corporateVoting, { boardAdmitted: false }, 'a different existing copy is never overwritten');
    assert.strictEqual(db.docs.has('memberVoting/c'), false, 'a blank legacy value is not copied');
    assert.strictEqual(db.docs.has('memberVoting/d'), false);
    assert.strictEqual(db.docs.has('memberVoting/e'), false, 'a value that is not a map is left alone');
    const codes = result.plan.findings.map((finding) => finding.code + ':' + (finding.memberId || ''));
    assert.ok(codes.includes('voting-conflict:b'));
    assert.ok(codes.includes('voting-not-a-map:e'));
    assert.ok(codes.includes('voting-orphan:zz'));
    assert.deepStrictEqual(result.plan.summary.voting, { legacy: 4, blank: 1, toCopy: 1, alreadyCopied: 0, conflicts: 1, toClear: 0, orphans: 1 });
    assert.strictEqual(db.docs.get('members/a').corporateVoting.boardAdmitted, true, 'legacy fields stay until --clear-legacy');
  });

  await test('a second run after success plans no writes', async () => {
    const db = legacyDb();
    const first = await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    assert.strictEqual(first.remaining.writes.length, 0);
    db.log.length = 0;
    const second = await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    assert.strictEqual(second.plan.writes.length, 0);
    assert.deepStrictEqual(second.applied, {});
    assert.deepStrictEqual(db.log, []);
  });

  await test('--clear-legacy removes only fields memberVoting already holds, and leaves the rest', async () => {
    const db = legacyDb();
    await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    const cleared = await Migration.runMigration(db.adapter, Object.assign({ apply: true, clearLegacy: true }, options));
    assert.deepStrictEqual(cleared.plan.writes.map((write) => write.path).sort(), ['members/a', 'members/c']);
    assert.strictEqual(db.docs.get('members/a').corporateVoting, undefined);
    assert.strictEqual(db.docs.get('members/a').revision, 3);
    assert.strictEqual(db.docs.get('members/a').firstName, 'A');
    assert.strictEqual(db.docs.get('members/c').corporateVoting, undefined);
    assert.deepStrictEqual(db.docs.get('members/b').corporateVoting, { boardAdmitted: true }, 'the conflicting member is untouched');
    assert.strictEqual(db.docs.get('members/e').corporateVoting, 'yes');
    assert.strictEqual(cleared.remaining.writes.length, 0);
  });

  await test('clearing never runs unless it is requested, and never trusts a copy that was not read', async () => {
    const db = legacyDb();
    const plain = Migration.planMigration({
      roleCatalog: null, adminRegistry: null, users: { admin: person('approved', ['administrator']) },
      members: { a: { id: 'a', corporateVoting: { boardAdmitted: true } } }, memberVoting: {}
    }, Object.assign({ clearLegacy: true }, options));
    // The copy has not been read yet, so nothing is cleared in this plan.
    assert.strictEqual(plain.writes.some((write) => write.phase === 'votingClear'), false);
    assert.strictEqual(plain.writes.some((write) => write.phase === 'votingCopy'), true);
    const without = await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    assert.strictEqual(without.plan.phases.includes('votingClear'), false);
    assert.throws(() => Migration.planMigration({}, Object.assign({ phases: ['nonsense'] }, options)), /Unknown migration phase/);
  });

  await test('each applied phase writes an attributed audit entry with a server timestamp', async () => {
    const db = legacyDb();
    await Migration.runMigration(db.adapter, Object.assign({ apply: true }, options));
    const entry = db.docs.get('auditLogs/migration_catalog_20261204T190000000Z');
    assert.strictEqual(entry.id, 'migration_catalog_20261204T190000000Z');
    assert.strictEqual(entry.actorUid, 'migration:tester');
    assert.strictEqual(entry.action, 'migration.catalog');
    assert.strictEqual(entry.area, 'migration');
    assert.deepStrictEqual(entry.serverAt, { __serverTimestamp: true });
    assert.ok(db.docs.has('auditLogs/migration_adminRegistry_20261204T190000000Z'));
    assert.ok(db.docs.has('auditLogs/migration_votingCopy_20261204T190000000Z'));
  });

  await test('command line options are validated before anything runs', () => {
    assert.deepStrictEqual(Cli.parseArgs(['--project', 'p', '--apply', '--operator', 'o']), { project: 'p', apply: true, operator: 'o' });
    assert.throws(() => Cli.parseArgs(['--project']), /needs a value/);
    assert.throws(() => Cli.parseArgs(['--project', '--apply']), /needs a value/);
    assert.throws(() => Cli.parseArgs(['--unknown']), /Unknown option/);
    assert.throws(() => Cli.parseArgs(['stray']), /Unexpected argument/);
    assert.throws(() => Cli.checkOptions({}), /--project is required/);
    assert.doesNotThrow(() => Cli.checkOptions({ project: 'p' }));
    assert.throws(() => Cli.checkOptions({ project: 'p', apply: true }), /--operator is required/);
    assert.throws(() => Cli.checkOptions({ project: 'p', apply: true, operator: 'o' }), /--confirm-project/);
    assert.throws(() => Cli.checkOptions({ project: 'p', apply: true, operator: 'o', 'confirm-project': 'q', 'backup-confirmed': true }), /--confirm-project/);
    assert.throws(() => Cli.checkOptions({ project: 'p', apply: true, operator: 'o', 'confirm-project': 'p' }), /--backup-confirmed/);
    assert.doesNotThrow(() => Cli.checkOptions({ project: 'p', apply: true, operator: 'o', 'confirm-project': 'p', 'backup-confirmed': true }));
    assert.doesNotThrow(() => Cli.checkOptions({ project: 'demo-x', emulator: '127.0.0.1:8080', apply: true, operator: 'o' }));
    assert.throws(() => Cli.checkOptions({ project: 'p', phases: 'catalog,bogus' }), /Unknown phase: bogus/);
  });

  await test('the command line dry run writes nothing and exits cleanly; apply converges', async () => {
    const db = legacyDb();
    const dry = await Cli.main(['--project', 'demo-p', '--emulator', '127.0.0.1:8080'], { adapter: db.adapter, noReport: true });
    assert.strictEqual(dry.exitCode, 0);
    assert.ok(/DRY RUN. Nothing was written./.test(dry.output));
    assert.deepStrictEqual(db.log, []);
    const applied = await Cli.main(['--project', 'demo-p', '--emulator', '127.0.0.1:8080', '--apply', '--operator', 'tester'], { adapter: db.adapter, noReport: true });
    assert.ok(/APPLIED\./.test(applied.output));
    assert.ok(db.docs.has('roleCatalog/app') && db.docs.get('roleCatalog/app').index);
    await assert.rejects(() => Cli.main(['--project', 'p', '--apply', '--operator', 'o'], { adapter: db.adapter, noReport: true }), /--confirm-project/);
  });

  await test('the report names paths and counts, never record values', async () => {
    const db = legacyDb();
    const outcome = await Cli.main(['--project', 'demo-p', '--emulator', '127.0.0.1:8080', '--apply', '--operator', 'tester'], { adapter: db.adapter, noReport: true });
    const report = JSON.stringify(Cli.reportFor(outcome.result));
    assert.ok(report.includes('memberVoting/a'));
    assert.strictEqual(report.includes('boardAdmitted'), false);
    assert.strictEqual(report.includes('"firstName"'), false);
    assert.strictEqual(/@example\.test/.test(report), false);
  });

  console.log('\nall security-migration tests passed (' + passed + ')');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
