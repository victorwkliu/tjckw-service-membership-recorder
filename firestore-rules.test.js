/**
 * Firestore security rules tests against the local emulator.
 * Run: npm run test:rules  (starts the emulator, then runs this file)
 * Uses the demo project id, synthetic users, and synthetic records only.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require('@firebase/rules-unit-testing');
const {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  collection,
  query,
  where,
  runTransaction,
  writeBatch,
  serverTimestamp
} = require('firebase/firestore');
const ChurchModel = require('./church-model.js');
const Migration = require('./security-migration.js');

const PROJECT_ID = 'demo-tjckw-recorder';
const NOW = '2026-12-04T18:00:00.000Z';

let env;
let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('ok - ' + name);
  } catch (err) {
    failed += 1;
    console.error('FAIL - ' + name);
    console.error(err && err.message ? err.message : err);
  }
}

function emulatorHost() {
  const raw = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const index = raw.lastIndexOf(':');
  return { host: raw.slice(0, index), port: Number(raw.slice(index + 1)) };
}

function stamped(data, uid, revision) {
  return Object.assign({}, data, {
    createdAt: NOW,
    createdBy: uid || 'seed',
    updatedAt: NOW,
    updatedBy: uid || 'seed',
    revision: revision || 1
  });
}

// The in-memory catalog that the app and the model work with.
function memoryCatalog() {
  let catalog = ChurchModel.defaultRoleCatalog();
  catalog = ChurchModel.createCustomRole(catalog, 'Youth Services', 'role_youth').catalog;
  catalog = ChurchModel.configureRole(catalog, 'role_youth', { services: 'edit' }, {}).catalog;
  catalog = ChurchModel.createCustomRole(catalog, 'Empty Role', 'role_empty').catalog;
  catalog = ChurchModel.createCustomRole(catalog, 'Board Minutes Only', 'role_minutes').catalog;
  catalog = ChurchModel.configureRole(catalog, 'role_minutes', { boardMinutes: 'edit' }, {}).catalog;
  catalog = ChurchModel.createCustomRole(catalog, 'Members Only', 'role_membersonly').catalog;
  catalog = ChurchModel.configureRole(catalog, 'role_membersonly', { members: 'edit' }, {}).catalog;
  catalog = ChurchModel.createCustomRole(catalog, 'Families Only', 'role_familiesonly').catalog;
  catalog = ChurchModel.configureRole(catalog, 'role_familiesonly', { families: 'edit' }, {}).catalog;
  return catalog;
}

// The stored form: the index is the only place permissions live.
function seedCatalog() {
  return Object.assign(ChurchModel.serializeRoleCatalog(memoryCatalog()), {
    revision: 1,
    updatedAt: NOW,
    updatedBy: 'admin'
  });
}

// What the model sees after reading the stored catalog.
function modelCatalog() {
  return ChurchModel.normalizeRoleCatalog(seedCatalog());
}

const PEOPLE = {
  admin: { status: 'approved', roles: ['administrator'] },
  admin2: { status: 'approved', roles: ['administrator'] },
  membership: { status: 'approved', roles: ['membershipRecorder'] },
  service: { status: 'approved', roles: ['serviceRecorder'] },
  attendance: { status: 'approved', roles: ['attendanceRecorder'] },
  serviceAttendance: { status: 'approved', roles: ['serviceAttendanceRecorder'] },
  board: { status: 'approved', roles: ['boardMember'] },
  viewer: { status: 'approved', roles: ['viewer'] },
  combo: { status: 'approved', roles: ['viewer', 'role_youth'] },
  empty: { status: 'approved', roles: ['role_empty'] },
  ghost: { status: 'approved', roles: ['role_ghost'] },
  eighth: { status: 'approved', roles: ['role_empty', 'role_ghost', 'role_empty', 'role_ghost', 'role_empty', 'role_ghost', 'role_empty', 'role_minutes'] },
  membersOnly: { status: 'approved', roles: ['role_membersonly'] },
  familiesOnly: { status: 'approved', roles: ['role_familiesonly'] },
  pending: { status: 'pending', roles: ['viewer'] },
  disabledAdmin: { status: 'disabled', roles: ['administrator'] },
  disabledViewer: { status: 'disabled', roles: ['viewer'] }
};

const RECORDS = {
  'members/m1': { id: 'm1', firstName: 'Test', lastName: 'Member', status: 'Active' },
  'members/legacy': { id: 'legacy', firstName: 'Old', lastName: 'Record', corporateVoting: { boardAdmitted: true } },
  'memberVoting/m1': { id: 'm1', memberId: 'm1', corporateVoting: { boardAdmitted: true, legalRegisterCurrent: true }, archived: false },
  'families/f1': { id: 'f1', name: 'Test Family' },
  'familyMembers/f1__m1': { id: 'f1__m1', familyId: 'f1', memberId: 'm1', active: true },
  'services/s1': { id: 's1', date: '2026-12-05', type: 'Sabbath Service' },
  'attendance/entry__s1__m1': { id: 'entry__s1__m1', kind: 'entry', serviceId: 's1', memberId: 'm1', present: true },
  'boardMinutes/b1': { id: 'b1', title: 'Board meeting' },
  'settings/app': { serviceTypes: ['Sabbath Service'] }
};

const COLLECTION_DOCS = {
  members: 'members/m1',
  memberVoting: 'memberVoting/m1',
  families: 'families/f1',
  familyMembers: 'familyMembers/f1__m1',
  services: 'services/s1',
  attendance: 'attendance/entry__s1__m1',
  boardMinutes: 'boardMinutes/b1',
  settings: 'settings/app'
};

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'roleCatalog/app'), seedCatalog());
    await setDoc(doc(db, 'adminRegistry/app'), {
      uids: Object.keys(PEOPLE).filter((uid) => PEOPLE[uid].status === 'approved' && PEOPLE[uid].roles.includes('administrator')),
      revision: 1,
      updatedAt: NOW,
      updatedBy: 'admin'
    });
    for (const [uid, person] of Object.entries(PEOPLE)) {
      await setDoc(doc(db, 'users/' + uid), stamped({ email: uid + '@example.test', displayName: uid, status: person.status, roles: person.roles }, uid));
    }
    for (const [docPath, data] of Object.entries(RECORDS)) {
      await setDoc(doc(db, docPath), stamped(data));
    }
    await setDoc(doc(db, 'auditLogs/seed'), { actorUid: 'admin', action: 'seed', at: NOW });
  });
}

function dbFor(uid) {
  if (!uid) return env.unauthenticatedContext().firestore();
  return env.authenticatedContext(uid, { email: uid + '@example.test' }).firestore();
}

async function serverDoc(docPath) {
  let data = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await getDoc(doc(ctx.firestore(), docPath));
    data = snap.exists() ? snap.data() : null;
  });
  return data;
}

async function adminWrite(docPath, data) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), docPath), data);
  });
}

// An audit document as the app writes it: the writer's clock for display and
// the server's clock for the record.
function auditDoc(entry) {
  return Object.assign({}, entry, { serverAt: serverTimestamp() });
}

function personOf(data) {
  return { status: data.status, roles: (data.roles || []).slice() };
}

/**
 * An administrator-area users change as the app commits it: the account
 * update, its audit entry, and (when administrator status changes) the
 * administrator list change with its own audit entry, in one batch.
 * options let a test leave out or damage one part.
 */
async function userChange(actorUid, targetUid, patch, options) {
  const opts = options || {};
  const db = opts.db || dbFor(actorUid);
  const current = await serverDoc('users/' + targetUid);
  const body = Object.assign({}, patch);
  const revision = body.revision != null ? body.revision : Number(current.revision || 0) + 1;
  delete body.revision;
  const next = Object.assign({}, current, body);
  const batch = writeBatch(db);
  batch.update(doc(db, 'users/' + targetUid), Object.assign({}, body, { revision, updatedAt: NOW, updatedBy: actorUid }));
  if (!opts.noAudit) {
    const entry = ChurchModel.userAuditEntry(actorUid, targetUid, personOf(current), personOf(next), revision, NOW);
    Object.assign(entry, opts.auditPatch || {});
    batch.set(doc(db, 'auditLogs/' + (opts.auditDocId || entry.id)), auditDoc(entry));
  }
  const registry = opts.registry || await serverDoc('adminRegistry/app');
  if (registry && !opts.noRegistry) {
    const plan = opts.forcePlan || ChurchModel.planAdminRegistryChange(registry.uids, targetUid, personOf(current), personOf(next));
    if (plan.ok && plan.change) {
      const registryRevision = Number(registry.revision) + 1 + (opts.registryRevisionSkew || 0);
      const nextRegistry = Object.assign({
        uids: plan.uids, change: plan.change, revision: registryRevision, updatedAt: NOW, updatedBy: actorUid
      }, opts.registryPatch || {});
      batch.set(doc(db, 'adminRegistry/app'), nextRegistry);
      if (!opts.noRegistryAudit) {
        batch.set(doc(db, 'auditLogs/adminRegistry_r' + nextRegistry.revision), auditDoc(ChurchModel.registryAuditEntry(actorUid, nextRegistry, nextRegistry.revision, NOW)));
      }
    }
  }
  return batch.commit();
}

