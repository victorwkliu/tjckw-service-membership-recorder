'use strict';

const assert = require('assert');
const AppConfig = require('./app-config.js');
const MIC = require('./member-info-collection.js');

function test(name, fn) {
  try {
    fn();
    console.log('ok - ' + name);
  } catch (err) {
    console.error('not ok - ' + name);
    throw err;
  }
}

test('intake stays disabled until Cloud Functions are provisioned', () => {
  assert.strictEqual(AppConfig.MEMBER_INFO_INTAKE.enabled, false);
  assert.strictEqual(MIC.intakeConfig().enabled, false);
  const backend = MIC.describeBackendRequirements();
  assert.ok(/Blaze/i.test(backend.billing));
  assert.ok(backend.functions.some((f) => f.name === 'createMemberInfoLink'));
  assert.ok(backend.functions.some((f) => f.name === 'submitMemberInfoForm'));
  assert.ok(backend.functions.some((f) => f.name === 'revokeMemberInfoLink'));
  assert.ok(/never/i.test(backend.rules));
  assert.strictEqual(backend.currentlyEnabled, false);
});

test('validates individual and family drafts with existing membership fields', () => {
  const bad = MIC.validateDraft({ kind: 'individual', people: [{ firstName: 'Ada' }] });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.some((e) => /last name/i.test(e)));

  const ok = MIC.validateDraft({
    kind: 'individual',
    people: [{ firstName: 'Ada', lastName: 'Lee', phone: '+1 (555) 111-2222', email: 'ada@example.com', street: '1 Main' }]
  });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.draft.people[0].name, 'Ada Lee');

  const familyBad = MIC.validateDraft({
    kind: 'family',
    people: [{ firstName: 'Ada', lastName: 'Lee', phone: '5551112222' }],
    shared: {}
  });
  assert.strictEqual(familyBad.ok, false);
  assert.ok(familyBad.errors.some((e) => /family/i.test(e)));

  const familyOk = MIC.validateDraft({
    kind: 'family',
    shared: { familyDisplayName: 'Lee Household', phone: '+1 (555) 111-2222', street: '1 Main', city: 'Waterloo', province: 'ON', postcode: 'N2L 0A1' },
    people: [
      { firstName: 'Ada', lastName: 'Lee', relationshipRole: 'Wife' },
      { firstName: 'Ben', lastName: 'Lee', phone: '+1 (555) 333-4444', relationshipRole: 'Husband' }
    ]
  });
  assert.strictEqual(familyOk.ok, true);
  assert.strictEqual(familyOk.draft.people[0].phone, '+1 (555) 111-2222');
  assert.strictEqual(familyOk.draft.people[0].family, 'Lee Household');
  assert.strictEqual(familyOk.draft.people[1].phone, '+1 (555) 333-4444');
});

test('on-device session handoff, duplicate-save guard, and clear after success', () => {
  let session = MIC.createSession({ kind: 'individual', startedByUid: 'admin-1', startedByEmail: 'admin@example.com' });
  assert.strictEqual(session.phase, MIC.PHASE_FILL);
  session.draft = MIC.normalizeDraft({
    kind: 'individual',
    people: [{ firstName: 'Ada', lastName: 'Lee', phone: '+1 (555) 111-2222' }]
  });

  const handed = MIC.markHandedOver(session);
  assert.strictEqual(handed.ok, true);
  session = handed.session;
  assert.strictEqual(session.phase, MIC.PHASE_HANDOVER);

  session = MIC.beginAdminReview(session);
  assert.strictEqual(session.phase, MIC.PHASE_REVIEW);
  assert.strictEqual(MIC.canSave(session), true);

  const started = MIC.beginSave(session);
  assert.strictEqual(started.ok, true);
  session = started.session;
  assert.strictEqual(session.phase, MIC.PHASE_SAVING);

  const again = MIC.beginSave(session);
  assert.strictEqual(again.ok, false);

  const done = MIC.completeSave(session, started.saveToken, { ok: true, added: 1, updated: 0 });
  assert.strictEqual(done.ok, true);
  session = done.session;
  assert.strictEqual(session.phase, MIC.PHASE_DONE);
  assert.strictEqual(session.savedOnce, true);
  assert.strictEqual(session.draft.people[0].firstName, '');
  assert.strictEqual(session.draft.people[0].phone, '');
  assert.strictEqual(MIC.canSave(session), false);

  const replay = MIC.completeSave(session, started.saveToken, { ok: true });
  assert.strictEqual(replay.ok, false);
});

