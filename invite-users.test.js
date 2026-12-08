'use strict';

const assert = require('assert');
const AppConfig = require('./app-config.js');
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

test('canonical live URL is church-branded Hosting', () => {
  assert.strictEqual(AppConfig.CANONICAL_LIVE_APP_URL, 'https://tjckw-service-membership-recorder.web.app/');
  assert.strictEqual(Invite.LIVE_APP_URL, AppConfig.CANONICAL_LIVE_APP_URL);
  assert.ok(!/victorwkliu|github\.io/i.test(Invite.LIVE_APP_URL));
});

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
  assert.ok(!/localhost|127\.0\.0\.1|emulator|github\.io/i.test(decodeURIComponent(url)));
});

test('Gmail compose encodes recipient, subject, body and live URL', () => {
  const url = Invite.buildGmailComposeUrl('person@example.com');
  assert.ok(url.startsWith('https://mail.google.com/mail/?view=cm&fs=1'));
  assert.ok(url.includes('to=' + encodeURIComponent('person@example.com')));
  assert.ok(url.includes('su=' + encodeURIComponent(Invite.INVITE_SUBJECT)));
  assert.ok(url.includes('body=' + encodeURIComponent(Invite.invitationBody())));
  assert.ok(url.includes(encodeURIComponent(Invite.LIVE_APP_URL)));
  assert.strictEqual(Invite.LIVE_APP_URL, 'https://tjckw-service-membership-recorder.web.app/');
  const decoded = decodeURIComponent(url);
  assert.ok(decoded.includes(Invite.INVITE_SUBJECT));
  assert.ok(decoded.includes(Invite.INVITE_MESSAGE));
  assert.ok(decoded.includes(Invite.LIVE_APP_URL));
  assert.ok(!/localhost|127\.0\.0\.1|emulator|github\.io/i.test(decoded));
});

test('buildMailtoUrl and buildGmailComposeUrl throw on invalid email', () => {
  assert.throws(() => Invite.buildMailtoUrl('bad'), /valid email/i);
  assert.throws(() => Invite.buildGmailComposeUrl('bad'), /valid email/i);
});

test('clipboard invitation text includes subject, wording and link only', () => {
  const text = Invite.invitationClipboardText();
  assert.ok(text.startsWith(Invite.INVITE_SUBJECT));
  assert.ok(text.includes(Invite.INVITE_MESSAGE));
  assert.ok(text.includes(Invite.LIVE_APP_URL));
  assert.ok(!text.includes('@'));
  assert.ok(!/github\.io|localhost|emulator/i.test(text));
});

console.log('invite-users.test.js: all passed');