async function bump(uid, docPath, extra) {
  if (/^users\//.test(docPath) && uid) return userChange(uid, docPath.slice('users/'.length), extra || {});
  const current = await serverDoc(docPath);
  const fixedShape = /^(users|memberVoting)\//.test(docPath);
  return updateDoc(doc(dbFor(uid), docPath), Object.assign(fixedShape ? {} : {
    note: 'changed by ' + uid
  }, {
    revision: Number(current.revision || 0) + 1,
    updatedAt: NOW,
    updatedBy: uid
  }, extra || {}));
}

function modelUser(uid) {
  const person = PEOPLE[uid];
  return person ? { uid, status: person.status, roles: person.roles.slice() } : null;
}

async function expectAccess(promise, allowed) {
  if (allowed) await assertSucceeds(promise);
  else await assertFails(promise);
}

async function readMatrix() {
  const catalog = modelCatalog();
  for (const uid of Object.keys(PEOPLE).concat([''])) {
    const who = uid || 'signed-out visitor';
    await check(who + ' reads exactly what the role catalog allows', async () => {
      const db = dbFor(uid);
      const user = uid ? modelUser(uid) : null;
      for (const [name, docPath] of Object.entries(COLLECTION_DOCS)) {
        const allowed = !!user && ChurchModel.canRead(user, name, catalog);
        try {
          await expectAccess(getDoc(doc(db, docPath)), allowed);
        } catch (err) {
          throw new Error(name + ' read should be ' + (allowed ? 'allowed' : 'denied') + ': ' + err.message);
        }
      }
      await expectAccess(getDoc(doc(db, 'roleCatalog/app')), !!user && user.status === 'approved');
      await expectAccess(getDoc(doc(db, 'auditLogs/seed')), !!user && ChurchModel.isAdmin(user));
      await expectAccess(getDoc(doc(db, 'users/viewer')), uid === 'viewer' || (!!user && ChurchModel.isAdmin(user)));
      if (uid) await assertSucceeds(getDoc(doc(db, 'users/' + uid)));
    });
  }
}

async function writeMatrix() {
  const catalog = modelCatalog();
  const writable = ['members', 'memberVoting', 'families', 'familyMembers', 'services', 'attendance', 'boardMinutes', 'settings'];
  for (const uid of Object.keys(PEOPLE).concat([''])) {
    const who = uid || 'signed-out visitor';
    await check(who + ' writes exactly what the role catalog allows', async () => {
      await seed();
      const user = uid ? modelUser(uid) : null;
      for (const name of writable) {
        const allowed = !!user && ChurchModel.canWrite(user, name, catalog);
        try {
          await expectAccess(bump(uid, COLLECTION_DOCS[name]), allowed);
        } catch (err) {
          throw new Error(name + ' write should be ' + (allowed ? 'allowed' : 'denied') + ': ' + err.message);
        }
      }
    });
  }
}

async function votingSeparation() {
  await seed();
  await check('member documents cannot carry corporate voting data', async () => {
    const viewerDb = dbFor('viewer');
    const snap = await assertSucceeds(getDoc(doc(viewerDb, 'members/m1')));
    assert.strictEqual(snap.data().corporateVoting, undefined);
    await assertFails(getDoc(doc(viewerDb, 'memberVoting/m1')));
    await assertFails(getDocs(collection(viewerDb, 'memberVoting')));
    await assertFails(setDoc(doc(dbFor('admin'), 'members/m2'), stamped({ id: 'm2', firstName: 'A', corporateVoting: { boardAdmitted: true } }, 'admin')));
    await assertFails(setDoc(doc(dbFor('membership'), 'members/m3'), stamped({ id: 'm3', firstName: 'B', corporateVoting: {} }, 'membership')));
    await assertSucceeds(setDoc(doc(dbFor('membership'), 'members/m4'), stamped({ id: 'm4', firstName: 'C' }, 'membership')));
    await assertFails(bump('admin', 'members/m1', { corporateVoting: { boardAdmitted: true } }));
    await assertFails(bump('admin', 'members/legacy', { 'corporateVoting.boardAdmitted': false }));
    await assertSucceeds(bump('membership', 'members/legacy', { corporateVoting: deleteField() }));
  });

  await seed();
  await check('only legal record editors write memberVoting, with a fixed shape', async () => {
    const board = dbFor('board');
    await assertSucceeds(setDoc(doc(board, 'memberVoting/m9'), stamped({ id: 'm9', memberId: 'm9', corporateVoting: { boardAdmitted: false }, archived: false }, 'board')));
    await assertSucceeds(bump('board', 'memberVoting/m1', { 'corporateVoting.boardAdmitted': false }));
    await assertFails(setDoc(doc(board, 'memberVoting/m10'), stamped({ id: 'm10', memberId: 'other', corporateVoting: {} }, 'board')));
    await assertFails(setDoc(doc(board, 'memberVoting/m11'), stamped({ id: 'm11', memberId: 'm11', corporateVoting: {}, phone: '555' }, 'board')));
    await assertFails(setDoc(doc(board, 'memberVoting/m12'), stamped({ id: 'm12', memberId: 'm12', corporateVoting: 'yes' }, 'board')));
    await assertFails(setDoc(doc(dbFor('membership'), 'memberVoting/m13'), stamped({ id: 'm13', memberId: 'm13', corporateVoting: {} }, 'membership')));
    await assertFails(bump('viewer', 'memberVoting/m1'));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'memberVoting/m1')));
    await assertSucceeds(getDocs(collection(board, 'memberVoting')));
  });
}

async function accountStates() {
  await seed();
  await check('pending, disabled, and signed-out accounts cannot read records directly', async () => {
    for (const uid of ['pending', 'disabledAdmin', 'disabledViewer', '']) {
      const db = dbFor(uid);
      await assertFails(getDocs(collection(db, 'members')));
      await assertFails(getDocs(collection(db, 'services')));
      await assertFails(getDocs(query(collection(db, 'attendance'), where('serviceId', '==', 's1'))));
      await assertFails(getDocs(collection(db, 'boardMinutes')));
      await assertFails(getDocs(collection(db, 'memberVoting')));
      await assertFails(getDoc(doc(db, 'settings/app')));
      await assertFails(getDocs(collection(db, 'users')));
    }
  });

  await check('a new Google account can only create its own pending profile', async () => {
    const fresh = env.authenticatedContext('fresh', { email: 'fresh@example.test' }).firestore();
    const profile = { email: 'fresh@example.test', displayName: 'Fresh', status: 'pending', roles: [], createdAt: NOW, createdBy: 'fresh', updatedAt: NOW, updatedBy: 'fresh', revision: 1 };
    await assertFails(setDoc(doc(fresh, 'users/fresh'), Object.assign({}, profile, { roles: ['viewer'] })));
    await assertFails(setDoc(doc(fresh, 'users/fresh'), Object.assign({}, profile, { roles: ['administrator'] })));
    await assertFails(setDoc(doc(fresh, 'users/fresh'), Object.assign({}, profile, { status: 'approved' })));
    await assertFails(setDoc(doc(fresh, 'users/fresh'), Object.assign({}, profile, { isAdmin: true })));
    await assertFails(setDoc(doc(fresh, 'users/fresh'), Object.assign({}, profile, { email: 'someone@example.test' })));
    await assertFails(setDoc(doc(fresh, 'users/other'), profile));
    await assertSucceeds(setDoc(doc(fresh, 'users/fresh'), profile));
    await assertFails(getDocs(collection(fresh, 'members')));
    await assertFails(updateDoc(doc(fresh, 'users/fresh'), { status: 'approved', revision: 2, updatedAt: NOW, updatedBy: 'fresh' }));
  });

  await seed();
  await check('disabling an account revokes access on the next request', async () => {
    const viewer = dbFor('viewer');
    await assertSucceeds(getDoc(doc(viewer, 'members/m1')));
    const before = await serverDoc('users/viewer');
    await adminWrite('users/viewer', Object.assign({}, before, { status: 'disabled', revision: before.revision + 1 }));
    await assertFails(getDoc(doc(viewer, 'members/m1')));
    await assertFails(getDoc(doc(viewer, 'roleCatalog/app')));
  });
}

async function adminProtection() {
  await seed();
  await check('administrators cannot demote or disable themselves', async () => {
    const admin = dbFor('admin');
    await assertFails(bump('admin', 'users/admin', { roles: ['viewer'] }));
    await assertFails(bump('admin', 'users/admin', { status: 'disabled' }));
    await assertFails(bump('admin', 'users/admin', { roles: [] }));
    await assertSucceeds(bump('admin', 'users/admin', { roles: ['administrator', 'viewer'] }));
    await assertFails(updateDoc(doc(admin, 'users/viewer'), { email: 'changed@example.test', revision: 2, updatedAt: NOW, updatedBy: 'admin' }));
  });

  await seed();
  await check('the last acting administrator always remains after demoting another', async () => {
    await assertSucceeds(bump('admin', 'users/admin2', { roles: ['viewer'] }));
    await assertFails(bump('admin2', 'users/admin', { roles: ['viewer'] }));
    await assertFails(bump('admin', 'users/admin', { status: 'disabled' }));
    const admin = await serverDoc('users/admin');
    assert.deepStrictEqual(admin.roles, ['administrator']);
    assert.strictEqual(admin.status, 'approved');
  });

  await seed();
  await check('role assignment only uses Administrator or roles in the catalog', async () => {
    await assertSucceeds(bump('admin', 'users/pending', { status: 'approved', roles: ['viewer'] }));
    await assertFails(bump('admin', 'users/viewer', { roles: ['role_ghost'] }));
    await assertFails(bump('admin', 'users/viewer', { roles: ['viewer', 'membershipRecorder', 'serviceRecorder', 'attendanceRecorder', 'boardMember', 'role_youth', 'role_empty', 'role_minutes', 'serviceAttendanceRecorder'] }));
    await assertFails(bump('admin', 'users/viewer', { status: 'owner' }));
    await assertFails(bump('admin', 'users/viewer', { roles: ['viewer'], revision: 9 }));
  });

  await seed();
  await check('non-administrators cannot grant themselves or others more access', async () => {
    for (const uid of ['membership', 'board', 'viewer', 'combo', 'pending', 'disabledAdmin']) {
      await assertFails(bump(uid, 'users/' + uid, { roles: ['administrator'] }));
      await assertFails(bump(uid, 'users/' + uid, { status: 'approved', roles: ['boardMember'] }));
      await assertFails(bump(uid, 'users/viewer', { roles: ['boardMember'] }));
      const current = await serverDoc('roleCatalog/app');
      const raised = ChurchModel.configureRole(ChurchModel.normalizeRoleCatalog(current), 'viewer', { members: 'edit', boardMinutes: 'edit', legalRecords: 'edit' }, { backupExport: true }).catalog;
      const revision = current.revision + 1;
      const attacker = dbFor(uid);
      const batch = writeBatch(attacker);
      batch.set(doc(attacker, 'roleCatalog/app'), Object.assign(ChurchModel.serializeRoleCatalog(raised), { revision, updatedAt: NOW, updatedBy: uid }));
      batch.set(doc(attacker, 'auditLogs/roles_r' + revision), auditDoc(ChurchModel.roleAuditEntry(uid, 'roles.update', {}, NOW, 'roles_r' + revision)));
      await assertFails(batch.commit());
      await assertFails(getDocs(collection(attacker, 'auditLogs')));
    }
  });
}

