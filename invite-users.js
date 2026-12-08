/**
 * Administrator invitation helpers for Settings → Invite users.
 * Does not create accounts, approve users, assign roles, or send mail automatically.
 */
(function (root) {
  'use strict';

  const LIVE_APP_URL = 'https://victorwkliu.github.io/tjckw-service-membership-recorder/';
  const INVITE_SUBJECT = 'Invitation to the Church Service & Membership Recorder';
  const INVITE_MESSAGE =
    'You’re invited to use the Church Service & Membership Recorder. Open the link in Safari, Chrome or Edge and sign in with your Google account. Your account will remain pending until an administrator approves it and assigns your permissions.';

  function normalizeInviteEmail(value) {
    return String(value || '').trim();
  }

  function isValidInviteEmail(value) {
    const email = normalizeInviteEmail(value);
    // Practical check for mailto: one @, no spaces, local and domain parts present.
    if (!email || /\s/.test(email)) return false;
    const at = email.indexOf('@');
    if (at < 1 || at !== email.lastIndexOf('@')) return false;
    const domain = email.slice(at + 1);
    if (!domain || domain.indexOf('.') < 1 || domain.startsWith('.') || domain.endsWith('.')) return false;
    return true;
  }

  function invitationBody(liveUrl) {
    const link = liveUrl || LIVE_APP_URL;
    return INVITE_MESSAGE + '\n\n' + link;
  }

  function invitationClipboardText(liveUrl) {
    return INVITE_SUBJECT + '\n\n' + invitationBody(liveUrl);
  }

  function buildMailtoUrl(email, liveUrl) {
    const address = normalizeInviteEmail(email);
    if (!isValidInviteEmail(address)) {
      throw new Error('Enter a valid email address that includes @ and a domain.');
    }
    // Keep the address readable for mail apps; encode only query values.
    const subject = encodeURIComponent(INVITE_SUBJECT);
    const body = encodeURIComponent(invitationBody(liveUrl));
    return 'mailto:' + address + '?subject=' + subject + '&body=' + body;
  }

  const api = {
    LIVE_APP_URL,
    INVITE_SUBJECT,
    INVITE_MESSAGE,
    normalizeInviteEmail,
    isValidInviteEmail,
    invitationBody,
    invitationClipboardText,
    buildMailtoUrl
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.InviteUsers = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
