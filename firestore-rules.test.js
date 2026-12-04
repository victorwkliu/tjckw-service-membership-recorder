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
  writeBatch
} = require('firebase/firestore');
const ChurchModel = require('./church-model.js');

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

function seedCatalog() {
  let catalog = ChurchModel.defaultRoleCatalog();
  catalog = ChurchModel.createCustomRole(catalog, 'Youth Services', 'role_youth').catalog;
  catalog = ChurchModel.configureRole(catalog, 'role_youth', { services: 'edit' }, {}).catalog;
  catalog = ChurchModel.createCustomRole(catalog, 'Empty Role', 'role_empty').catalog;
  catalog = ChurchModel.createCustomRole(catalog, 'Board Minutes Only', 'role_minutes').catalog;
  catalog = ChurchModel.configureRole(catalog, 'role_minutes', { boardMinutes: 'edit' }, {}).catalog;
  return {
    roles: catalog.roles,
    index: ChurchModel.permissionIndex(catalog),
    administratorUids: ['admin', 'admin2'],
    revision: 1,
    updatedAt: NOW,
    updatedBy: 'admin'
  };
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

async function bump(uid, docPath, extra) {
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
  const catalog = seedCatalog();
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
  const catalog = seedCatalog();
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
      const raised = ChurchModel.configureRole(current, 'viewer', { members: 'edit', boardMinutes: 'edit', legalRecords: 'edit' }, { backupExport: true }).catalog;
      await assertFails(setDoc(doc(dbFor(uid), 'roleCatalog/app'), Object.assign({}, raised, { administratorUids: current.administratorUids, revision: current.revision + 1, updatedAt: NOW, updatedBy: uid })));
      await assertFails(getDocs(collection(dbFor(uid), 'auditLogs')));
    }
  });
}

function catalogWrite(uid, mutate, options) {
  return (async () => {
    const current = await serverDoc('roleCatalog/app');
    const next = mutate(ChurchModel.clone(current));
    const raw = options && options.rawIndex;
    return setDoc(doc(dbFor(uid), 'roleCatalog/app'), Object.assign({}, next, {
      index: raw ? next.index : ChurchModel.permissionIndex(next),
      revision: current.revision + 1,
      updatedAt: NOW,
      updatedBy: uid
    }));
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
    await assertFails(catalogWrite('admin', (c) => { c.administratorUids = []; return c; }));
    await assertFails(catalogWrite('admin', (c) => { c.owner = 'admin'; return c; }));
    await assertFails(catalogWrite('admin', (c) => {
      for (let i = 0; i < 4; i += 1) {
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
      tx.set(doc(db, 'auditLogs/a_member_m1_membership'), { id: 'a_member_m1_membership', actorUid: 'membership', action: 'patch:members/m1', at: NOW, collections: ['members'], docIds: ['m1'] });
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
      tx.set(doc(db, 'auditLogs/a_voting_board'), { id: 'a_voting_board', actorUid: 'board', action: 'patch:memberVoting/m1', at: NOW, collections: ['memberVoting'], docIds: ['m1', 'v1', 'v2', 'v3'] });
    }));
  });
}

async function auditRules() {
  await seed();
  await check('audit entries are append-only and attributed to the writer', async () => {
    const viewer = dbFor('viewer');
    await assertSucceeds(setDoc(doc(viewer, 'auditLogs/v1'), { actorUid: 'viewer', action: 'note', at: NOW }));
    await assertFails(setDoc(doc(viewer, 'auditLogs/v2'), { actorUid: 'admin', action: 'note', at: NOW }));
    await assertFails(setDoc(doc(viewer, 'auditLogs/v3'), { actorUid: 'viewer', action: 'roles.remove', at: NOW, area: 'roles', details: {} }));
    await assertFails(setDoc(doc(viewer, 'auditLogs/v4'), { actorUid: 'viewer', action: 'note', at: NOW, roles: ['administrator'] }));
    await assertFails(setDoc(doc(dbFor('pending'), 'auditLogs/p1'), { actorUid: 'pending', action: 'note', at: NOW }));
    await assertSucceeds(setDoc(doc(dbFor('admin'), 'auditLogs/r1'), ChurchModel.roleAuditEntry('admin', 'roles.remove', { roleId: 'role_youth' }, NOW)));
    await assertFails(updateDoc(doc(dbFor('admin'), 'auditLogs/seed'), { action: 'edited' }));
    await assertFails(deleteDoc(doc(dbFor('admin'), 'auditLogs/seed')));
    await assertFails(setDoc(doc(viewer, 'auditLogs/v1'), { actorUid: 'viewer', action: 'overwrite', at: NOW }));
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

async function main() {
  const host = emulatorHost();
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, 'firestore.rules'), 'utf8'),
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
  await env.cleanup();
  console.log('\n' + passed + ' rules checks passed, ' + failed + ' failed');
  if (failed) process.exit(1);
}

main().catch(async (err) => {
  console.error(err);
  if (env) await env.cleanup().catch(() => {});
  process.exit(1);
});