/**
 * Writes the role catalog the way the app does: the catalog and its audit
 * entry in one batch. By default the mutation works on the catalog the app
 * shows, and the stored index is derived from it. With rawIndex the mutation
 * edits the stored document itself, so a test can write an invalid index.
 */
function catalogWrite(uid, mutate, options) {
  return (async () => {
    const opts = options || {};
    const current = await serverDoc('roleCatalog/app');
    const revision = current.revision + 1;
    let body;
    if (opts.rawIndex) {
      body = mutate(ChurchModel.clone(current));
    } else {
      body = ChurchModel.serializeRoleCatalog(mutate(ChurchModel.normalizeRoleCatalog(ChurchModel.clone(current))));
    }
    const db = opts.db || dbFor(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, 'roleCatalog/app'), Object.assign({}, body, { revision, updatedAt: NOW, updatedBy: uid }));
    if (!opts.noAudit) {
      const id = opts.auditId || ('roles_r' + revision);
      const entry = ChurchModel.roleAuditEntry(uid, opts.auditAction || 'roles.update', {}, NOW, id);
      batch.set(doc(db, 'auditLogs/' + id), auditDoc(Object.assign(entry, opts.auditPatch || {})));
    }
    return batch.commit();
  })();
}

async function catalogValidation() {
  await seed();
  await check('the role catalog accepts only known permission keys and catalog role ids', async () => {
    await assertFails(catalogWrite('admin', (c) => { c.roles.administrator = Object.assign({}, c.roles.viewer, { id: 'administrator', name: 'Administrator' }); return c; }));
    await assertFails(catalogWrite('admin', (c) => { c.index.settingsEdit = ['viewer']; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.index.usersEdit = ['viewer']; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.index.rolesEdit = ['viewer']; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { delete c.index.reportsView; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.index.membersEdit = ['role_ghost']; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.index.membersEdit = 'viewer'; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.index = null; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.index = {}; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { delete c.roles.role_youth; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.roles = []; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.administratorUids = []; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.owner = 'admin'; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => {
      for (let i = 0; i < 2; i += 1) {
        c.roles['role_extra' + i] = Object.assign({}, c.roles.role_empty, { id: 'role_extra' + i, name: 'Extra ' + i });
      }
      assert.strictEqual(Object.keys(c.roles).length, 13);
      return c;
    }));
    const current = await serverDoc('roleCatalog/app');
    await assertFails(setDoc(doc(dbFor('admin'), 'roleCatalog/app'), Object.assign({}, current, { revision: current.revision + 5, updatedAt: NOW, updatedBy: 'admin' })));
    await assertFails(setDoc(doc(dbFor('admin'), 'roleCatalog/app'), Object.assign({}, current, { revision: current.revision + 1, updatedAt: NOW, updatedBy: 'someone-else' })));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'roleCatalog/app')));
    await assertFails(setDoc(doc(dbFor('admin'), 'roleCatalog/other'), seedCatalog()));
    await assertSucceeds(catalogWrite('admin', (c) => c));
  });
}

async function dynamicRoles() {
  await seed();
  await check('a new custom role starts with no access', async () => {
    await assertSucceeds(catalogWrite('admin', (c) => ChurchModel.createCustomRole(c, 'Greeters', 'role_greeter').catalog));
    await assertSucceeds(bump('admin', 'users/viewer', { roles: ['role_greeter'] }));
    const db = dbFor('viewer');
    await assertSucceeds(getDoc(doc(db, 'roleCatalog/app')));
    for (const docPath of Object.values(COLLECTION_DOCS)) await assertFails(getDoc(doc(db, docPath)));
  });

  await seed();
  await check('renaming keeps the permanent id and its grants', async () => {
    await assertSucceeds(catalogWrite('admin', (c) => ChurchModel.renameRole(c, 'role_youth', 'Young Adults Services').catalog));
    const catalog = await serverDoc('roleCatalog/app');
    assert.strictEqual(catalog.roles.role_youth.name, 'Young Adults Services');
    await assertSucceeds(bump('combo', 'services/s1'));
  });

  await seed();
  await check('a duplicated role gets a new id and the same grants', async () => {
    await assertSucceeds(catalogWrite('admin', (c) => ChurchModel.duplicateRole(c, 'role_youth', 'role_youth_copy').catalog));
    await assertSucceeds(bump('admin', 'users/empty', { roles: ['role_youth_copy'] }));
    await assertSucceeds(bump('empty', 'services/s1'));
    await assertFails(bump('empty', 'members/m1'));
  });

  await seed();
  await check('combined roles take the higher level from each role', async () => {
    const combo = dbFor('combo');
    await assertSucceeds(getDoc(doc(combo, 'members/m1')));
    await assertSucceeds(bump('combo', 'services/s1'));
    await assertFails(bump('combo', 'members/m1'));
    await assertFails(getDoc(doc(combo, 'boardMinutes/b1')));
    await assertFails(getDoc(doc(combo, 'memberVoting/m1')));
  });

  await seed();
  await check('removing a role from the catalog revokes its grants immediately', async () => {
    await assertSucceeds(bump('combo', 'services/s1'));
    await assertSucceeds(catalogWrite('admin', (c) => { delete c.roles.role_youth; return c; }));
    const user = await serverDoc('users/combo');
    assert.ok(user.roles.includes('role_youth'));
    await assertFails(bump('combo', 'services/s1'));
    await assertSucceeds(getDoc(doc(dbFor('combo'), 'services/s1')));
    await assertFails(bump('admin', 'users/empty', { roles: ['role_youth'] }));
  });

  await seed();
  await check('a live permission change applies on the next request', async () => {
    await assertFails(bump('viewer', 'members/m1'));
    await assertSucceeds(catalogWrite('admin', (c) => ChurchModel.configureRole(c, 'viewer', Object.assign({}, c.roles.viewer.permissions, { members: 'edit' }), c.roles.viewer.actions).catalog));
    await assertSucceeds(bump('viewer', 'members/m1'));
    await assertSucceeds(catalogWrite('admin', (c) => ChurchModel.resetPredefinedRole(c, 'viewer').catalog));
    await assertFails(bump('viewer', 'members/m1'));
  });

  await seed();
  await check('an unknown role id grants nothing', async () => {
    const ghost = dbFor('ghost');
    for (const docPath of Object.values(COLLECTION_DOCS)) await assertFails(getDoc(doc(ghost, docPath)));
  });
}

async function accessLimits() {
  await seed();
  await check('a grant in the eighth role slot is honoured within the access-call limit', async () => {
    const db = dbFor('eighth');
    await assertSucceeds(getDoc(doc(db, 'boardMinutes/b1')));
    await assertSucceeds(bump('eighth', 'boardMinutes/b1'));
    await assertFails(getDoc(doc(db, 'members/m1')));
  });

  await seed();
  await check('a ten-write batch by a non-administrator stays within limits', async () => {
    const db = dbFor('eighth');
    const batch = writeBatch(db);
    for (let i = 0; i < 10; i += 1) batch.set(doc(db, 'boardMinutes/batch' + i), stamped({ id: 'batch' + i, title: 'Minute ' + i }, 'eighth'));
    await assertSucceeds(batch.commit());
  });

  await seed();
  await check('a recorder save transaction with its audit entry succeeds', async () => {
    const db = dbFor('membership');
    await assertSucceeds(runTransaction(db, async (tx) => {
      const ref = doc(db, 'members/m1');
      const snap = await tx.get(ref);
      tx.update(ref, { phone: '555-0101', revision: snap.data().revision + 1, updatedAt: NOW, updatedBy: 'membership' });
      tx.set(doc(db, 'auditLogs/a_member_m1_membership'), auditDoc({ id: 'a_member_m1_membership', actorUid: 'membership', action: 'patch:members/m1', at: NOW, collections: ['members'], docIds: ['m1'] }));
    }));
    await assertFails(getDoc(doc(db, 'auditLogs/a_member_m1_membership')));
  });

  await seed();
  await check('a board member saves several voting records and an audit entry together', async () => {
    const db = dbFor('board');
    await assertSucceeds(runTransaction(db, async (tx) => {
      const ref = doc(db, 'memberVoting/m1');
      const snap = await tx.get(ref);
      tx.update(ref, { 'corporateVoting.legalRegisterCurrent': false, revision: snap.data().revision + 1, updatedAt: NOW, updatedBy: 'board' });
      for (const id of ['v1', 'v2', 'v3']) tx.set(doc(db, 'memberVoting/' + id), stamped({ id, memberId: id, corporateVoting: {}, archived: false }, 'board'));
      tx.set(doc(db, 'auditLogs/a_voting_board'), auditDoc({ id: 'a_voting_board', actorUid: 'board', action: 'patch:memberVoting/m1', at: NOW, collections: ['memberVoting'], docIds: ['m1', 'v1', 'v2', 'v3'] }));
    }));
  });
}

