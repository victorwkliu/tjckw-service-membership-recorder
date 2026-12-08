'use strict';

const assert = require('assert');
const Invite = require('./invite-users.js');

function test(name, fn) {
  try {
    fn();
    console.log('ok - ' + name);
  } catch (err) {
    console.error('not ok - ' + name);
    throw err;
  }
}

test('rejects empty or malformed emails', () => {
  assert.strictEqual(Invite.isValidInviteEmail(''), false);
  assert.strictEqual(Invite.isValidInviteEmail('not-an-email'), false);
  assert.strictEqual(Invite.isValidInviteEmail('a@'), false);
  assert.strictEqual(Invite.isValidInviteEmail('@b.com'), false);
  assert.strictEqual(Invite.isValidInviteEmail('a@b'), false);
  assert.strictEqual(Invite.isValidInviteEmail('a @b.com'), false);
});

test('accepts ordinary emails', () => {
  assert.strictEqual(Invite.isValidInviteEmail('person@example.com'), true);
  assert.strictEqual(Invite.isValidInviteEmail('  person@example.com  '), true);
});

test('mailto encodes recipient, subject, body and live URL', () => {
  const url = Invite.buildMailtoUrl('person@example.com');
  assert.ok(url.startsWith('mailto:person@example.com?'));
  assert.ok(url.includes('subject=' + encodeURIComponent(Invite.INVITE_SUBJECT)));
  assert.ok(url.includes(encodeURIComponent(Invite.LIVE_APP_URL)));
  assert.ok(url.includes(encodeURIComponent('pending until an administrator approves')));
  assert.ok(!url.toLowerCase().includes('test member'));
  assert.ok(!decodeURIComponent(url).includes('corporateVoting'));
});

test('buildMailtoUrl throws on invalid email', () => {
  assert.throws(() => Invite.buildMailtoUrl('bad'), /valid email/i);
});

test('clipboard invitation text includes subject, wording and link only', () => {
  const text = Invite.invitationClipboardText();
  assert.ok(text.startsWith(Invite.INVITE_SUBJECT));
  assert.ok(text.includes(Invite.INVITE_MESSAGE));
  assert.ok(text.includes(Invite.LIVE_APP_URL));
  assert.ok(!text.includes('@'));
});

console.log('invite-users.test.js: all passed');