test('failSave returns to review without clearing the draft', () => {
  let session = MIC.createSession({ kind: 'individual', startedByUid: 'admin-1' });
  session.draft = MIC.normalizeDraft({
    kind: 'individual',
    people: [{ firstName: 'Ada', lastName: 'Lee', phone: '+1 555 111 2222' }]
  });
  session = MIC.beginAdminReview(MIC.markHandedOver(session).session);
  const started = MIC.beginSave(session);
  const failed = MIC.failSave(started.session, started.saveToken, 'cloud blocked');
  assert.strictEqual(failed.ok, false);
  assert.strictEqual(failed.session.phase, MIC.PHASE_REVIEW);
  assert.strictEqual(failed.session.draft.people[0].firstName, 'Ada');
  assert.ok(/cloud blocked/i.test(failed.session.lastSaveResult.error));
});

test('duplicate hints use memberId or name+phone', () => {
  const state = {
    members: [
      { id: 'm1', firstName: 'Ada', lastName: 'Lee', phone: '+1 (555) 111-2222', name: 'Ada Lee' },
      { id: 'm2', firstName: 'Other', lastName: 'Person', phone: '+1 (555) 999-0000', name: 'Other Person' }
    ]
  };
  const byPhone = MIC.findPossibleDuplicates(state, { firstName: 'Ada', lastName: 'Lee', phone: '+1 (555) 111-2222' });
  assert.strictEqual(byPhone.length, 1);
  assert.strictEqual(byPhone[0].reason, 'name+phone');
  const byId = MIC.findPossibleDuplicates(state, { memberId: 'm2', firstName: 'X', lastName: 'Y', phone: '1' });
  assert.strictEqual(byId[0].member.id, 'm2');
});

test('form URL contains token only — never personal information', () => {
  const url = MIC.buildFormUrl({
    liveUrl: 'https://tjckw-service-membership-recorder.web.app/',
    token: 'TokEn_ABC123xyz'
  });
  assert.strictEqual(url, 'https://tjckw-service-membership-recorder.web.app/member-info-form.html#t=TokEn_ABC123xyz');
  assert.ok(!/Ada|Lee|555|@|street|Waterloo/i.test(url));
  assert.strictEqual(MIC.parseFormToken('#t=TokEn_ABC123xyz'), 'TokEn_ABC123xyz');
  assert.throws(() => MIC.buildFormUrl({ token: '' }), /token/i);
});

test('email drafts explain no app account / no church access and support family', () => {
  const body = MIC.emailBody({
    kind: 'family',
    formUrl: 'https://tjckw-service-membership-recorder.web.app/member-info-form.html#t=abc'
  });
  assert.ok(body.includes('https://tjckw-service-membership-recorder.web.app/member-info-form.html#t=abc'));
  assert.ok(/does not create an app user/i.test(body));
  assert.ok(/does not grant access to church records/i.test(body));
  assert.ok(/family/i.test(body));
  assert.ok(!/corporateVoting|attendance|adminRegistry/i.test(body));

  const mailto = MIC.buildMailtoUrl('person@example.com', {
    kind: 'individual',
    formUrl: 'https://tjckw-service-membership-recorder.web.app/member-info-form.html#t=abc'
  });
  assert.ok(mailto.startsWith('mailto:person@example.com?'));
  assert.ok(mailto.includes(encodeURIComponent(MIC.EMAIL_SUBJECT_INDIVIDUAL)));
  assert.ok(mailto.includes(encodeURIComponent('does not create an app user account')));

  const gmail = MIC.buildGmailComposeUrl('person@example.com', {
    kind: 'family',
    formUrl: 'https://tjckw-service-membership-recorder.web.app/member-info-form.html#t=abc'
  });
  assert.ok(gmail.startsWith('https://mail.google.com/mail/?view=cm&fs=1'));
  assert.ok(gmail.includes(encodeURIComponent(MIC.EMAIL_SUBJECT_FAMILY)));
});

test('peopleForImport maps family shared contact onto members', () => {
  const people = MIC.peopleForImport({
    kind: 'family',
    shared: { familyDisplayName: 'Lee Household', phone: '555', street: '1 Main' },
    people: [{ firstName: 'Ada', lastName: 'Lee' }, { firstName: 'Ben', lastName: 'Lee', phone: '999' }]
  });
  assert.strictEqual(people[0].family, 'Lee Household');
  assert.strictEqual(people[0].phone, '555');
  assert.strictEqual(people[0].street, '1 Main');
  assert.strictEqual(people[1].phone, '999');
  assert.strictEqual(people[1].family, 'Lee Household');
});

console.log('member-info-collection.test.js: all passed');