async function auditRules() {
  await seed();
  await check('audit entries are append-only and attributed to the writer', async () => {
    const viewer = dbFor('viewer');
    const note = (id, extra) => auditDoc(Object.assign({ id, actorUid: 'viewer', action: 'note', at: NOW }, extra || {}));
    await assertSucceeds(setDoc(doc(viewer, 'auditLogs/a_v1'), note('a_v1')));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_v2'), note('a_v2', { actorUid: 'admin' })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_v3'), note('a_v3', { action: 'roles.remove', area: 'roles', details: {} })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_v4'), note('a_v4', { roles: ['administrator'] })));
    await assertFails(setDoc(doc(dbFor('pending'), 'auditLogs/a_p1'), Object.assign(note('a_p1'), { actorUid: 'pending' })));
    await assertSucceeds(setDoc(doc(dbFor('admin'), 'auditLogs/r1'), auditDoc(ChurchModel.roleAuditEntry('admin', 'roles.remove', { roleId: 'role_youth' }, NOW, 'r1'))));
    await assertFails(updateDoc(doc(dbFor('admin'), 'auditLogs/seed'), { action: 'edited' }));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'auditLogs/seed')));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_v1'), note('a_v1', { action: 'overwrite' })));
  });

  await check('audit entries carry their own id, the server time, and bounded content', async () => {
    await seed();
    const viewer = dbFor('viewer');
    const entry = (id, extra) => Object.assign({ id, actorUid: 'viewer', action: 'patch:members/m1', at: NOW, serverAt: serverTimestamp() }, extra || {});
    await assertSucceeds(setDoc(doc(viewer, 'auditLogs/a_ok'), entry('a_ok', { collections: ['members'], docIds: ['m1'], details: { note: 'x' } })));
    // The stored time is the server's, not anything the browser supplies.
    const stored = await serverDoc('auditLogs/a_ok');
    assert.ok(stored.serverAt && typeof stored.serverAt.toDate === 'function');
    assert.ok(Math.abs(stored.serverAt.toDate().getTime() - Date.now()) < 5 * 60 * 1000);
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_noid'), { actorUid: 'viewer', action: 'x', at: NOW, serverAt: serverTimestamp() }));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_wrongid'), entry('a_other')));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_noserver'), { id: 'a_noserver', actorUid: 'viewer', action: 'x', at: NOW }));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_clientclock'), entry('a_clientclock', { serverAt: NOW })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_pastclock'), entry('a_pastclock', { serverAt: new Date('2020-01-01T00:00:00Z') })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_longaction'), entry('a_longaction', { action: 'x'.repeat(4001) })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_emptyaction'), entry('a_emptyaction', { action: '' })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_longat'), entry('a_longat', { at: 'y'.repeat(41) })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_manycoll'), entry('a_manycoll', { collections: new Array(21).fill('members') })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_manydocs'), entry('a_manydocs', { docIds: new Array(501).fill('m1') })));
    await assertSucceeds(setDoc(doc(viewer, 'auditLogs/a_maxdocs'), entry('a_maxdocs', { docIds: new Array(500).fill('m1') })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_baddetails'), entry('a_baddetails', { details: 'text' })));
    await assertFails(setDoc(doc(viewer, 'auditLogs/a_area'), entry('a_area', { area: 'users' })));
    await assertSucceeds(setDoc(doc(dbFor('admin'), 'auditLogs/note_by_admin'), Object.assign(entry('note_by_admin', { actorUid: 'admin', area: 'settings' }))));
  });

  await check('audit ids and administrator actions cannot be squatted by non-administrators', async () => {
    await seed();
    const viewer = dbFor('viewer');
    const entry = (id, action, extra) => Object.assign({ id, actorUid: 'viewer', action, at: NOW, serverAt: serverTimestamp() }, extra || {});
    // A non-administrator cannot reserve the id a later administrator change needs.
    await assertFails(setDoc(doc(viewer, 'auditLogs/user_pending_r2'), entry('user_pending_r2', 'note')));
    await assertFails(setDoc(doc(viewer, 'auditLogs/roles_r2'), entry('roles_r2', 'note')));
    await assertFails(setDoc(doc(viewer, 'auditLogs/adminRegistry_r2'), entry('adminRegistry_r2', 'note')));
    for (const action of ['users.update', 'roles.update', 'adminRegistry.add', 'migration.catalog']) {
      await assertFails(setDoc(doc(viewer, 'auditLogs/a_' + action), entry('a_' + action, action)));
    }
    await assertSucceeds(bump('admin', 'users/pending', { status: 'approved', roles: ['viewer'] }));
    await assertSucceeds(catalogWrite('admin', (c) => c));
  });

  await check('administrator-area writes are refused without their own audit entry', async () => {
    await seed();
    const approve = { status: 'approved', roles: ['viewer'] };
    await assertFails(userChange('admin', 'pending', approve, { noAudit: true }));
    await assertFails(userChange('admin', 'pending', approve, { auditDocId: 'user_pending_r9' }));
    await assertFails(userChange('admin', 'pending', approve, { auditPatch: { action: 'note' } }));
    await assertFails(userChange('admin', 'pending', approve, { auditPatch: { details: { targetUid: 'someone-else', before: {}, after: {} } } }));
    await assertFails(userChange('admin', 'pending', approve, { auditPatch: { actorUid: 'admin2' } }));
    // The audit entry must come from the same commit, not from an earlier one.
    await assertFails(updateDoc(doc(dbFor('admin'), 'users/pending'), { status: 'approved', roles: ['viewer'], revision: 2, updatedAt: NOW, updatedBy: 'admin' }));
    await assertFails(catalogWrite('admin', (c) => c, { noAudit: true }));
    await assertFails(catalogWrite('admin', (c) => c, { auditId: 'roles_r9' }));
    await assertFails(catalogWrite('admin', (c) => c, { auditAction: 'note' }));
    await assertFails(catalogWrite('admin', (c) => c, { auditAction: 'users.update' }));
    await assertSucceeds(userChange('admin', 'pending', approve));
    await assertSucceeds(catalogWrite('admin', (c) => c));
    // Entries are immutable, so the audited id cannot be reused or rewritten.
    await assertFails(updateDoc(doc(dbFor('admin'), 'auditLogs/user_pending_r2'), { action: 'users.edited' }));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'auditLogs/roles_r2')));
    const logged = await serverDoc('auditLogs/user_pending_r2');
    assert.strictEqual(logged.details.targetUid, 'pending');
    assert.strictEqual(logged.actorUid, 'admin');
    assert.deepStrictEqual(logged.details.after.roles, ['viewer']);
  });

  await check('records cannot be deleted outside attendance and family links', async () => {
    await seed();
    await assertFails(deleteDoc(doc(dbFor('admin'), 'members/m1')));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'services/s1')));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'boardMinutes/b1')));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'users/viewer')));
    await assertFails(deleteDoc(doc(dbFor('viewer'), 'attendance/entry__s1__m1')));
    await assertSucceeds(deleteDoc(doc(dbFor('attendance'), 'attendance/entry__s1__m1')));
    await assertFails(deleteDoc(doc(dbFor('membership'), 'familyMembers/f1__m1')));
    await assertSucceeds(deleteDoc(doc(dbFor('admin'), 'familyMembers/f1__m1')));
  });

  await check('writes must stamp the writer and advance the revision', async () => {
    await seed();
    await assertFails(updateDoc(doc(dbFor('service'), 'services/s1'), { title: 'x', revision: 2, updatedAt: NOW, updatedBy: 'someone-else' }));
    await assertFails(updateDoc(doc(dbFor('service'), 'services/s1'), { title: 'x', revision: 1, updatedAt: NOW, updatedBy: 'service' }));
    await assertFails(updateDoc(doc(dbFor('service'), 'services/s1'), { title: 'x', revision: 3, updatedAt: NOW, updatedBy: 'service' }));
    await assertSucceeds(updateDoc(doc(dbFor('service'), 'services/s1'), { title: 'x', revision: 2, updatedAt: NOW, updatedBy: 'service' }));
  });
}

// ---- Administrator safety ---------------------------------------------

async function registryWrite(actorUid, patch, options) {
  const opts = options || {};
  const db = dbFor(actorUid);
  const current = await serverDoc('adminRegistry/app');
  const revision = current ? current.revision + 1 : 1;
  const body = Object.assign({ uids: current ? current.uids.slice() : [], revision, updatedAt: NOW, updatedBy: actorUid }, patch || {});
  for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
  const batch = writeBatch(db);
  batch.set(doc(db, 'adminRegistry/app'), body);
  if (!opts.noAudit) {
    const id = opts.auditId || ('adminRegistry_r' + body.revision);
    const entry = ChurchModel.registryAuditEntry(actorUid, { uids: body.uids || [], change: body.change || null }, body.revision, NOW);
    entry.id = id;
    batch.set(doc(db, 'auditLogs/' + id), auditDoc(entry));
  }
  return batch.commit();
}

