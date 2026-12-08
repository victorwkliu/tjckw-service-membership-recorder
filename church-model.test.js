/**
 * Acceptance tests for the Version 2 record model.
 * Run: node church-model.test.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Model = require('./church-model.js');
const Voters = require('./voter-eligibility.js');

let failed = 0;

function run(name, fn) {
  try {
    fn();
    console.log('ok -', name);
  } catch (err) {
    failed += 1;
    console.error('FAIL -', name);
    console.error(err);
  }
}

function ctx(uid, now) {
  return { actorUid: uid, now: now || '2026-12-03T15:00:00.000Z' };
}

function commit(server, ops, who) {
  const groups = Model.partitionOps(ops);
  const applied = [];
  for (const group of groups) {
    const result = Model.evaluateGroup(server, group, who);
    if (!result.ok) return { ok: false, conflicts: result.conflicts, server };
    Model.applyResult(server, result);
    applied.push(result);
  }
  return { ok: true, server, applied };
}

function sample() {
  return {
    version: 1,
    serviceTypes: ['Sabbath Morning', 'Sabbath Afternoon'],
    memberStatuses: ['Active', 'Inactive', 'Lost'],
    membershipCategories: ['Member', 'True Seeker', 'Visiting Member'],
    categories: [],
    groups: ['Choir'],
    families: [{
      id: 'fam1',
      displayName: 'Morgan Household',
      primaryContactMemberId: 'm1',
      notes: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }],
    familyMembers: [
      { familyId: 'fam1', memberId: 'm1', relationshipRole: 'Primary contact', isPrimaryContact: true, joinedFamilyAt: '2026-01-01' },
      { familyId: 'fam1', memberId: 'm2', relationshipRole: 'Spouse', isPrimaryContact: false, joinedFamilyAt: '2026-01-01' }
    ],
    meta: { driveFolderLabel: 'Google Drive → Synthetic', liveAppUrl: 'https://example.test/app' },
    memberColumns: { name: true, phone: true },
    voterReportColumns: { eligibility: true },
    boardMinutes: [{
      id: 'bm1',
      date: '2026-03-01',
      resolutionRef: 'BR-SYN-1',
      title: 'Synthetic admission',
      notes: '',
      admittedMemberIds: ['m1']
    }],
    services: [
      {
        id: 's1',
        date: '2026-10-31',
        startTime: '10:00',
        type: 'Sabbath Morning',
        title: 'Hope',
        minister: 'Speaker A',
        notes: '',
        esscReportEntry: false,
        esscBaptized: '',
        esscHolySpirit: '',
        esscCommunion: '',
        attendedBy: ['m1'],
        attendance: 1,
        attendanceRecordedAt: '2026-10-31T15:00:00.000Z'
      },
      {
        id: 's2',
        date: '2026-10-31',
        startTime: '14:00',
        type: 'Sabbath Afternoon',
        title: 'Faith',
        minister: 'Speaker B',
        notes: '',
        attendedBy: [],
        attendance: 0
      }
    ],
    members: [
      {
        id: 'm1',
        firstName: 'Alex',
        lastName: 'Morgan',
        name: 'Alex Morgan',
        chineseName: '',
        phone: '+1 (555) 010-1001',
        email: 'alex@example.test',
        status: 'Active',
        membershipCategory: 'Member',
        group: 'Choir',
        familyId: 'fam1',
        family: 'Morgan Household',
        baptismDate: '2010-05-01',
        holySpiritDate: '',
        joined: '2010-05',
        street: '1 Synthetic Ave',
        city: 'Kitchener',
        province: 'ON',
        postcode: 'N2A 1A1',
        country: 'CA',
        corporateVoting: {
          goodStandingCertified: true,
          boardAdmitted: null,
          legalRegisterCurrent: null,
          legalRegisterEnteredAt: ''
        }
      },
      {
        id: 'm2',
        firstName: 'Blair',
        lastName: 'Morgan',
        name: 'Blair Morgan',
        phone: '+1 (555) 010-1002',
        email: 'blair@example.test',
        status: 'Active',
        membershipCategory: 'Member',
        group: '',
        familyId: 'fam1',
        family: 'Morgan Household',
        corporateVoting: { boardAdmitted: null, legalRegisterCurrent: null }
      }
    ]
  };
}

function seedServer(state) {
  const server = {};
  const planned = Model.planWrites(Model.emptyShell(), state, {});
  const result = commit(server, planned.ops, ctx('admin'));
  assert.strictEqual(result.ok, true, JSON.stringify(result.conflicts));
  return server;
}

run('backup filename uses America/Toronto', () => {
  const name = Model.backupFilename(new Date('2026-12-03T15:04:05.000Z'));
  assert.strictEqual(name, 'church-recorder-backup-2026-12-03_100405.json');
});

run('round-trip preserves ids, attendance, families, ESSC, and voting fields', () => {
  const state = sample();
  state.services.push({
    id: 's3',
    date: '2026-10-04',
    startTime: '09:30',
    type: 'ESSC',
    title: 'Synthetic ESSC',
    minister: '',
    notes: 'counts',
    esscReportEntry: true,
    esscDateFrom: '2026-10-01',
    esscDateTo: '2026-10-04',
    esscBaptized: 2,
    esscHolySpirit: 1,
    esscCommunion: 40,
    attendedBy: ['m2'],
    attendance: 1,
    attendanceRecordedAt: '2026-10-04T14:00:00.000Z'
  });
  const official = Model.toOfficialJson(state);
  const again = Model.toOfficialJson(official);
  assert.deepStrictEqual(again.members.map((m) => m.id), ['m1', 'm2']);
  const s3 = again.services.find((s) => s.id === 's3');
  assert.strictEqual(s3.esscBaptized, 2);
  assert.strictEqual(s3.esscDateFrom, '2026-10-01');
  assert.deepStrictEqual(s3.attendedBy, ['m2']);
  assert.strictEqual(again.members[0].corporateVoting.goodStandingCertified, true);
  assert.strictEqual(again.familyMembers.length, 2);
  assert.strictEqual(again.boardMinutes[0].resolutionRef, 'BR-SYN-1');
  assert.strictEqual(again.meta.dirty, undefined);
});

run('corporate voting is stored apart from member documents and reassembled for JSON', () => {
  const state = sample();
  const projected = Model.projectState(state);
  assert.strictEqual(projected.members.m1.corporateVoting, undefined);
  assert.strictEqual(projected.memberVoting.m1.memberId, 'm1');
  assert.strictEqual(projected.memberVoting.m1.corporateVoting.goodStandingCertified, true);
  const assembled = Model.assembleState(projected);
  assert.deepStrictEqual(assembled.members[0].corporateVoting, state.members[0].corporateVoting);
  assert.deepStrictEqual(
    Model.toOfficialJson(assembled).members.map((m) => m.corporateVoting),
    Model.toOfficialJson(state).members.map((m) => m.corporateVoting)
  );

  const after = Model.clone(state);
  after.members[0].corporateVoting.boardAdmitted = true;
  const ops = Model.planWrites(state, after, {}).ops;
  assert.deepStrictEqual(ops.map((op) => op.collection + '/' + op.id), ['memberVoting/m1']);
  assert.ok(Object.keys(ops[0].fields).every((field) => field.startsWith('corporateVoting.')));

  const legacy = Model.projectionFromServerDocs({ 'members/x': { id: 'x', firstName: 'X', corporateVoting: { boardAdmitted: true } } });
  assert.strictEqual(legacy.members.x.corporateVoting, undefined);
});

run('member and voting writes for the same person share one save group', () => {
  const ops = [
    { collection: 'members', id: 'm1', fields: { phone: '1' } },
    { collection: 'services', id: 's1', fields: { title: 'T' } },
    { collection: 'memberVoting', id: 'm1', fields: { 'corporateVoting.boardAdmitted': true } },
    { collection: 'members', id: 'm2', fields: { phone: '2' } }
  ];
  const groups = Model.partitionOps(ops).map((group) => group.map((op) => op.collection + '/' + op.id));
  assert.deepStrictEqual(groups, [['members/m1', 'memberVoting/m1'], ['services/s1'], ['members/m2']]);
});

run('roles without legal record edit drop blank voting placeholders only', () => {
  const person = (roles) => Model.normalizeUser({ status: 'approved', roles }, { uid: 'u', email: 'u@example.test' });
  const ops = [
    { type: 'create', collection: 'memberVoting', id: 'm5', fields: { id: 'm5', memberId: 'm5', 'corporateVoting.boardAdmitted': null, 'corporateVoting.legalRegisterEnteredAt': '' } },
    { type: 'patch', collection: 'memberVoting', id: 'm6', fields: { 'corporateVoting.boardAdmitted': true } },
    { type: 'create', collection: 'members', id: 'm5', fields: { firstName: 'New' } }
  ];
  const recorder = person(['membershipRecorder']);
  const kept = Model.dropBlankVotingOps(recorder, ops);
  assert.deepStrictEqual(kept.map((op) => op.collection + '/' + op.id), ['memberVoting/m6', 'members/m5']);
  assert.deepStrictEqual(Model.deniedOps(recorder, kept).map((op) => op.collection + '/' + op.id), ['memberVoting/m6']);
  assert.strictEqual(Model.dropBlankVotingOps(person(['boardMember']), ops).length, 3);
});

run('the permission index lists the roles granting each area', () => {
  const catalog = Model.defaultRoleCatalog({ administratorUids: ['admin'] });
  const index = Model.permissionIndex(catalog);
  assert.strictEqual(Object.keys(index).length, 14);
  assert.ok(index.membersView.includes('viewer'));
  assert.ok(!index.membersEdit.includes('viewer'));
  assert.ok(index.legalRecordsEdit.includes('boardMember'));
  assert.ok(!index.legalRecordsView.includes('membershipRecorder'));
  assert.ok(Object.values(index).every((ids) => !ids.includes('administrator')));
  assert.strictEqual(Model.permissionIndexMatches(catalog, index), true);
  const changed = Model.configureRole(catalog, 'viewer', { members: 'edit' }, {});
  assert.strictEqual(Model.permissionIndexMatches(changed.catalog, index), false);
  assert.ok(Model.permissionIndex(changed.catalog).membersEdit.includes('viewer'));
});

run('reassigning a removed role never strips Administrator', () => {
  const catalog = Model.createCustomRole(Model.defaultRoleCatalog({ administratorUids: ['a1'] }), 'Temp', 'role_temp').catalog;
  const users = [
    { uid: 'a1', status: 'approved', roles: ['administrator', 'role_temp'] },
    { uid: 'a2', status: 'approved', roles: ['administrator'] }
  ];
  const plan = Model.planRoleRemoval(catalog, users, 'role_temp', { a1: { mode: 'reassign', roles: ['viewer'] } });
  assert.strictEqual(plan.ok, true, JSON.stringify(plan.errors));
  assert.deepStrictEqual(plan.userWrites, [{ uid: 'a1', roles: ['administrator', 'viewer'] }]);
});

run('attendance document ids are deterministic', () => {
  assert.strictEqual(Model.attendanceDocId('s1', 'm1'), Model.attendanceDocId('s1', 'm1'));
  assert.notStrictEqual(Model.attendanceDocId('s1', 'm1'), Model.attendanceDocId('s1', 'm2'));
});

run('adding a member plans one member create', () => {
  const before = sample();
  const after = Model.clone(before);
  after.members.push({ id: 'm3', firstName: 'Casey', lastName: 'Ng', name: 'Casey Ng', phone: '', email: '', status: 'Active', membershipCategory: 'True Seeker' });
  const ops = Model.planWrites(before, after, {}).ops;
  const creates = ops.filter((op) => op.collection === 'members');
  assert.strictEqual(creates.length, 1);
  assert.strictEqual(creates[0].type, 'create');
  assert.strictEqual(creates[0].id, 'm3');
  assert.ok(!ops.some((op) => op.collection === 'services'));
});

run('editing one member field plans only that field', () => {
  const before = sample();
  const after = Model.clone(before);
  after.members[0].phone = '+1 (555) 010-1999';
  const ops = Model.planWrites(before, after, { 'members/m1': 3 }).ops;
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(ops[0].fields, { phone: '+1 (555) 010-1999' });
  assert.strictEqual(ops[0].base.phone, '+1 (555) 010-1001');
  assert.strictEqual(ops[0].baseRevision, 3);
});

run('two users editing different members both save', () => {
  const base = sample();
  const server = seedServer(base);
  const a = Model.clone(base);
  const b = Model.clone(base);
  a.members[0].phone = '+1 (555) 010-1111';
  b.members[1].email = 'blair.updated@example.test';
  const rev = {};
  for (const [key, doc] of Object.entries(server)) rev[key] = doc.revision;
  const opsA = Model.planWrites(base, a, rev).ops;
  const opsB = Model.planWrites(base, b, rev).ops;
  assert.strictEqual(commit(server, opsA, ctx('user-a')).ok, true);
  assert.strictEqual(commit(server, opsB, ctx('user-b')).ok, true);
  assert.strictEqual(server['members/m1'].phone, '+1 (555) 010-1111');
  assert.strictEqual(server['members/m2'].email, 'blair.updated@example.test');
  assert.ok(server['members/m1'].revision >= 2);
  assert.ok(server['members/m2'].revision >= 2);
});

run('two users editing different fields of the same member both survive', () => {
  const base = sample();
  const server = seedServer(base);
  const rev = { 'members/m1': server['members/m1'].revision };
  const a = Model.clone(base);
  const b = Model.clone(base);
  a.members[0].phone = '+1 (555) 010-1212';
  b.members[0].city = 'Waterloo';
  assert.strictEqual(commit(server, Model.planWrites(base, a, rev).ops, ctx('user-a')).ok, true);
  const second = commit(server, Model.planWrites(base, b, rev).ops, ctx('user-b'));
  assert.strictEqual(second.ok, true, JSON.stringify(second.conflicts));
  assert.strictEqual(server['members/m1'].phone, '+1 (555) 010-1212');
  assert.strictEqual(server['members/m1'].city, 'Waterloo');
});

run('same field conflict reports original, current, and proposed', () => {
  const base = sample();
  const server = seedServer(base);
  const rev = { 'members/m1': server['members/m1'].revision };
  const a = Model.clone(base);
  const b = Model.clone(base);
  a.members[0].phone = '+1 (555) 010-1008';
  b.members[0].phone = '+1 (555) 010-1009';
  assert.strictEqual(commit(server, Model.planWrites(base, a, rev).ops, ctx('user-a')).ok, true);
  const conflicted = commit(server, Model.planWrites(base, b, rev).ops, ctx('user-b'));
  assert.strictEqual(conflicted.ok, false);
  assert.strictEqual(conflicted.conflicts[0].field, 'phone');
  assert.strictEqual(conflicted.conflicts[0].original, '+1 (555) 010-1001');
  assert.strictEqual(conflicted.conflicts[0].current, '+1 (555) 010-1008');
  assert.strictEqual(conflicted.conflicts[0].proposed, '+1 (555) 010-1009');
  assert.strictEqual(server['members/m1'].phone, '+1 (555) 010-1008');
});

run('different-field edits still merge after a snapshot refreshes the revision', () => {
  const opened = sample();
  const server = seedServer(opened);
  const rev = { 'members/m1': server['members/m1'].revision };
  const chrome = Model.clone(opened);
  chrome.members[0].phone = '+1 (555) 010-1212';
  assert.strictEqual(commit(server, Model.planWrites(opened, chrome, rev).ops, ctx('chrome')).ok, true);
  const remote = Model.stateFromServerDocs(server, Model.emptyShell());
  const edge = Model.clone(remote);
  const session = {
    collection: 'members',
    id: 'm1',
    baseline: Model.clone(opened.members[0]),
    baseRevision: rev['members/m1']
  };
  const submitted = Model.clone(session.baseline);
  submitted.city = 'Waterloo';
  const index = edge.members.findIndex((member) => member.id === 'm1');
  edge.members[index] = Model.overlayChanges(edge.members[index], session.baseline, submitted);
  const refreshed = { 'members/m1': server['members/m1'].revision };
  const ops = Model.planWrites(remote, edge, refreshed, [session]).ops.filter((op) => op.collection === 'members');
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(ops[0].fields, { city: 'Waterloo' });
  assert.strictEqual(ops[0].base.city, 'Kitchener');
  const saved = commit(server, ops, ctx('edge'));
  assert.strictEqual(saved.ok, true, JSON.stringify(saved.conflicts));
  assert.strictEqual(server['members/m1'].phone, '+1 (555) 010-1212');
  assert.strictEqual(server['members/m1'].city, 'Waterloo');
});

run('same-field conflict survives a snapshot that arrives before the second save', () => {
  const opened = sample();
  const server = seedServer(opened);
  const rev = { 'members/m1': server['members/m1'].revision };
  const chrome = Model.clone(opened);
  chrome.members[0].phone = '519-555-0103';
  assert.strictEqual(commit(server, Model.planWrites(opened, chrome, rev).ops, ctx('chrome')).ok, true);
  const remote = Model.stateFromServerDocs(server, Model.emptyShell());
  const edge = Model.clone(remote);
  const session = {
    collection: 'members',
    id: 'm1',
    baseline: Model.clone(opened.members[0]),
    baseRevision: rev['members/m1']
  };
  const submitted = Model.clone(session.baseline);
  submitted.phone = '519-555-0104';
  const index = edge.members.findIndex((member) => member.id === 'm1');
  edge.members[index] = Model.overlayChanges(edge.members[index], session.baseline, submitted);
  const refreshed = { 'members/m1': server['members/m1'].revision };
  const blind = Model.planWrites(remote, edge, refreshed).ops.find((op) => op.id === 'm1');
  assert.strictEqual(blind.base.phone, '519-555-0103');
  assert.strictEqual(blind.baseRevision, refreshed['members/m1']);
  const ops = Model.planWrites(remote, edge, refreshed, [session]).ops;
  const phone = ops.find((op) => op.collection === 'members' && op.id === 'm1');
  assert.strictEqual(phone.fields.phone, '519-555-0104');
  assert.strictEqual(phone.base.phone, '+1 (555) 010-1001');
  assert.strictEqual(phone.baseRevision, rev['members/m1']);
  const conflicted = commit(server, ops, ctx('edge'));
  assert.strictEqual(conflicted.ok, false);
  assert.strictEqual(conflicted.conflicts[0].field, 'phone');
  assert.strictEqual(conflicted.conflicts[0].original, '+1 (555) 010-1001');
  assert.strictEqual(conflicted.conflicts[0].current, '519-555-0103');
  assert.strictEqual(conflicted.conflicts[0].proposed, '519-555-0104');
  assert.strictEqual(server['members/m1'].phone, '519-555-0103');
  const grant = {
    collection: 'members',
    id: 'm1',
    field: 'phone',
    observed: conflicted.conflicts[0].current,
    proposed: conflicted.conflicts[0].proposed
  };
  const forced = commit(server, ops, Object.assign({ grants: [grant] }, ctx('edge')));
  assert.strictEqual(forced.ok, true, JSON.stringify(forced.conflicts));
  assert.strictEqual(server['members/m1'].phone, '519-555-0104');
  server['members/m1'].phone = '519-555-0105';
  server['members/m1'].revision += 1;
  const stale = commit(server, ops, Object.assign({ grants: [grant] }, ctx('edge')));
  assert.strictEqual(stale.ok, false);
  assert.strictEqual(stale.conflicts[0].current, '519-555-0105');
  assert.strictEqual(server['members/m1'].phone, '519-555-0105');
  const ungranted = commit(server, ops, ctx('edge'));
  assert.strictEqual(ungranted.ok, false);
  assert.strictEqual(server['members/m1'].phone, '519-555-0105');
});

run('a phone grant does not authorize a different field', () => {
  const server = {
    'members/m1': {
      phone: '519-555-0103',
      email: 'other@example.test',
      revision: 2,
      archived: false
    }
  };
  const ops = [{
    type: 'patch',
    collection: 'members',
    id: 'm1',
    fields: { phone: '519-555-0104', email: 'edge@example.test' },
    base: { phone: '519-555-0102', email: 'member-a@example.test' },
    baseRevision: 1
  }];
  const result = Model.evaluateGroup(server, ops, Object.assign({
    grants: [{
      collection: 'members',
      id: 'm1',
      field: 'phone',
      observed: '519-555-0103',
      proposed: '519-555-0104'
    }]
  }, ctx('edge')));
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.conflicts.length, 1);
  assert.strictEqual(result.conflicts[0].field, 'email');
  assert.strictEqual(result.writes.length, 0);
  assert.strictEqual(server['members/m1'].phone, '519-555-0103');
  assert.strictEqual(server['members/m1'].email, 'other@example.test');
});

run('service editors keep the opened baseline when a snapshot arrives first', () => {
  const opened = sample();
  const server = seedServer(opened);
  const rev = { 'services/s1': server['services/s1'].revision };
  const chrome = Model.clone(opened);
  chrome.services[0].title = 'Chrome title';
  assert.strictEqual(commit(server, Model.planWrites(opened, chrome, rev).ops, ctx('chrome')).ok, true);
  const remote = Model.stateFromServerDocs(server, Model.emptyShell());
  const edge = Model.clone(remote);
  const session = {
    collection: 'services',
    id: 's1',
    baseline: Model.clone(opened.services[0]),
    baseRevision: rev['services/s1']
  };
  const submitted = Model.clone(session.baseline);
  submitted.title = 'Edge title';
  const index = edge.services.findIndex((service) => service.id === 's1');
  edge.services[index] = Model.overlayChanges(edge.services[index], session.baseline, submitted);
  const ops = Model.planWrites(remote, edge, { 'services/s1': server['services/s1'].revision }, [session]).ops;
  const conflicted = commit(server, ops, ctx('edge'));
  assert.strictEqual(conflicted.ok, false);
  assert.strictEqual(conflicted.conflicts[0].field, 'title');
  assert.strictEqual(conflicted.conflicts[0].original, 'Hope');
  assert.strictEqual(conflicted.conflicts[0].current, 'Chrome title');
  assert.strictEqual(conflicted.conflicts[0].proposed, 'Edge title');
  assert.strictEqual(server['services/s1'].title, 'Chrome title');
});

run('unsaved local edit is preserved when another field arrives', () => {
  const baseline = sample().members[0];
  const latest = Model.clone(baseline);
  latest.email = 'remote@example.test';
  const submitted = Model.clone(baseline);
  submitted.phone = '+1 (555) 010-1777';
  const merged = Model.overlayChanges(latest, baseline, submitted);
  assert.strictEqual(merged.phone, '+1 (555) 010-1777');
  assert.strictEqual(merged.email, 'remote@example.test');
  assert.strictEqual(merged.corporateVoting.goodStandingCertified, true);
});

run('two recorders can mark different people at the same service', () => {
  const base = sample();
  const server = seedServer(base);
  const rev = {};
  for (const [key, doc] of Object.entries(server)) rev[key] = doc.revision;
  const a = Model.clone(base);
  const b = Model.clone(base);
  a.services[0].attendedBy = ['m1', 'm2'];
  a.services[0].attendance = 2;
  b.services[1].attendedBy = ['m1'];
  b.services[1].attendance = 1;
  b.services[1].attendanceRecordedAt = '2026-10-31T19:00:00.000Z';
  assert.strictEqual(commit(server, Model.planWrites(base, a, rev).ops, ctx('att-a')).ok, true);
  assert.strictEqual(commit(server, Model.planWrites(base, b, rev).ops, ctx('att-b')).ok, true);
  const view = Model.stateFromServerDocs(server, Model.emptyShell());
  const morning = view.services.find((s) => s.id === 's1');
  const afternoon = view.services.find((s) => s.id === 's2');
  assert.deepStrictEqual(morning.attendedBy, ['m1', 'm2']);
  assert.deepStrictEqual(afternoon.attendedBy, ['m1']);
  assert.ok(afternoon.attendanceRecordedAt);
});

run('attendance save updates the current service after a snapshot replaces the old one', () => {
  const opened = {
    services: [{ id: 'svc-test', date: '2026-12-06', type: 'Sabbath Service', attendedBy: [], attendance: 0 }],
    members: [{ id: 'member-a', firstName: 'Test', lastName: 'Member A', status: 'Active', membershipCategory: 'Member' }]
  };
  const detached = opened.services[0];
  const live = Model.clone(opened);
  const saved = Model.applyAttendanceEdit(live, 'svc-test', {
    official: true,
    baselineIds: [],
    checkedIds: ['member-a'],
    latestIds: [],
    recordedAt: '2026-12-06T15:00:00.000Z'
  });
  assert.ok(saved);
  assert.deepStrictEqual(detached.attendedBy, []);
  assert.deepStrictEqual(live.services[0].attendedBy, ['member-a']);
  assert.strictEqual(live.services[0].attendance, 1);
  const ops = Model.planWrites(opened, live, {}).ops.filter((op) => op.collection === 'attendance');
  const entryId = Model.attendanceDocId('svc-test', 'member-a');
  const markerId = Model.attendanceMarkerId('svc-test');
  assert.deepStrictEqual(ops.map((op) => op.id).sort(), [entryId, markerId].sort());
  const server = {};
  assert.strictEqual(commit(server, ops, ctx('admin')).ok, true);
  assert.strictEqual(commit(server, ops, ctx('admin')).ok, true);
  assert.strictEqual(Object.keys(server).filter((key) => key.startsWith('attendance/')).length, 2);
  assert.strictEqual(server['attendance/' + entryId].present, true);
  assert.strictEqual(server['attendance/' + entryId].revision, 1);
  assert.strictEqual(server['attendance/' + markerId].kind, 'marker');
  server['services/svc-test'] = { date: '2026-12-06', type: 'Sabbath Service', revision: 1 };
  server['members/member-a'] = {
    firstName: 'Test', lastName: 'Member A', status: 'Active', membershipCategory: 'Member', revision: 1
  };
  const viewed = Model.stateFromServerDocs(server, Model.emptyShell());
  const service = viewed.services.find((row) => row.id === 'svc-test');
  assert.deepStrictEqual(service.attendedBy, ['member-a']);
  assert.ok(service.attendanceRecordedAt);
  const revisions = {};
  for (const [key, doc] of Object.entries(server)) revisions[key] = doc.revision;
  assert.deepStrictEqual(Model.planWrites(viewed, Model.clone(viewed), revisions).ops, []);
});

run('open attendance editor adopts remote marks and keeps unsaved toggles', () => {
  const unsavedRemoval = Model.syncAttendanceEditor({
    baselineIds: ['member-a'],
    checkedIds: [],
    latestIds: ['member-b']
  });
  assert.deepStrictEqual(unsavedRemoval.checkedIds, ['member-b']);
  assert.deepStrictEqual(unsavedRemoval.baselineIds, ['member-a', 'member-b']);

  const afterOwnSave = Model.syncAttendanceEditor({
    baselineIds: [],
    checkedIds: [],
    latestIds: ['member-b']
  });
  assert.deepStrictEqual(afterOwnSave.checkedIds, ['member-b']);
  assert.deepStrictEqual(afterOwnSave.baselineIds, ['member-b']);

  const unsavedAddition = Model.syncAttendanceEditor({
    baselineIds: ['member-a'],
    checkedIds: ['member-a', 'member-b'],
    latestIds: ['member-b']
  });
  assert.deepStrictEqual(unsavedAddition.checkedIds, ['member-b']);
  assert.deepStrictEqual(unsavedAddition.baselineIds, []);

  const adoptedThenCleared = Model.syncAttendanceEditor({
    baselineIds: afterOwnSave.baselineIds,
    checkedIds: afterOwnSave.checkedIds,
    latestIds: []
  });
  assert.deepStrictEqual(adoptedThenCleared.checkedIds, []);
  assert.deepStrictEqual(adoptedThenCleared.baselineIds, []);
});

run('attendance checkboxes stay put for untouched people and keep the local toggle', () => {
  const merged = Model.mergeAttendanceToggle({
    baselineIds: ['m1'],
    checkedIds: ['m1', 'm2'],
    latestIds: ['m1', 'm3']
  });
  assert.deepStrictEqual(merged, ['m1', 'm2', 'm3']);
  const cleared = Model.mergeAttendanceToggle({
    baselineIds: ['m1'],
    checkedIds: [],
    latestIds: ['m1', 'm3']
  });
  assert.deepStrictEqual(cleared, ['m3']);
});

run('a failed save does not change the server and a retry does not duplicate', () => {
  const base = sample();
  const server = seedServer(base);
  const rev = { 'members/m3': 0 };
  const after = Model.clone(base);
  after.members.push({ id: 'm3', firstName: 'Casey', lastName: 'Ng', name: 'Casey Ng', status: 'Active', membershipCategory: 'Member', phone: '1', email: 'casey@example.test' });
  const ops = Model.planWrites(base, after, rev).ops.filter((op) => op.id === 'm3');
  assert.strictEqual(ops.length, 1);
  let attempts = 0;
  function flakyCommit() {
    attempts += 1;
    if (attempts === 1) {
      const err = new Error('network unavailable');
      err.code = 'unavailable';
      throw err;
    }
    return commit(server, ops, ctx('user-a'));
  }
  assert.throws(() => flakyCommit(), /network unavailable/);
  assert.ok(!server['members/m3']);
  const retry = flakyCommit();
  assert.strictEqual(retry.ok, true);
  const memberIds = Object.keys(server).filter((key) => key.startsWith('members/'));
  assert.strictEqual(memberIds.filter((key) => key === 'members/m3').length, 1);
  const second = commit(server, ops, ctx('user-a'));
  assert.strictEqual(second.ok, true);
  assert.strictEqual(Object.keys(server).filter((key) => key === 'members/m3').length, 1);
  assert.strictEqual(server['members/m3'].revision, 1);
});

run('pending users and viewers cannot modify church data', () => {
  const pending = Model.normalizeUser({ status: 'pending', roles: [] }, { uid: 'p1', email: 'new@example.test' });
  const viewer = Model.normalizeUser({ status: 'approved', roles: ['viewer'] }, { uid: 'v1', email: 'view@example.test' });
  const recorder = Model.normalizeUser({ status: 'approved', roles: ['membershipRecorder', 'attendanceRecorder'] }, { uid: 'r1', email: 'rec@example.test' });
  const admin = Model.normalizeUser({ status: 'approved', roles: ['administrator'] }, { uid: 'a1', email: 'admin@example.test' });
  assert.strictEqual(Model.canRead(pending, 'members'), false);
  assert.strictEqual(Model.canWrite(pending, 'members'), false);
  assert.strictEqual(Model.canRead(viewer, 'members'), true);
  assert.strictEqual(Model.canWrite(viewer, 'members'), false);
  assert.strictEqual(Model.canWrite(viewer, 'attendance'), false);
  assert.strictEqual(Model.canWrite(recorder, 'members'), true);
  assert.strictEqual(Model.canWrite(recorder, 'services'), false);
  assert.strictEqual(Model.canWrite(recorder, 'attendance'), true);
  assert.strictEqual(Model.canWriteFields(recorder, 'members', ['corporateVoting.boardAdmitted']), false);
  assert.strictEqual(Model.canWriteFields(admin, 'members', ['corporateVoting.boardAdmitted']), false);
  assert.strictEqual(Model.canWrite(admin, 'memberVoting'), true);
  assert.strictEqual(Model.canRead(viewer, 'auditLogs'), false);
  assert.strictEqual(Model.canRead(admin, 'auditLogs'), true);
  assert.strictEqual(Model.canWrite(recorder, 'migration'), false);
  assert.strictEqual(Model.canWrite(admin, 'migration'), true);
});

run('role visibility combines assigned roles and keeps administrators', () => {
  const person = (status, roles) => Model.normalizeUser({ status, roles }, { uid: 'u', email: 'u@example.test' });
  const viewer = Model.uiAccess(person('approved', ['viewer']));
  assert.strictEqual(viewer.viewRecords, true);
  assert.strictEqual(viewer.editMembers, false);
  assert.strictEqual(viewer.editServices, false);
  assert.strictEqual(viewer.recordAttendance, false);
  assert.strictEqual(viewer.showSettings, false);
  assert.strictEqual(viewer.legalRecords, false);
  assert.strictEqual(viewer.memberExport, false);
  assert.strictEqual(viewer.backupExport, false);
  assert.strictEqual(viewer.quickAdd, false);

  const membership = Model.uiAccess(person('approved', ['membershipRecorder']));
  assert.strictEqual(membership.editMembers, true);
  assert.strictEqual(membership.editFamilies, true);
  assert.strictEqual(membership.editServices, false);
  assert.strictEqual(membership.recordAttendance, false);
  assert.strictEqual(membership.memberImport, true);
  assert.strictEqual(membership.showSettings, false);
  assert.strictEqual(membership.legalRecords, false);

  const services = Model.uiAccess(person('approved', ['serviceRecorder']));
  assert.strictEqual(services.editServices, true);
  assert.strictEqual(services.editMembers, false);
  assert.strictEqual(services.quickAdd, true);
  assert.strictEqual(services.recordAttendance, false);

  const attendance = Model.uiAccess(person('approved', ['attendanceRecorder']));
  assert.strictEqual(attendance.recordAttendance, true);
  assert.strictEqual(attendance.editServices, false);
  assert.strictEqual(attendance.quickAdd, false);
  assert.strictEqual(attendance.retrySave, true);

  const combined = Model.uiAccess(person('approved', ['membershipRecorder', 'attendanceRecorder']));
  assert.strictEqual(combined.editMembers, true);
  assert.strictEqual(combined.recordAttendance, true);
  assert.strictEqual(combined.editServices, false);
  assert.strictEqual(combined.showSettings, false);
  assert.strictEqual(combined.legalRecords, false);
  assert.strictEqual(combined.quickAdd, true);

  const serviceAndMembers = Model.uiAccess(person('approved', ['membershipRecorder', 'serviceRecorder']));
  assert.strictEqual(serviceAndMembers.editMembers, true);
  assert.strictEqual(serviceAndMembers.editServices, true);
  assert.strictEqual(serviceAndMembers.recordAttendance, false);

  const admin = Model.uiAccess(person('approved', ['administrator']));
  assert.strictEqual(admin.editMembers, true);
  assert.strictEqual(admin.editServices, true);
  assert.strictEqual(admin.recordAttendance, true);
  assert.strictEqual(admin.showSettings, true);
  assert.strictEqual(admin.legalRecords, true);
  assert.strictEqual(admin.backupExport, true);
  assert.strictEqual(admin.memberExport, true);

  const pending = Model.uiAccess(person('pending', []));
  const disabled = Model.uiAccess(person('disabled', ['administrator']));
  assert.strictEqual(pending.viewRecords, false);
  assert.strictEqual(pending.editMembers, false);
  assert.strictEqual(disabled.viewRecords, false);
  assert.strictEqual(disabled.showSettings, false);
  assert.strictEqual(Model.canRead(pending, 'members'), false);
  assert.strictEqual(Model.canRead(disabled, 'boardMinutes'), false);
  const created = Model.pendingProfile({ uid: 'new', email: 'new@example.test', displayName: 'New' }, '2026-12-04T00:00:00.000Z');
  assert.strictEqual(created.status, 'pending');
  assert.deepStrictEqual(created.roles, []);
});

run('dynamic roles keep permanent ids and combine grants', () => {
  const person = (roles) => Model.normalizeUser({ status: 'approved', roles }, { uid: 'u', email: 'u@example.test' });
  const catalog = Model.defaultRoleCatalog({ administratorUids: ['admin'] });
  assert.strictEqual(catalog.roles.serviceAttendanceRecorder.name, 'Service & Attendance Recorder');
  assert.strictEqual(catalog.roles.boardMember.name, 'Church Board Member');
  assert.strictEqual(catalog.roles.viewer.permissions.boardMinutes, 'none');
  assert.strictEqual(Model.canRead(person(['viewer']), 'boardMinutes'), false);
  assert.strictEqual(Model.canRead(person(['boardMember']), 'boardMinutes'), true);
  assert.strictEqual(Model.canWrite(person(['boardMember']), 'boardMinutes'), true);
  assert.strictEqual(Model.canWrite(person(['boardMember']), 'memberVoting'), true);
  assert.strictEqual(Model.canRead(person(['boardMember']), 'memberVoting'), true);
  assert.strictEqual(Model.canRead(person(['membershipRecorder']), 'memberVoting'), false);
  assert.strictEqual(Model.canWrite(person(['membershipRecorder']), 'memberVoting'), false);
  assert.strictEqual(Model.canRead(person(['viewer']), 'memberVoting'), false);

  const created = Model.createCustomRole(catalog, 'Youth helper', 'role_youth');
  assert.strictEqual(created.ok, true);
  assert.strictEqual(created.catalog.roles.role_youth.permissions.members, 'none');
  assert.strictEqual(created.catalog.roles.role_youth.actions.memberExport, false);
  const renamed = Model.renameRole(created.catalog, 'role_youth', 'Youth ministry');
  assert.strictEqual(renamed.catalog.roles.role_youth.name, 'Youth ministry');
  assert.strictEqual(renamed.catalog.roles.role_youth.id, 'role_youth');
  const configured = Model.configureRole(renamed.catalog, 'role_youth', { services: 'edit', members: 'view' }, { memberExport: false });
  assert.strictEqual(configured.ok, true);
  const helper = Model.uiAccess(person(['viewer', 'role_youth']), configured.catalog);
  assert.strictEqual(helper.viewMembers, true);
  assert.strictEqual(helper.editMembers, false);
  assert.strictEqual(helper.editServices, true);
  assert.strictEqual(helper.showSettings, false);
  assert.strictEqual(helper.legalRecords, false);

  const duplicated = Model.duplicateRole(configured.catalog, 'role_youth', 'role_youth_copy');
  assert.strictEqual(duplicated.ok, true);
  assert.notStrictEqual(duplicated.catalog.roles.role_youth_copy.id, 'role_youth');
  assert.strictEqual(duplicated.catalog.roles.role_youth_copy.permissions.services, 'edit');
  assert.strictEqual(duplicated.catalog.roles.role_youth_copy.predefined, false);
  const bothHelpers = Model.resolveGrants(person(['role_youth', 'role_youth_copy']), duplicated.catalog);
  assert.strictEqual(bothHelpers.levels.services, 'edit');

  const rejected = Model.configureRole(duplicated.catalog, 'role_youth', { manageUsers: 'edit' }, {});
  assert.strictEqual(rejected.ok, false);
  const protectedRole = Model.validateRoleCatalog({
    roles: { administrator: { id: 'administrator', name: 'Administrator', predefined: true, preset: '', permissions: {}, actions: {} } },
    administratorUids: ['admin']
  });
  assert.strictEqual(protectedRole.ok, false);

  const changed = Model.configureRole(catalog, 'membershipRecorder', { members: 'view' }, {});
  const reset = Model.resetPredefinedRole(changed.catalog, 'membershipRecorder');
  assert.strictEqual(reset.ok, true);
  assert.strictEqual(reset.catalog.roles.membershipRecorder.id, 'membershipRecorder');
  assert.strictEqual(reset.catalog.roles.membershipRecorder.permissions.members, 'edit');

  const users = [
    { uid: 'admin', status: 'approved', roles: ['administrator'], displayName: 'Admin' },
    { uid: 'pat', status: 'approved', roles: ['viewer', 'role_youth'], displayName: 'Pat' }
  ];
  const blocked = Model.planRoleRemoval(duplicated.catalog, users, 'role_youth', {});
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(blocked.affected.length, 1);
  const removed = Model.planRoleRemoval(duplicated.catalog, users, 'role_youth', {
    pat: { mode: 'reassign', roles: ['viewer'] }
  });
  assert.strictEqual(removed.ok, true);
  assert.ok(!removed.nextCatalog.roles.role_youth);
  assert.deepStrictEqual(removed.userWrites, [{ uid: 'pat', roles: ['viewer'] }]);
  const stillAssigned = Model.resolveGrants(person(['viewer', 'role_youth']), removed.nextCatalog);
  assert.strictEqual(stillAssigned.levels.services, 'view');
  assert.strictEqual(stillAssigned.levels.members, 'view');
  const revokedOnly = Model.resolveGrants(person(['role_youth']), removed.nextCatalog);
  assert.strictEqual(revokedOnly.levels.services, 'none');
  const audit = Model.roleAuditEntry('admin', removed.audit.action, removed.audit, '2026-12-04T12:00:00.000Z');
  assert.strictEqual(audit.actorUid, 'admin');
  assert.strictEqual(audit.action, 'roles.remove');

  const lockout = Model.reviewAdminChange(users, 'admin', 'disabled', []);
  assert.strictEqual(lockout.ok, false);
  const kept = Model.reviewAdminChange(users, 'pat', 'approved', ['viewer']);
  assert.strictEqual(kept.ok, true);

  const selfRemove = Model.reviewUserRemoval(users, 'admin', 'admin');
  assert.strictEqual(selfRemove.ok, false);
  const lastAdminRemove = Model.reviewUserRemoval([
    { uid: 'admin', status: 'approved', roles: ['administrator'] }
  ], 'admin', 'other');
  assert.strictEqual(lastAdminRemove.ok, false);
  const removeViewer = Model.reviewUserRemoval(users, 'pat', 'admin');
  assert.strictEqual(removeViewer.ok, true);
  assert.strictEqual(removeViewer.createsPendingOnReturn, true);
  const removalAudit = Model.userRemovalAuditEntry('admin', users.find((row) => row.uid === 'pat'), 2, '2026-12-08T17:00:00.000Z');
  assert.strictEqual(removalAudit.action, 'users.remove');
  assert.strictEqual(removalAudit.details.authAccountDeleted, false);
  assert.strictEqual(removalAudit.details.createsPendingOnReturn, true);
  assert.ok(Model.userRemovalConfirmMessage(users.find((row) => row.uid === 'pat')).includes('pending profile'));

  assert.ok(Model.RULE_GET_DOCUMENTS.length <= 10);
  assert.deepStrictEqual(Model.RULE_GET_DOCUMENTS, ['users/{uid}', 'roleCatalog/app', 'adminRegistry/app']);
  const rules = fs.readFileSync(path.join(__dirname, 'firestore.rules'), 'utf8');
  assert.strictEqual(rules.includes('membershipRecorder'), false);
  assert.strictEqual(rules.includes('serviceAttendanceRecorder'), false);
  assert.strictEqual(rules.includes('boardMember'), false);
  assert.strictEqual(rules.includes("'viewer'"), false);
  assert.ok(rules.includes("'administrator'"));
  assert.ok(rules.includes('roleCatalog/app'));
  assert.ok(rules.includes('users[.]remove'));
  assert.ok(rules.includes('createsPendingOnReturn'));
  assert.ok(rules.includes('authAccountDeleted'));
  const executable = rules.replace(/\/\/.*$/gm, '');
  const reads = (executable.match(/\b(?:get|exists)\(/g) || []).length;
  // users/{uid} (get and exists), roleCatalog/app, adminRegistry/app, plus existsAfter helpers for removal
  assert.ok(reads >= 4);
  const roundTrip = Model.toOfficialJson(Model.emptyShell());
  assert.ok(roundTrip.members && roundTrip.services);
});

run('import is idempotent and verifies relationships', () => {
  const incoming = sample();
  incoming.members.push({ id: 'm1', firstName: 'Dup', lastName: 'Dup', name: 'Dup Dup' });
  const bad = Model.analyzeImport(incoming);
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.some((line) => /Duplicate member id: m1/.test(line)));

  const good = Model.analyzeImport(sample());
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.counts.members, 2);
  assert.strictEqual(good.counts.attendance, 1);

  const existing = Model.emptyShell();
  const first = Model.planImport(existing, good.state, {});
  const server = {};
  assert.strictEqual(commit(server, first.ops, ctx('admin')).ok, true);
  const loaded = Model.stateFromServerDocs(server, Model.emptyShell());
  const verified = Model.verifyImport(good.state, loaded);
  assert.strictEqual(verified.ok, true, verified.errors.join('\n'));

  const revisions = {};
  for (const [key, doc] of Object.entries(server)) revisions[key] = doc.revision;
  const second = Model.planImport(loaded, good.state, revisions);
  assert.strictEqual(second.ops.length, 0);
});

run('service date and start time sort morning before afternoon, newest day first', () => {
  const sorted = Model.sortServicesNewestFirst([
    { id: 'old', date: '2026-09-26', startTime: '10:00', type: 'Sabbath Morning' },
    { id: 'aft', date: '2026-10-31', startTime: '14:00', type: 'Sabbath Afternoon' },
    { id: 'morn', date: '2026-10-31', startTime: '09:30', type: 'Sabbath Morning' },
    { id: 'hint', date: '2026-10-31', startTime: '', type: 'Sabbath Morning' }
  ]);
  assert.deepStrictEqual(sorted.map((s) => s.id), ['morn', 'hint', 'aft', 'old']);
});

run('attendance ranking and voting eligibility still use preserved fields', () => {
  const state = sample();
  state.services[1].attendedBy = ['m1', 'm2'];
  const ranking = Model.attendanceRanking(state);
  assert.strictEqual(ranking[0].id, 'm1');
  assert.strictEqual(ranking[0].attended, 2);
  assert.strictEqual(ranking[1].attended, 1);
  const person = Model.clone(state.members[0]);
  person.birthYear = '1980';
  person.birthMonth = '01';
  person.birthDay = '15';
  person.dateOfBirth = '1980-01-15';
  Voters.migrateMemberCorporateVoting(person);
  const result = Voters.evaluateVoterEligibility(person, '2026-11-01');
  assert.ok(result.result === 'Eligible' || result.result === 'Needs Review' || result.result === 'Not Eligible');
  assert.strictEqual(person.corporateVoting.goodStandingCertified, true);
});

run('archiving a member keeps the document and ends the family link', () => {
  const base = sample();
  const server = seedServer(base);
  const rev = {};
  for (const [key, doc] of Object.entries(server)) rev[key] = doc.revision;
  const after = Model.clone(base);
  after.members = after.members.filter((m) => m.id !== 'm2');
  after.familyMembers = after.familyMembers.filter((link) => link.memberId !== 'm2');
  const ops = Model.planWrites(base, after, rev).ops;
  const groups = Model.partitionOps(ops);
  assert.ok(groups.some((group) => group.some((op) => op.collection === 'members') && group.some((op) => op.collection === 'familyMembers')));
  assert.strictEqual(commit(server, ops, ctx('admin')).ok, true);
  assert.strictEqual(server['members/m2'].archived, true);
  assert.strictEqual(server['familyMembers/fam1__m2'].active, false);
  const view = Model.stateFromServerDocs(server, Model.emptyShell());
  assert.ok(!view.members.some((m) => m.id === 'm2'));
  assert.ok(view.services.find((s) => s.id === 's1').attendedBy.includes('m1'));
});

run('a remote edit keeps an unsaved local field', () => {
  const base = sample();
  const local = Model.clone(base);
  local.members[0].phone = '+1 (555) 010-1888';
  const serverState = Model.clone(base);
  serverState.members[0].email = 'remote@example.test';
  const rebased = Model.rebaseOntoServer(base, serverState, local, {});
  const member = rebased.local.members.find((m) => m.id === 'm1');
  const acked = rebased.acked.members.find((m) => m.id === 'm1');
  assert.strictEqual(member.phone, '+1 (555) 010-1888');
  assert.strictEqual(member.email, 'remote@example.test');
  assert.strictEqual(acked.phone, '+1 (555) 010-1001');
  assert.strictEqual(acked.email, 'remote@example.test');
  assert.strictEqual(rebased.pending.length, 1);
});

run('representative synthetic usage stays inside the Spark daily quota', () => {
  const usage = Model.representativeTestUsage();
  assert.strictEqual(Model.withinSparkDailyLimit(usage), true);
  assert.ok(usage.reads < Model.SPARK_DAILY.reads);
  assert.ok(usage.writes < Model.SPARK_DAILY.writes);
});

run('synthetic seed file is fictional and importable', () => {
  const file = path.join(__dirname, 'synthetic', 'seed-church.json');
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(json.meta.synthetic, true);
  const report = Model.analyzeImport(json);
  assert.strictEqual(report.ok, true, report.errors.join('\n'));
  assert.ok(report.counts.members >= 4);
  assert.ok(report.counts.services >= 3);
  const server = {};
  assert.strictEqual(commit(server, Model.planImport(Model.emptyShell(), report.state, {}).ops, ctx('admin')).ok, true);
  const loaded = Model.stateFromServerDocs(server, Model.emptyShell());
  const verified = Model.verifyImport(report.state, loaded);
  assert.strictEqual(verified.ok, true, verified.errors.join('\n'));
});

run('empty cloud startup plans no writes, and a real member edit still does', () => {
  const shell = Model.emptyShell();
  const remote = Model.stateFromServerDocs({}, shell);
  assert.deepStrictEqual(Model.planWrites(remote, Model.clone(remote), {}).ops, []);

  const rendered = Model.clone(remote);
  rendered.meta = {
    driveFolderLabel: 'Google Drive → My Drive → Service&Membership Record',
    driveFolderUrl: '',
    expectedOfficialFilename: 'church-recorder-data.json',
    liveAppUrl: 'https://tjckw-service-membership-recorder.web.app/',
    appSourceFolderLabel: '',
    appSourceFolderUrl: '',
    sourceRepoUrl: 'https://github.com/victorwkliu/tjckw-service-membership-recorder',
    driveLocationHint: 'Google Drive → My Drive → Service&Membership Record'
  };
  const displayOps = Model.planWrites(remote, rendered, {}).ops;
  assert.strictEqual(displayOps.length, 1);
  assert.strictEqual(displayOps[0].collection, 'settings');
  assert.strictEqual(displayOps[0].id, 'app');
  assert.deepStrictEqual(Object.keys(displayOps[0].fields).sort(), [
    'meta.appSourceFolderLabel',
    'meta.appSourceFolderUrl',
    'meta.driveFolderLabel',
    'meta.driveFolderUrl',
    'meta.driveLocationHint',
    'meta.expectedOfficialFilename',
    'meta.liveAppUrl',
    'meta.sourceRepoUrl'
  ]);

  const edited = Model.clone(remote);
  edited.members.push({ id: 'm-new', firstName: 'Ada', lastName: 'Lovelace', status: 'Active', membershipCategory: 'Member' });
  const editOps = Model.planWrites(remote, edited, {}).ops;
  assert.strictEqual(editOps.length, 1);
  assert.strictEqual(editOps[0].collection, 'members');
  assert.strictEqual(editOps[0].id, 'm-new');
  assert.strictEqual(editOps[0].type, 'create');
});

function approvedPerson(roles, uid) {
  return Model.normalizeUser({ status: 'approved', roles }, { uid: uid || 'u', email: 'u@example.test' });
}

run('permissions are stored once, in the index, and every screen derives them from it', () => {
  let catalog = Model.defaultRoleCatalog();
  catalog = Model.createCustomRole(catalog, 'Greeters', 'role_greeter').catalog;
  catalog = Model.configureRole(catalog, 'role_greeter', { services: 'edit', members: 'view' }, { memberExport: true }).catalog;
  const stored = Object.assign(Model.serializeRoleCatalog(catalog), { revision: 3 });
  assert.ok(Object.values(stored.roles).every((role) => role.permissions === undefined));
  assert.strictEqual(stored.administratorUids, undefined);
  assert.deepStrictEqual(stored.index, Model.permissionIndex(catalog));

  const shown = Model.normalizeRoleCatalog(stored);
  assert.strictEqual(shown.indexInitialized, true);
  for (const [id, role] of Object.entries(catalog.roles)) {
    assert.deepStrictEqual(shown.roles[id].permissions, role.permissions, id);
    assert.deepStrictEqual(shown.roles[id].actions, role.actions, id);
  }
  assert.strictEqual(Model.permissionIndexMatches(shown, stored.index), true);

  // A hand-edited role-level copy cannot change what is shown or enforced.
  const drifted = Model.clone(stored);
  drifted.roles.viewer.permissions = { members: 'edit', boardMinutes: 'edit', legalRecords: 'edit' };
  const drift = Model.permissionDrift(drifted);
  assert.ok(drift.some((item) => item.roleId === 'viewer' && item.area === 'members' && item.enforced === 'view' && item.stored === 'edit'));
  const afterDrift = Model.normalizeRoleCatalog(drifted);
  assert.strictEqual(afterDrift.roles.viewer.permissions.members, 'view');
  assert.strictEqual(afterDrift.roles.viewer.permissions.legalRecords, 'none');
  assert.strictEqual(Model.canWrite(approvedPerson(['viewer']), 'members', afterDrift), false);
  assert.strictEqual(Model.canRead(approvedPerson(['viewer']), 'memberVoting', afterDrift), false);

  // A catalog without an index grants nothing to non-administrators, matching
  // the rules, but still shows the permissions it holds so they can be saved.
  const legacy = { roles: Model.clone(Model.defaultRoleCatalog().roles), administratorUids: ['old'], revision: 1 };
  const legacyShown = Model.normalizeRoleCatalog(legacy);
  assert.strictEqual(legacyShown.indexInitialized, false);
  assert.strictEqual(legacyShown.roles.viewer.permissions.members, 'view');
  assert.strictEqual(legacyShown.administratorUids, undefined);
  assert.strictEqual(Model.canRead(approvedPerson(['viewer']), 'members', legacyShown), false);
  assert.strictEqual(Model.canRead(approvedPerson(['administrator']), 'members', legacyShown), true);
  assert.strictEqual(Model.uiAccess(approvedPerson(['viewer']), legacyShown).viewRecords, false);
  assert.deepStrictEqual(Model.serializeRoleCatalog(legacyShown).index, Model.permissionIndex(legacyShown));
  const brokenIndex = Object.assign(Model.clone(stored), { index: { membersView: ['viewer'] } });
  assert.strictEqual(Model.normalizeRoleCatalog(brokenIndex).indexInitialized, false);
});

run('administrator changes keep the registry and refuse to empty it', () => {
  const admin = { status: 'approved', roles: ['administrator'] };
  const viewer = { status: 'approved', roles: ['viewer'] };
  const pending = { status: 'pending', roles: [] };

  assert.deepStrictEqual(Model.planAdminRegistryChange(['a', 'b'], 'b', admin, viewer), { ok: true, change: { uid: 'b', op: 'remove' }, uids: ['a'] });
  assert.deepStrictEqual(Model.planAdminRegistryChange(['a'], 'b', pending, admin), { ok: true, change: { uid: 'b', op: 'add' }, uids: ['a', 'b'] });
  assert.deepStrictEqual(Model.planAdminRegistryChange(['a'], 'b', viewer, { status: 'approved', roles: ['viewer', 'administrator'] }).change, { uid: 'b', op: 'add' });
  assert.strictEqual(Model.planAdminRegistryChange(['a'], 'b', viewer, { status: 'approved', roles: ['viewer', 'boardMember'] }).change, null);
  assert.strictEqual(Model.planAdminRegistryChange(['a', 'b'], 'b', admin, { status: 'disabled', roles: ['administrator'] }).change.op, 'remove');
  // the last administrator cannot be removed, and a stale list cannot be trusted
  assert.strictEqual(Model.planAdminRegistryChange(['a'], 'a', admin, viewer).ok, false);
  assert.strictEqual(Model.planAdminRegistryChange(['a'], 'b', admin, viewer).ok, false);
  assert.strictEqual(Model.planAdminRegistryChange(['a', 'b'], 'b', pending, admin).ok, false);
  const crowded = Array.from({ length: Model.MAX_ADMINISTRATORS }, (_, i) => 'u' + i);
  assert.strictEqual(Model.planAdminRegistryChange(crowded, 'extra', pending, admin).ok, false);

  const users = [
    { uid: 'a', status: 'approved', roles: ['administrator'] },
    { uid: 'b', status: 'approved', roles: ['administrator', 'viewer'] },
    { uid: 'c', status: 'disabled', roles: ['administrator'] },
    { uid: 'd', status: 'approved', roles: ['viewer'] }
  ];
  assert.deepStrictEqual(Model.adminRegistryDrift(['a'], users), { missing: ['b'], extra: [] });
  assert.deepStrictEqual(Model.adminRegistryDrift(['a', 'b', 'c', 'x'], users), { missing: [], extra: ['c', 'x'] });
  assert.deepStrictEqual(Model.adminRegistryDrift(['a', 'b'], users), { missing: [], extra: [] });
  assert.deepStrictEqual(Model.adminRegistryDrift(null, users), { missing: ['a', 'b'], extra: [] });

  const before = { uid: 'b', status: 'approved', roles: ['administrator'] };
  const after = { uid: 'b', status: 'approved', roles: [] };
  const entry = Model.userAuditEntry('a', 'b', before, after, 7, '2026-12-04T12:00:00.000Z');
  assert.strictEqual(entry.id, 'user_b_r7');
  assert.strictEqual(entry.id, Model.userAuditId('b', 7));
  assert.strictEqual(entry.action, 'users.update');
  assert.strictEqual(entry.details.targetUid, 'b');
  assert.deepStrictEqual(entry.details.before.roles, ['administrator']);
  assert.deepStrictEqual(entry.details.after.roles, []);
  assert.strictEqual(Model.catalogAuditId(4), 'roles_r4');
  const registryEntry = Model.registryAuditEntry('a', { uids: ['a'], change: { uid: 'b', op: 'remove' } }, 5, '2026-12-04T12:00:00.000Z');
  assert.strictEqual(registryEntry.id, 'adminRegistry_r5');
  assert.strictEqual(registryEntry.action, 'adminRegistry.remove');
  assert.strictEqual(Model.registryAuditEntry('a', { uids: ['a'] }, 1, 'now').action, 'adminRegistry.init');
});

run('members and families are enforced independently', () => {
  let catalog = Model.defaultRoleCatalog();
  catalog = Model.createCustomRole(catalog, 'Members only', 'role_members').catalog;
  catalog = Model.configureRole(catalog, 'role_members', { members: 'edit' }, {}).catalog;
  catalog = Model.createCustomRole(catalog, 'Families only', 'role_families').catalog;
  catalog = Model.configureRole(catalog, 'role_families', { families: 'edit' }, {}).catalog;
  catalog = Model.createCustomRole(catalog, 'Family helper', 'role_helper').catalog;
  catalog = Model.configureRole(catalog, 'role_helper', { members: 'view', families: 'edit' }, {}).catalog;
  const membersOnly = approvedPerson(['role_members']);
  const familiesOnly = approvedPerson(['role_families']);
  const helper = approvedPerson(['role_helper']);
  const full = approvedPerson(['membershipRecorder']);

  assert.strictEqual(Model.canRead(membersOnly, 'members', catalog), true);
  assert.strictEqual(Model.canRead(membersOnly, 'families', catalog), false);
  assert.strictEqual(Model.canRead(membersOnly, 'familyMembers', catalog), false);
  assert.strictEqual(Model.canRead(familiesOnly, 'families', catalog), true);
  assert.strictEqual(Model.canRead(familiesOnly, 'familyMembers', catalog), true);
  assert.strictEqual(Model.canRead(familiesOnly, 'members', catalog), false);
  assert.strictEqual(Model.canWrite(membersOnly, 'families', catalog), false);
  assert.strictEqual(Model.canWrite(familiesOnly, 'members', catalog), false);
  assert.strictEqual(Model.uiAccess(membersOnly, catalog).viewFamilies, false);
  assert.strictEqual(Model.uiAccess(familiesOnly, catalog).viewFamilies, true);
  assert.strictEqual(Model.uiAccess(familiesOnly, catalog).viewMembers, false);

  const op = (type, fields) => ({ type, collection: 'members', id: 'm1', fields });
  // Member data needs Members edit. The cached family fields need Families edit.
  assert.strictEqual(Model.deniedOps(membersOnly, [op('patch', { phone: '555' })], catalog).length, 0);
  assert.strictEqual(Model.deniedOps(membersOnly, [op('patch', { familyId: 'f9', family: 'Nine' })], catalog).length, 1);
  assert.strictEqual(Model.deniedOps(membersOnly, [op('patch', { phone: '555', family: '' })], catalog).length, 1);
  assert.strictEqual(Model.deniedOps(membersOnly, [op('create', { firstName: 'A', familyId: '', family: '' })], catalog).length, 0);
  assert.strictEqual(Model.deniedOps(membersOnly, [op('create', { firstName: 'A', familyId: 'f9' })], catalog).length, 1);
  assert.strictEqual(Model.deniedOps(helper, [op('patch', { familyId: 'f9', family: 'Nine' })], catalog).length, 0);
  assert.strictEqual(Model.deniedOps(helper, [op('patch', { phone: '555' })], catalog).length, 1);
  assert.strictEqual(Model.deniedOps(familiesOnly, [op('patch', { familyId: 'f9', family: 'Nine' })], catalog).length, 0);
  assert.strictEqual(Model.deniedOps(familiesOnly, [op('patch', { familyId: 'f9', phone: '555' })], catalog).length, 1);
  assert.strictEqual(Model.deniedOps(full, [op('patch', { phone: '555', familyId: 'f9' })]).length, 0);
  assert.strictEqual(Model.deniedOps(membersOnly, [{ type: 'create', collection: 'families', id: 'f1', fields: { displayName: 'X' } }], catalog).length, 1);
  assert.strictEqual(Model.deniedOps(familiesOnly, [{ type: 'create', collection: 'families', id: 'f1', fields: { displayName: 'X' } }], catalog).length, 0);
  assert.strictEqual(Model.canWriteFields(approvedPerson(['viewer']), 'members', ['familyId']), false);
});

run('complete backups are administrator-only and restricted exports say what they hold', () => {
  const admin = approvedPerson(['administrator'], 'a1');
  const viewer = approvedPerson(['viewer'], 'v1');
  const exporter = Model.configureRole(Model.defaultRoleCatalog(), 'viewer', { members: 'view', services: 'view' }, { backupExport: true }).catalog;

  assert.strictEqual(Model.exportScopeFor(admin), 'complete');
  assert.strictEqual(Model.exportScopeFor(viewer), 'restricted');
  const adminAccess = Model.uiAccess(admin, exporter);
  assert.strictEqual(adminAccess.completeBackup, true);
  assert.strictEqual(adminAccess.restrictedExport, false);
  const viewerAccess = Model.uiAccess(viewer, exporter);
  assert.strictEqual(viewerAccess.backupExport, true);
  assert.strictEqual(viewerAccess.completeBackup, false);
  assert.strictEqual(viewerAccess.restrictedExport, true);
  const plain = Model.uiAccess(viewer, Model.defaultRoleCatalog());
  assert.strictEqual(plain.backupExport, false);
  assert.strictEqual(plain.restrictedExport, false);

  const complete = Model.exportDescriptor(admin, exporter, '2026-12-04.9', '2026-12-04T15:00:00.000Z');
  assert.strictEqual(complete.scope, 'complete');
  assert.deepStrictEqual(complete.omittedCollections, []);
  const restricted = Model.exportDescriptor(viewer, exporter, '2026-12-04.9', '2026-12-04T15:00:00.000Z');
  assert.strictEqual(restricted.scope, 'restricted');
  assert.strictEqual(restricted.exportedBy, 'v1');
  for (const hidden of ['memberVoting', 'families', 'attendance', 'boardMinutes', 'settings']) assert.ok(restricted.omittedCollections.includes(hidden), hidden);
  assert.ok(!restricted.omittedCollections.includes('members'));
  assert.ok(/not a backup/i.test(restricted.note));

  assert.ok(/^church-recorder-restricted-export-\d{4}-\d{2}-\d{2}_\d{6}\.json$/.test(Model.restrictedExportFilename(new Date('2026-12-04T15:00:00Z'))));
  assert.ok(/^church-recorder-backup-/.test(Model.backupFilename(new Date('2026-12-04T15:00:00Z'))));

  const state = sample();
  const stampedRestricted = Model.stampExport(state, restricted);
  assert.strictEqual(stampedRestricted.meta.export.scope, 'restricted');
  assert.strictEqual(state.meta.export, undefined);
  const refused = Model.analyzeImport(stampedRestricted);
  assert.strictEqual(refused.ok, false);
  assert.ok(/restricted export/.test(refused.errors[0]));
  assert.strictEqual(refused.state, null);

  const stampedComplete = Model.stampExport(state, complete);
  const accepted = Model.analyzeImport(stampedComplete);
  assert.strictEqual(accepted.ok, true, accepted.errors.join('\n'));
  assert.strictEqual(accepted.state.meta.export, undefined);
  assert.strictEqual(Model.projectState(accepted.state).settings.meta.export, undefined);
  // an unlabelled file keeps importing exactly as before
  assert.strictEqual(Model.analyzeImport(sample()).ok, true);
});

if (failed) {
  console.error(failed + ' failed');
  process.exit(1);
}
console.log('all church-model tests passed');
