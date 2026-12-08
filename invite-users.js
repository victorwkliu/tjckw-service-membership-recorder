/**
 * Administrator invitation helpers for Settings → Invite users.
 * Does not create accounts, approve users, assign roles, or send mail automatically.
 */
(function (root) {
  'use strict';

  const AppConfig = root.AppConfig || (typeof require === 'function' ? require('./app-config.js') : null);
  const LIVE_APP_URL = (AppConfig && AppConfig.CANONICAL_LIVE_APP_URL) ||
    'https://tjckw-service-membership-recorder.web.app/';
  const INVITE_SUBJECT = 'Invitation to the Church Service & Membership Recorder';
  const INVITE_MESSAGE =
    'You’re invited to use the Church Service & Membership Recorder. Open the link in Safari, Chrome or Edge and sign in with your Google account. Your account will remain pending until an administrator approves it and assigns your permissions.';

  function normalizeInviteEmail(value) {
    return String(value || '').trim();
  }

  function isValidInviteEmail(value) {
    const email = normalizeInviteEmail(value);
    // Practical check for mailto / Gmail compose: one @, no spaces, local and domain parts present.
    if (!email || /\s/.test(email)) return false;
    const at = email.indexOf('@');
    if (at < 1 || at !== email.lastIndexOf('@')) return false;
    const domain = email.slice(at + 1);
    if (!domain || domain.indexOf('.') < 1 || domain.startsWith('.') || domain.endsWith('.')) return false;
    return true;
  }

  function resolveLiveUrl(liveUrl) {
    const link = String(liveUrl || LIVE_APP_URL || '').trim();
    return link || LIVE_APP_URL;
  }

  function invitationBody(liveUrl) {
    return INVITE_MESSAGE + '\n\n' + resolveLiveUrl(liveUrl);
  }

  function invitationClipboardText(liveUrl) {
    return INVITE_SUBJECT + '\n\n' + invitationBody(liveUrl);
  }

  function requireValidEmail(email) {
    const address = normalizeInviteEmail(email);
    if (!isValidInviteEmail(address)) {
      throw new Error('Enter a valid email address that includes @ and a domain.');
    }
    return address;
  }

  function buildMailtoUrl(email, liveUrl) {
    const address = requireValidEmail(email);
    // Keep the address readable for mail apps; encode only query values.
    const subject = encodeURIComponent(INVITE_SUBJECT);
    const body = encodeURIComponent(invitationBody(liveUrl));
    return 'mailto:' + address + '?subject=' + subject + '&body=' + body;
  }

  function buildGmailComposeUrl(email, liveUrl) {
    const address = requireValidEmail(email);
    // Gmail compose opens in the browser; the administrator still sends the message manually.
    return 'https://mail.google.com/mail/?view=cm&fs=1'
      + '&to=' + encodeURIComponent(address)
      + '&su=' + encodeURIComponent(INVITE_SUBJECT)
      + '&body=' + encodeURIComponent(invitationBody(liveUrl));
  }

  const api = {
    LIVE_APP_URL,
    INVITE_SUBJECT,
    INVITE_MESSAGE,
    normalizeInviteEmail,
    isValidInviteEmail,
    invitationBody,
    invitationClipboardText,
    buildMailtoUrl,
    buildGmailComposeUrl
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.InviteUsers = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