// An administrator demotion the way a browser runs it: read, decide, write.
function demoteInTransaction(actorUid, targetUid, barrier) {
  const db = dbFor(actorUid);
  return runTransaction(db, async (tx) => {
    const userRef = doc(db, 'users/' + targetUid);
    const registryRef = doc(db, 'adminRegistry/app');
    const userSnap = await tx.get(userRef);
    const registrySnap = await tx.get(registryRef);
    if (barrier) await barrier();
    const before = personOf(userSnap.data());
    const after = Object.assign({}, before, { roles: ['viewer'] });
    const plan = ChurchModel.planAdminRegistryChange(registrySnap.data().uids, targetUid, before, after);
    if (!plan.ok) throw new Error('refused by the app: ' + plan.error);
    const revision = userSnap.data().revision + 1;
    const registryRevision = registrySnap.data().revision + 1;
    tx.update(userRef, { roles: ['viewer'], revision, updatedAt: NOW, updatedBy: actorUid });
    tx.set(doc(db, 'auditLogs/user_' + targetUid + '_r' + revision), auditDoc(ChurchModel.userAuditEntry(actorUid, targetUid, before, after, revision, NOW)));
    const next = { uids: plan.uids, change: plan.change, revision: registryRevision, updatedAt: NOW, updatedBy: actorUid };
    tx.set(registryRef, next);
    tx.set(doc(db, 'auditLogs/adminRegistry_r' + registryRevision), auditDoc(ChurchModel.registryAuditEntry(actorUid, next, registryRevision, NOW)));
  });
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(label + ' timed out')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function adminSafety() {
  await check('removing an administrator needs the matching administrator list change and audit entry', async () => {
    await seed();
    const demote = { roles: ['viewer'] };
    await assertFails(userChange('admin', 'admin2', demote, { noRegistry: true }));
    await assertFails(userChange('admin', 'admin2', { status: 'disabled' }, { noRegistry: true }));
    await assertFails(userChange('admin', 'admin2', demote, { noRegistryAudit: true }));
    await assertFails(userChange('admin', 'admin2', demote, { registryPatch: { uids: ['admin2'], change: { uid: 'admin', op: 'remove' } } }));
    await assertFails(userChange('admin', 'admin2', demote, { registryPatch: { uids: ['admin', 'admin2'] } }));
    await assertFails(userChange('admin', 'admin2', demote, { registryPatch: { change: { uid: 'admin2', op: 'add' } } }));
    await assertFails(userChange('admin', 'admin2', demote, { registryPatch: { uids: [] } }));
    await assertFails(userChange('admin', 'admin2', demote, { registryPatch: { updatedBy: 'admin2' } }));
    await assertFails(userChange('admin', 'admin2', demote, { registryPatch: { owner: 'admin' } }));
    await assertFails(userChange('admin', 'admin2', demote, { registryRevisionSkew: 1 }));
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, ['admin', 'admin2']);
    assert.deepStrictEqual((await serverDoc('users/admin2')).roles, ['administrator']);
    await assertSucceeds(userChange('admin', 'admin2', demote));
    const registry = await serverDoc('adminRegistry/app');
    assert.deepStrictEqual(registry.uids, ['admin']);
    assert.deepStrictEqual(registry.change, { uid: 'admin2', op: 'remove' });
    assert.strictEqual(registry.revision, 2);
    const log = await serverDoc('auditLogs/adminRegistry_r2');
    assert.strictEqual(log.action, 'adminRegistry.remove');
    assert.strictEqual(log.actorUid, 'admin');
  });

  await check('adding or re-enabling an administrator needs the matching administrator list change', async () => {
    await seed();
    await assertFails(userChange('admin', 'viewer', { roles: ['administrator'] }, { noRegistry: true }));
    await assertFails(userChange('admin', 'viewer', { roles: ['administrator'] }, { registryPatch: { uids: ['admin', 'admin2'] } }));
    await assertFails(userChange('admin', 'viewer', { roles: ['administrator'] }, { registryPatch: { uids: ['admin', 'admin2', 'board'], change: { uid: 'board', op: 'add' } } }));
    await assertSucceeds(userChange('admin', 'viewer', { roles: ['administrator'] }));
    await assertSucceeds(userChange('admin', 'pending', { status: 'approved', roles: ['administrator'] }));
    await assertSucceeds(userChange('admin', 'disabledAdmin', { status: 'approved' }));
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids.slice().sort(), ['admin', 'admin2', 'disabledAdmin', 'pending', 'viewer']);
    await assertSucceeds(userChange('admin', 'disabledAdmin', { status: 'disabled' }));
    assert.ok(!(await serverDoc('adminRegistry/app')).uids.includes('disabledAdmin'));
  });

  await check('changes that do not affect administrators never touch the administrator list', async () => {
    await seed();
    await assertSucceeds(userChange('admin', 'viewer', { roles: ['boardMember'] }));
    await assertSucceeds(userChange('admin', 'pending', { status: 'approved', roles: ['viewer'] }));
    await assertSucceeds(userChange('admin', 'admin2', { roles: ['administrator', 'viewer'] }));
    assert.strictEqual((await serverDoc('adminRegistry/app')).revision, 1);
    // A change that names an unaffected account is refused.
    await assertFails(userChange('admin', 'viewer', { roles: ['boardMember', 'viewer'] }, {
      forcePlan: { ok: true, change: { uid: 'viewer', op: 'add' }, uids: ['admin', 'admin2', 'viewer'] }
    }));
  });

  await check('the administrator list cannot be edited on its own', async () => {
    await seed();
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2', 'viewer'], change: { uid: 'viewer', op: 'add' } }));
    await assertFails(registryWrite('admin', { uids: ['admin'], change: { uid: 'admin2', op: 'remove' } }));
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2', 'viewer'] }));
    await assertFails(registryWrite('admin', { uids: ['admin2'], change: { uid: 'admin', op: 'remove' } }));
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2', 'ghost'], change: { uid: 'ghost', op: 'add' } }));
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2', 'admin2'] }));
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2'], change: { uid: 'admin2', op: 'remove', extra: 1 } }));
    await assertFails(registryWrite('board', { uids: ['admin', 'admin2', 'board'], change: { uid: 'board', op: 'add' } }));
    await assertFails(registryWrite('admin', { revision: 5 }));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'adminRegistry/app')));
    await assertFails(setDoc(doc(dbFor('admin'), 'adminRegistry/other'), { uids: ['admin'], revision: 1, updatedAt: NOW, updatedBy: 'admin' }));
    assert.strictEqual((await serverDoc('adminRegistry/app')).revision, 1);
    for (const uid of ['board', 'viewer', 'pending', 'disabledAdmin', '']) await assertFails(getDoc(doc(dbFor(uid), 'adminRegistry/app')));
    await assertSucceeds(getDoc(doc(dbFor('admin'), 'adminRegistry/app')));
  });

  await check('a drifted administrator list is repaired one account at a time', async () => {
    await seed();
    await adminWrite('adminRegistry/app', { uids: ['admin'], revision: 1, updatedAt: NOW, updatedBy: 'admin' });
    // admin2 is an approved administrator that the list does not name.
    await assertFails(userChange('admin', 'admin2', { roles: ['viewer'] }));
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2', 'viewer'], change: { uid: 'viewer', op: 'add' } }));
    await assertSucceeds(registryWrite('admin', { uids: ['admin', 'admin2'], change: { uid: 'admin2', op: 'add' } }));
    // The list names an account that is no longer an administrator.
    await adminWrite('adminRegistry/app', { uids: ['admin', 'admin2', 'viewer'], revision: 5, updatedAt: NOW, updatedBy: 'admin' });
    await assertFails(registryWrite('admin', { uids: ['admin', 'admin2'], change: { uid: 'admin2', op: 'remove' } }));
    await assertSucceeds(registryWrite('admin', { uids: ['admin', 'admin2'], change: { uid: 'viewer', op: 'remove' } }));
    const registry = await serverDoc('adminRegistry/app');
    assert.deepStrictEqual(registry.uids, ['admin', 'admin2']);
    assert.strictEqual(registry.revision, 6);
  });

  await check('the administrator list is created only by an administrator, naming only that administrator', async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), 'adminRegistry/app')); });
    const first = { uids: ['admin'], revision: 1, updatedAt: NOW, updatedBy: 'admin' };
    const create = (uid, data, options) => (async () => {
      const db = dbFor(uid);
      const batch = writeBatch(db);
      batch.set(doc(db, 'adminRegistry/app'), data);
      if (!(options && options.noAudit)) {
        batch.set(doc(db, 'auditLogs/adminRegistry_r1'), auditDoc(ChurchModel.registryAuditEntry(uid, { uids: data.uids, change: null }, 1, NOW)));
      }
      return batch.commit();
    })();
    await assertFails(create('board', first));
    await assertFails(create('admin', Object.assign({}, first, { uids: ['admin', 'admin2'] })));
    await assertFails(create('admin', Object.assign({}, first, { uids: ['admin2'] })));
    await assertFails(create('admin', Object.assign({}, first, { uids: [] })));
    await assertFails(create('admin', Object.assign({}, first, { revision: 2 })));
    await assertFails(create('admin', Object.assign({}, first, { change: { uid: 'admin', op: 'add' } })));
    await assertFails(create('admin', first, { noAudit: true }));
    await assertSucceeds(create('admin', first));
    await assertSucceeds(registryWrite('admin', { uids: ['admin', 'admin2'], change: { uid: 'admin2', op: 'add' } }));
  });

  await check('without an administrator list, administrator changes are refused and others continue', async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), 'adminRegistry/app')); });
    await assertFails(userChange('admin', 'admin2', { roles: ['viewer'] }));
    await assertFails(userChange('admin', 'viewer', { roles: ['administrator'] }));
    await assertSucceeds(userChange('admin', 'pending', { status: 'approved', roles: ['viewer'] }));
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'members/m1')));
    await assertSucceeds(bump('membership', 'members/m1'));
  });

  await check('the last listed administrator cannot be removed', async () => {
    await seed();
    await adminWrite('adminRegistry/app', { uids: ['admin2'], revision: 1, updatedAt: NOW, updatedBy: 'admin' });
    const refused = ChurchModel.planAdminRegistryChange(['admin2'], 'admin2', { status: 'approved', roles: ['administrator'] }, { status: 'approved', roles: ['viewer'] });
    assert.strictEqual(refused.ok, false);
    await assertFails(userChange('admin', 'admin2', { roles: ['viewer'] }, { forcePlan: { ok: true, change: { uid: 'admin2', op: 'remove' }, uids: [] } }));
    await assertFails(userChange('admin', 'admin2', { roles: ['viewer'] }, { noRegistry: true }));
    // admin is a real administrator the list does not name, so the list must be repaired first.
    await assertFails(userChange('admin2', 'admin', { roles: ['viewer'] }));
    assert.deepStrictEqual((await serverDoc('users/admin2')).roles, ['administrator']);
    assert.deepStrictEqual((await serverDoc('users/admin')).roles, ['administrator']);
  });

  await check('two administrators cannot remove each other: the second commit fails', async () => {
    for (const order of [['admin', 'admin2'], ['admin2', 'admin']]) {
      await seed();
      // Both read the same list before either writes.
      const stale = await serverDoc('adminRegistry/app');
      await assertSucceeds(userChange(order[0], order[1], { roles: ['viewer'] }, { registry: stale }));
      await assertFails(userChange(order[1], order[0], { roles: ['viewer'] }, { registry: stale }));
      const remaining = await serverDoc('users/' + order[0]);
      assert.deepStrictEqual(remaining.roles, ['administrator']);
      assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, [order[0]]);
    }
  });

  await check('a still-valid administrator with a stale list is refused until the list is read again', async () => {
    await seed();
    await adminWrite('users/viewer', stamped({ email: 'viewer@example.test', displayName: 'viewer', status: 'approved', roles: ['administrator'] }, 'viewer'));
    await adminWrite('adminRegistry/app', { uids: ['admin', 'admin2', 'viewer'], revision: 1, updatedAt: NOW, updatedBy: 'admin' });
    const stale = await serverDoc('adminRegistry/app');
    await assertSucceeds(userChange('admin', 'admin2', { roles: ['membershipRecorder'] }, { registry: stale }));
    // viewer is still an administrator, but the list moved on after its read.
    await assertFails(userChange('viewer', 'admin', { roles: ['membershipRecorder'] }, { registry: stale }));
    await assertSucceeds(userChange('viewer', 'admin', { roles: ['membershipRecorder'] }));
    const registry = await serverDoc('adminRegistry/app');
    assert.deepStrictEqual(registry.uids, ['viewer']);
  });

  await check('concurrent transactions cannot leave the application without an administrator', async () => {
    await seed();
    let arrived = 0;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let first = true;
    const barrier = async () => {
      if (!first) return;
      arrived += 1;
      if (arrived >= 2) { first = false; release(); }
      await withTimeout(gate, 10000, 'barrier');
    };
    const results = await withTimeout(Promise.allSettled([
      demoteInTransaction('admin', 'admin2', barrier),
      demoteInTransaction('admin2', 'admin', barrier)
    ]), 60000, 'concurrent transactions');
    const won = results.filter((item) => item.status === 'fulfilled').length;
    assert.strictEqual(won, 1, 'exactly one demotion may succeed: ' + JSON.stringify(results.map((item) => item.status)));
    const users = { admin: await serverDoc('users/admin'), admin2: await serverDoc('users/admin2') };
    const stillAdmin = Object.keys(users).filter((uid) => users[uid].roles.includes('administrator'));
    assert.strictEqual(stillAdmin.length, 1);
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, stillAdmin);
  });
}

// ---- One permission configuration -------------------------------------

async function permissionSource() {
  await check('the stored index, not a role-level permissions field, decides access', async () => {
    await seed();
    // A hand-written role record claiming edit access changes nothing.
    await assertSucceeds(catalogWrite('admin', (c) => {
      c.roles.viewer = Object.assign({}, c.roles.viewer, { permissions: { members: 'edit', boardMinutes: 'edit', legalRecords: 'edit' } });
      return c;
    }, { rawIndex: true }));
    await assertFails(bump('viewer', 'members/m1'));
    await assertFails(getDoc(doc(dbFor('viewer'), 'boardMinutes/b1')));
    const shown = ChurchModel.normalizeRoleCatalog(await serverDoc('roleCatalog/app'));
    assert.strictEqual(shown.roles.viewer.permissions.members, 'view');
    assert.strictEqual(shown.roles.viewer.permissions.boardMinutes, 'none');
    // The index is what grants, and the display follows it.
    await assertSucceeds(catalogWrite('admin', (c) => { c.index.membersEdit = c.index.membersEdit.concat(['viewer']); return c; }, { rawIndex: true }));
    await assertSucceeds(bump('viewer', 'members/m1'));
    const after = ChurchModel.normalizeRoleCatalog(await serverDoc('roleCatalog/app'));
    assert.strictEqual(after.roles.viewer.permissions.members, 'edit');
  });

  await check('a catalog without an index grants nothing to non-administrators until it is initialized', async () => {
    await seed();
    const legacy = ChurchModel.clone(memoryCatalog());
    const withPermissions = { roles: legacy.roles, administratorUids: ['admin', 'admin2'], revision: 3, updatedAt: NOW, updatedBy: 'admin' };
    await adminWrite('roleCatalog/app', withPermissions);
    for (const uid of ['viewer', 'membership', 'board']) {
      await assertFails(getDoc(doc(dbFor(uid), 'members/m1')));
      await assertFails(bump(uid, 'services/s1'));
    }
    await assertSucceeds(getDoc(doc(dbFor('admin'), 'members/m1')));
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'roleCatalog/app')));
    // The catalog the app derives has no index, so it initializes from the role permissions.
    const shown = ChurchModel.normalizeRoleCatalog(withPermissions);
    assert.ok(shown && shown.indexInitialized === false);
    await assertSucceeds(catalogWrite('admin', () => ChurchModel.clone(shown), { rawIndex: false }));
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'members/m1')));
    await assertSucceeds(bump('membership', 'members/m1'));
    await assertFails(bump('viewer', 'members/m1'));
    const stored = await serverDoc('roleCatalog/app');
    assert.strictEqual(stored.administratorUids, undefined);
    assert.ok(Object.values(stored.roles).every((role) => role.permissions === undefined));
  });

  await check('the role catalog is refused without its audit entry and in the legacy shape', async () => {
    await seed();
    await assertFails(catalogWrite('admin', (c) => { delete c.index; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.administratorUids = ['admin']; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => { c.roles.viewer.permissions = { members: 'edit' }; c.extra = 1; return c; }, { rawIndex: true }));
    await assertFails(catalogWrite('admin', (c) => c, { noAudit: true }));
    await assertFails(catalogWrite('admin', (c) => c, { auditPatch: { actorUid: 'admin2' } }));
    await assertSucceeds(catalogWrite('admin', (c) => c));
    assert.strictEqual((await serverDoc('roleCatalog/app')).revision, 2);
  });
}

// ---- Members and Families independence --------------------------------

async function membersFamilies() {
  const memberPatch = async (uid, fields) => {
    const current = await serverDoc('members/m1');
    return updateDoc(doc(dbFor(uid), 'members/m1'), Object.assign({}, fields, { revision: current.revision + 1, updatedAt: NOW, updatedBy: uid }));
  };
  const newMember = (uid, id, fields) => setDoc(doc(dbFor(uid), 'members/' + id), stamped(Object.assign({ id, firstName: 'New' }, fields || {}), uid));

  await check('Members view alone does not open families, and Families view alone does not open members', async () => {
    await seed();
    const membersOnly = dbFor('membersOnly');
    await assertSucceeds(getDoc(doc(membersOnly, 'members/m1')));
    await assertSucceeds(getDocs(collection(membersOnly, 'members')));
    await assertFails(getDoc(doc(membersOnly, 'families/f1')));
    await assertFails(getDocs(collection(membersOnly, 'families')));
    await assertFails(getDoc(doc(membersOnly, 'familyMembers/f1__m1')));
    const familiesOnly = dbFor('familiesOnly');
    await assertSucceeds(getDoc(doc(familiesOnly, 'families/f1')));
    await assertSucceeds(getDoc(doc(familiesOnly, 'familyMembers/f1__m1')));
    await assertFails(getDoc(doc(familiesOnly, 'members/m1')));
    await assertFails(getDocs(collection(familiesOnly, 'members')));
    // The read-only preset still sees both, because it is granted both.
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'families/f1')));
  });

  await check('a Members editor cannot change a family relationship', async () => {
    await seed();
    await assertSucceeds(memberPatch('membersOnly', { phone: '555-0101', note: 'updated' }));
    await assertFails(memberPatch('membersOnly', { familyId: 'f9' }));
    await assertFails(memberPatch('membersOnly', { family: 'Other Family' }));
    await assertFails(memberPatch('membersOnly', { familyId: '', family: '' }));
    await assertFails(memberPatch('membersOnly', { phone: '555-0102', familyId: 'f1', family: 'Test Family' }));
    await assertSucceeds(newMember('membersOnly', 'n1'));
    await assertSucceeds(newMember('membersOnly', 'n2', { familyId: '', family: '' }));
    await assertFails(newMember('membersOnly', 'n3', { familyId: 'f1' }));
    await assertFails(newMember('membersOnly', 'n4', { family: 'Test Family' }));
    await assertFails(setDoc(doc(dbFor('membersOnly'), 'families/f2'), stamped({ id: 'f2', name: 'X' }, 'membersOnly')));
    await assertFails(setDoc(doc(dbFor('membersOnly'), 'familyMembers/f2__m1'), stamped({ id: 'f2__m1', familyId: 'f2', memberId: 'm1' }, 'membersOnly')));
  });

  await check('a Families editor changes only the family fields of a member', async () => {
    await seed();
    await assertSucceeds(memberPatch('familiesOnly', { familyId: 'f1', family: 'Test Family' }));
    await assertSucceeds(memberPatch('familiesOnly', { familyId: '', family: '' }));
    await assertFails(memberPatch('familiesOnly', { phone: '555-0103' }));
    await assertFails(memberPatch('familiesOnly', { familyId: 'f1', phone: '555-0103' }));
    await assertFails(memberPatch('familiesOnly', { familyId: 'f1', corporateVoting: { boardAdmitted: true } }));
    await assertFails(newMember('familiesOnly', 'n5'));
    await assertSucceeds(setDoc(doc(dbFor('familiesOnly'), 'families/f2'), stamped({ id: 'f2', name: 'Second' }, 'familiesOnly')));
    await assertSucceeds(setDoc(doc(dbFor('familiesOnly'), 'familyMembers/f2__m1'), stamped({ id: 'f2__m1', familyId: 'f2', memberId: 'm1' }, 'familiesOnly')));
    await assertSucceeds(bump('familiesOnly', 'families/f1'));
    await assertFails(memberPatch('viewer', { familyId: 'f1' }));
  });

  await check('a role with both Members and Families edit can link a member to a family in one save', async () => {
    await seed();
    const db = dbFor('membership');
    const batch = writeBatch(db);
    batch.set(doc(db, 'families/f3'), stamped({ id: 'f3', name: 'Third' }, 'membership'));
    batch.set(doc(db, 'familyMembers/f3__m1'), stamped({ id: 'f3__m1', familyId: 'f3', memberId: 'm1' }, 'membership'));
    batch.update(doc(db, 'members/m1'), { familyId: 'f3', family: 'Third', phone: '555-0104', revision: 2, updatedAt: NOW, updatedBy: 'membership' });
    await assertSucceeds(batch.commit());
    await assertSucceeds(newMember('membership', 'n6', { familyId: 'f3', family: 'Third' }));
    await assertSucceeds(newMember('admin', 'n7', { familyId: 'f3', family: 'Third' }));
  });
}

// ---- Migration against the emulator -----------------------------------

function webAdapter(db) {
  return {
    async readCollection(name) {
      const snap = await getDocs(collection(db, name));
      const out = {};
      snap.forEach((item) => { out[item.id] = item.data(); });
      return out;
    },
    async readDoc(docPath) {
      const snap = await getDoc(doc(db, docPath));
      return snap.exists() ? snap.data() : null;
    },
    serverTimestamp() { return serverTimestamp(); },
    async commit(writes) {
      const batch = writeBatch(db);
      for (const write of writes) {
        const ref = doc(db, write.path);
        if (write.kind === 'update') {
          const data = Object.assign({}, write.data);
          for (const field of write.deleteFields || []) data[field] = deleteField();
          batch.update(ref, data);
        } else {
          batch.set(ref, write.data);
        }
      }
      await batch.commit();
    }
  };
}

async function migrationRun(options) {
  let result;
  await env.withSecurityRulesDisabled(async (ctx) => {
    result = await Migration.runMigration(webAdapter(ctx.firestore()), Object.assign({ operator: 'test', now: '2026-12-04T19:00:00.000Z' }, options));
  });
  return result;
}

async function migration() {
  const legacySeed = async () => {
    await seed();
    const roles = ChurchModel.clone(memoryCatalog().roles);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'roleCatalog/app'), { roles, administratorUids: ['admin', 'admin2'], revision: 3, updatedAt: NOW, updatedBy: 'admin' });
      await deleteDoc(doc(db, 'adminRegistry/app'));
      await setDoc(doc(db, 'members/lv1'), stamped({ id: 'lv1', firstName: 'Legacy', corporateVoting: { boardAdmitted: true, legalRegisterCurrent: false } }));
      await setDoc(doc(db, 'members/lv2'), stamped({ id: 'lv2', firstName: 'Conflict', corporateVoting: { boardAdmitted: true } }));
      await setDoc(doc(db, 'memberVoting/lv2'), stamped({ id: 'lv2', memberId: 'lv2', corporateVoting: { boardAdmitted: false }, archived: false }));
      await setDoc(doc(db, 'members/lv3'), stamped({ id: 'lv3', firstName: 'Blank', corporateVoting: { boardAdmitted: '' } }));
    });
  };

  await check('a migration dry run reports the plan and changes nothing', async () => {
    await legacySeed();
    const result = await migrationRun({});
    assert.strictEqual(result.dryRun, true);
    assert.strictEqual(result.applied, null);
    assert.ok(result.plan.writes.some((write) => write.phase === 'catalog'));
    assert.ok(result.plan.writes.some((write) => write.phase === 'adminRegistry'));
    assert.ok(result.plan.writes.some((write) => write.path === 'memberVoting/legacy'));
    assert.ok(!result.plan.writes.some((write) => write.phase === 'votingClear'));
    const stored = await serverDoc('roleCatalog/app');
    assert.strictEqual(stored.index, undefined);
    assert.strictEqual(await serverDoc('adminRegistry/app'), null);
    assert.strictEqual(await serverDoc('memberVoting/legacy'), null);
    assert.ok((await serverDoc('members/legacy')).corporateVoting);
  });

  await check('applying the migration initializes the index and registry, copies voting, and converges', async () => {
    await legacySeed();
    // Before: the unmigrated catalog grants non-administrators nothing.
    await assertFails(getDoc(doc(dbFor('viewer'), 'members/m1')));
    const result = await migrationRun({ apply: true });
    assert.strictEqual(result.plan.blocked, false);
    assert.strictEqual(result.remaining.writes.length, 0, 'a second plan is empty: ' + JSON.stringify(result.remaining.writes.map((w) => w.path)));
    const catalog = await serverDoc('roleCatalog/app');
    assert.deepStrictEqual(catalog.index, ChurchModel.permissionIndex(memoryCatalog()));
    assert.strictEqual(catalog.administratorUids, undefined);
    assert.ok(Object.values(catalog.roles).every((role) => role.permissions === undefined));
    assert.strictEqual(catalog.revision, 4);
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, ['admin', 'admin2']);
    assert.deepStrictEqual((await serverDoc('memberVoting/legacy')).corporateVoting, { boardAdmitted: true });
    assert.deepStrictEqual((await serverDoc('memberVoting/lv1')).corporateVoting, { boardAdmitted: true, legalRegisterCurrent: false });
    assert.deepStrictEqual((await serverDoc('memberVoting/lv2')).corporateVoting, { boardAdmitted: false }, 'a conflicting copy is never overwritten');
    assert.strictEqual(await serverDoc('memberVoting/lv3'), null, 'a blank legacy value is not copied');
    assert.ok((await serverDoc('members/legacy')).corporateVoting, 'legacy fields stay until --clear-legacy');
    assert.strictEqual((await serverDoc('auditLogs/migration_catalog_20261204T190000000Z')).action, 'migration.catalog');

    // After: the migrated data works under the rules.
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'members/m1')));
    await assertSucceeds(getDoc(doc(dbFor('board'), 'memberVoting/legacy')));
    await assertFails(getDoc(doc(dbFor('viewer'), 'memberVoting/legacy')));
    await assertSucceeds(bump('membership', 'members/m1'));
    await assertFails(bump('viewer', 'members/m1'));
    await assertSucceeds(catalogWrite('admin', (c) => ChurchModel.createCustomRole(c, 'After Migration', 'role_after').catalog));
    await assertSucceeds(userChange('admin', 'admin2', { roles: ['viewer'] }));
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, ['admin']);
  });

  await check('running the migration again plans nothing', async () => {
    await legacySeed();
    await migrationRun({ apply: true });
    const again = await migrationRun({ apply: true });
    assert.strictEqual(again.plan.writes.length, 0);
    assert.deepStrictEqual(again.applied, {});
  });

  await check('--clear-legacy removes only fields that memberVoting already holds, and is a separate run', async () => {
    await legacySeed();
    await migrationRun({ apply: true });
    const cleared = await migrationRun({ apply: true, clearLegacy: true });
    assert.strictEqual(cleared.plan.writes.every((write) => write.phase === 'votingClear'), true);
    assert.strictEqual((await serverDoc('members/legacy')).corporateVoting, undefined);
    assert.strictEqual((await serverDoc('members/lv1')).corporateVoting, undefined);
    assert.strictEqual((await serverDoc('members/lv3')).corporateVoting, undefined);
    assert.deepStrictEqual((await serverDoc('members/lv2')).corporateVoting, { boardAdmitted: true }, 'the conflicting member keeps its legacy value for a person to resolve');
    assert.deepStrictEqual((await serverDoc('memberVoting/lv2')).corporateVoting, { boardAdmitted: false });
    assert.deepStrictEqual((await serverDoc('memberVoting/legacy')).corporateVoting, { boardAdmitted: true });
    assert.ok(cleared.remaining.findings.some((finding) => finding.code === 'voting-conflict' && finding.memberId === 'lv2'));
    assert.strictEqual(cleared.remaining.writes.length, 0);
    // Cleared member documents are ordinary members again.
    await assertSucceeds(bump('membership', 'members/legacy'));
    await assertFails(bump('admin', 'members/legacy', { corporateVoting: { boardAdmitted: true } }));
  });

  await check('the migration refuses to run without an approved administrator', async () => {
    await legacySeed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const uid of ['admin', 'admin2']) await setDoc(doc(ctx.firestore(), 'users/' + uid), stamped({ email: uid + '@example.test', displayName: uid, status: 'approved', roles: ['viewer'] }, uid));
    });
    const result = await migrationRun({ apply: true });
    assert.strictEqual(result.plan.blocked, true);
    assert.strictEqual(result.applied, null);
    assert.strictEqual((await serverDoc('roleCatalog/app')).index, undefined);
  });
}

/**
 * Profile removal as the app commits it: users.remove audit, optional
 * adminRegistry remove, then delete users/{uid}. Never touches Auth.
 * options let a test omit or damage one part of the commit.
 */
async function userRemoval(actorUid, targetUid, options) {
  const opts = options || {};
  const db = opts.db || dbFor(actorUid);
  const current = await serverDoc('users/' + targetUid);
  if (!current && !opts.allowMissing) throw new Error('missing users/' + targetUid);
  const before = personOf(current || {});
  const revision = Number((current && current.revision) || 0) + 1 + (opts.revisionSkew || 0);
  const entry = Object.assign(
    ChurchModel.userRemovalAuditEntry(actorUid, Object.assign({ uid: targetUid }, before), revision, NOW),
    opts.auditPatch || {}
  );
  if (opts.auditDocId) entry.id = opts.auditDocId;

  const batch = writeBatch(db);
  if (!opts.noAudit) {
    batch.set(doc(db, 'auditLogs/' + entry.id), auditDoc(entry));
  }
  const registry = opts.registry || await serverDoc('adminRegistry/app');
  const wasAdmin = ChurchModel.isApprovedAdminPerson(Object.assign({ uid: targetUid }, before));
  if (wasAdmin && registry && !opts.noRegistry) {
    const demoted = { status: 'pending', roles: [] };
    const plan = opts.forcePlan || ChurchModel.planAdminRegistryChange(registry.uids, targetUid, before, demoted);
    if (plan.ok && plan.change) {
      const registryRevision = Number(registry.revision) + 1 + (opts.registryRevisionSkew || 0);
      const nextRegistry = Object.assign({
        uids: plan.uids,
        change: plan.change,
        revision: registryRevision,
        updatedAt: NOW,
        updatedBy: actorUid
      }, opts.registryPatch || {});
      batch.set(doc(db, 'adminRegistry/app'), nextRegistry);
      if (!opts.noRegistryAudit) {
        batch.set(
          doc(db, 'auditLogs/adminRegistry_r' + nextRegistry.revision),
          auditDoc(ChurchModel.registryAuditEntry(actorUid, nextRegistry, nextRegistry.revision, NOW))
        );
      }
    }
  }
  if (!opts.noDelete) {
    batch.delete(doc(db, 'users/' + targetUid));
  }
  return batch.commit();
}

async function userRemovalSuite() {
  await check('admin can remove another non-admin with paired users.remove audit', async () => {
    await seed();
    const beforeMembers = await serverDoc('members/m1');
    const beforeServices = await serverDoc('services/s1');
    const beforeAttendance = await serverDoc('attendance/entry__s1__m1');
    const beforeSeedAudit = await serverDoc('auditLogs/seed');
    await assertSucceeds(userRemoval('admin', 'viewer'));
    assert.strictEqual(await serverDoc('users/viewer'), null);
    const log = await serverDoc('auditLogs/user_viewer_r2');
    assert.strictEqual(log.action, 'users.remove');
    assert.strictEqual(log.actorUid, 'admin');
    assert.strictEqual(log.details.targetUid, 'viewer');
    assert.strictEqual(log.details.authAccountDeleted, false);
    assert.strictEqual(log.details.createsPendingOnReturn, true);
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids.slice().sort(), ['admin', 'admin2']);
    assert.deepStrictEqual(await serverDoc('members/m1'), beforeMembers);
    assert.deepStrictEqual(await serverDoc('services/s1'), beforeServices);
    assert.deepStrictEqual(await serverDoc('attendance/entry__s1__m1'), beforeAttendance);
    assert.deepStrictEqual(await serverDoc('auditLogs/seed'), beforeSeedAudit);
  });

  await check('missing or invalid removal audit is denied', async () => {
    await seed();
    await assertFails(userRemoval('admin', 'viewer', { noAudit: true }));
    await assertFails(userRemoval('admin', 'viewer', { auditPatch: { action: 'users.update' } }));
    await assertFails(userRemoval('admin', 'viewer', { auditPatch: { details: { targetUid: 'viewer', authAccountDeleted: true, createsPendingOnReturn: true } } }));
    await assertFails(userRemoval('admin', 'viewer', { auditPatch: { details: { targetUid: 'viewer', authAccountDeleted: false, createsPendingOnReturn: false } } }));
    await assertFails(userRemoval('admin', 'viewer', { auditDocId: 'user_viewer_r9' }));
    assert.ok(await serverDoc('users/viewer'));
  });

  await check('non-admin cannot remove another user', async () => {
    await seed();
    await assertFails(userRemoval('viewer', 'membership'));
    await assertFails(userRemoval('board', 'viewer'));
    await assertFails(userRemoval('membership', 'viewer'));
    assert.ok(await serverDoc('users/viewer'));
    assert.ok(await serverDoc('users/membership'));
  });

  await check('self-removal is denied', async () => {
    await seed();
    await assertFails(userRemoval('admin', 'admin'));
    assert.ok(await serverDoc('users/admin'));
    assert.deepStrictEqual((await serverDoc('users/admin')).roles, ['administrator']);
  });

  await check('last-admin removal is denied', async () => {
    await seed();
    await assertSucceeds(userChange('admin', 'admin2', { roles: ['viewer'] }));
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, ['admin']);
    // The remaining administrator cannot remove themselves.
    await assertFails(userRemoval('admin', 'admin'));
    assert.ok(await serverDoc('users/admin'));
    // An empty administrator list cannot be written as part of a profile delete.
    await assertFails(userRemoval('admin', 'admin', {
      forcePlan: { ok: true, change: { uid: 'admin', op: 'remove' }, uids: [] },
      registryPatch: { uids: [], change: { uid: 'admin', op: 'remove' } }
    }));
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids, ['admin']);
    assert.deepStrictEqual((await serverDoc('users/admin')).roles, ['administrator']);
  });

  await check('removing another administrator requires matching registry update atomically', async () => {
    await seed();
    await assertFails(userRemoval('admin', 'admin2', { noRegistry: true }));
    await assertFails(userRemoval('admin', 'admin2', { noRegistryAudit: true }));
    await assertFails(userRemoval('admin', 'admin2', {
      registryPatch: { uids: ['admin2'], change: { uid: 'admin', op: 'remove' } }
    }));
    await assertFails(userRemoval('admin', 'admin2', {
      registryPatch: { uids: ['admin', 'admin2'], change: { uid: 'admin2', op: 'remove' } }
    }));
    assert.ok(await serverDoc('users/admin2'));
    assert.deepStrictEqual((await serverDoc('adminRegistry/app')).uids.slice().sort(), ['admin', 'admin2']);

    await assertSucceeds(userRemoval('admin', 'admin2'));
    assert.strictEqual(await serverDoc('users/admin2'), null);
    const registry = await serverDoc('adminRegistry/app');
    assert.deepStrictEqual(registry.uids, ['admin']);
    assert.deepStrictEqual(registry.change, { uid: 'admin2', op: 'remove' });
    assert.strictEqual((await serverDoc('auditLogs/user_admin2_r2')).action, 'users.remove');
    assert.strictEqual((await serverDoc('auditLogs/adminRegistry_r2')).action, 'adminRegistry.remove');
  });

  await check('a removed user signed-in session loses church-data access', async () => {
    await seed();
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'members/m1')));
    await assertSucceeds(getDoc(doc(dbFor('viewer'), 'services/s1')));
    await assertSucceeds(userRemoval('admin', 'viewer'));
    // Auth token may still exist; without users/{uid} the rules deny church data.
    await assertFails(getDoc(doc(dbFor('viewer'), 'members/m1')));
    await assertFails(getDoc(doc(dbFor('viewer'), 'services/s1')));
    await assertFails(getDoc(doc(dbFor('viewer'), 'attendance/entry__s1__m1')));
    await assertFails(getDoc(doc(dbFor('viewer'), 'roleCatalog/app')));
  });

  await check('signing in again creates a pending profile with no church-data access', async () => {
    await seed();
    await assertSucceeds(userRemoval('admin', 'viewer'));
    assert.strictEqual(await serverDoc('users/viewer'), null);
    const pending = ChurchModel.pendingProfile({
      uid: 'viewer',
      email: 'viewer@example.test',
      displayName: 'viewer'
    }, NOW);
    await assertSucceeds(setDoc(doc(dbFor('viewer'), 'users/viewer'), pending));
    const stored = await serverDoc('users/viewer');
    assert.strictEqual(stored.status, 'pending');
    assert.deepStrictEqual(stored.roles, []);
    await assertFails(getDoc(doc(dbFor('viewer'), 'members/m1')));
    await assertFails(getDoc(doc(dbFor('viewer'), 'services/s1')));
    await assertFails(getDoc(doc(dbFor('viewer'), 'attendance/entry__s1__m1')));
    await assertFails(bump('viewer', 'members/m1'));
    // Historical audits and church records remain for administrators.
    assert.ok(await serverDoc('auditLogs/user_viewer_r2'));
    assert.ok(await serverDoc('auditLogs/seed'));
    assert.ok(await serverDoc('members/m1'));
    assert.ok(await serverDoc('services/s1'));
    assert.ok(await serverDoc('attendance/entry__s1__m1'));
    await assertSucceeds(getDoc(doc(dbFor('admin'), 'members/m1')));
  });
}

async function main() {
  const host = emulatorHost();
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      // RULES_FILE lets a reviewer point the suite at a modified copy of the
      // rules to confirm that the tests fail when a protection is removed.
      rules: fs.readFileSync(process.env.RULES_FILE || path.join(__dirname, 'firestore.rules'), 'utf8'),
      host: host.host,
      port: host.port
    }
  });
  await seed();
  await readMatrix();
  await writeMatrix();
  await votingSeparation();
  await accountStates();
  await adminProtection();
  await catalogValidation();
  await dynamicRoles();
  await accessLimits();
  await auditRules();
  await adminSafety();
  await userRemovalSuite();
  await permissionSource();
  await membersFamilies();
  await migration();
  await env.cleanup();
  console.log('\n' + passed + ' rules checks passed, ' + failed + ' failed');
  if (failed) process.exit(1);
}

main().catch(async (err) => {
  console.error(err);
  if (env) await env.cleanup().catch(() => {});
  process.exit(1);
});
