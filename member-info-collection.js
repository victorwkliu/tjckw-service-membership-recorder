/**
 * Member / family information collection helpers.
 * On-device: draft → hand over → authenticated admin save into official membership.
 * Email: tokenized public form URL (no personal data in the URL) → private intake queue
 * (requires Cloud Functions; see describeBackendRequirements).
 */
(function (root) {
  'use strict';

  const AppConfig = root.AppConfig || (typeof require === 'function' ? require('./app-config.js') : null);

  const KIND_INDIVIDUAL = 'individual';
  const KIND_FAMILY = 'family';
  const PHASE_FILL = 'fill';
  const PHASE_HANDOVER = 'handover';
  const PHASE_REVIEW = 'review';
  const PHASE_SAVING = 'saving';
  const PHASE_DONE = 'done';

  const MEMBER_FIELD_KEYS = [
    'firstName', 'lastName', 'chineseName', 'phone', 'email',
    'dateOfBirth', 'birthYear', 'birthMonth', 'birthDay',
    'baptismDate', 'holySpiritDate', 'joinMonth', 'joinYear',
    'street', 'city', 'province', 'postcode', 'country',
    'family', 'notes', 'relationshipRole', 'memberId'
  ];

  const EMAIL_SUBJECT_INDIVIDUAL = 'Please fill in your church membership information';
  const EMAIL_SUBJECT_FAMILY = 'Please fill in your family membership information';
  const EMAIL_ACCESS_NOTE =
    'This form does not create an app user account and does not grant access to church records. ' +
    'Only the church administrator can review your submission and update official membership.';

  function liveAppUrl(override) {
    const fromConfig = AppConfig && AppConfig.CANONICAL_LIVE_APP_URL;
    const link = String(override || fromConfig || 'https://tjckw-service-membership-recorder.web.app/').trim();
    return link || 'https://tjckw-service-membership-recorder.web.app/';
  }

  function intakeConfig() {
    const cfg = (AppConfig && AppConfig.MEMBER_INFO_INTAKE) || {};
    return {
      enabled: !!cfg.enabled,
      createLinkFunction: cfg.createLinkFunction || 'createMemberInfoLink',
      submitFunction: cfg.submitFunction || 'submitMemberInfoForm',
      revokeFunction: cfg.revokeFunction || 'revokeMemberInfoLink',
      formPath: cfg.formPath || 'member-info-form.html',
      defaultExpiryHours: Number(cfg.defaultExpiryHours) > 0 ? Number(cfg.defaultExpiryHours) : 168
    };
  }

  function trim(value) {
    return String(value == null ? '' : value).trim();
  }

  function isBlank(value) {
    return trim(value) === '';
  }

  function emptyPerson() {
    return {
      memberId: '',
      firstName: '',
      lastName: '',
      chineseName: '',
      phone: '',
      email: '',
      dateOfBirth: '',
      birthYear: '',
      birthMonth: '',
      birthDay: '',
      baptismDate: '',
      holySpiritDate: '',
      joinMonth: '',
      joinYear: '',
      street: '',
      city: '',
      province: '',
      postcode: '',
      country: '',
      family: '',
      notes: '',
      relationshipRole: ''
    };
  }

  function emptySharedContact() {
    return {
      phone: '',
      email: '',
      street: '',
      city: '',
      province: '',
      postcode: '',
      country: '',
      familyDisplayName: ''
    };
  }

  function applyDobParts(person) {
    const dob = trim(person.dateOfBirth);
    const match = dob.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      person.birthYear = match[1];
      person.birthMonth = match[2];
      person.birthDay = match[3];
    }
    return person;
  }

  function normalizePerson(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const person = emptyPerson();
    for (const key of MEMBER_FIELD_KEYS) {
      if (Object.prototype.hasOwnProperty.call(src, key)) person[key] = trim(src[key]);
    }
    applyDobParts(person);
    person.name = trim((person.firstName + ' ' + person.lastName));
    person.joined = (person.joinYear && person.joinMonth)
      ? (person.joinYear + '-' + person.joinMonth)
      : (person.joinYear || '');
    person.address = [person.street, person.city, person.province, person.postcode].filter(Boolean).join(', ');
    return person;
  }

  function normalizeShared(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const shared = emptySharedContact();
    Object.keys(shared).forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(src, key)) shared[key] = trim(src[key]);
    });
    return shared;
  }

  function emptyDraft(options) {
    const kind = (options && options.kind) === KIND_FAMILY ? KIND_FAMILY : KIND_INDIVIDUAL;
    return {
      type: 'church.member.info.draft.v1',
      kind,
      people: [emptyPerson()],
      shared: emptySharedContact(),
      notes: '',
      createdAt: '',
      updatedAt: ''
    };
  }

  function normalizeDraft(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const kind = src.kind === KIND_FAMILY ? KIND_FAMILY : KIND_INDIVIDUAL;
    const draft = emptyDraft({ kind });
    draft.notes = trim(src.notes);
    draft.createdAt = trim(src.createdAt);
    draft.updatedAt = trim(src.updatedAt);
    draft.shared = normalizeShared(src.shared);
    const people = Array.isArray(src.people) ? src.people : [];
    draft.people = (people.length ? people : [emptyPerson()]).map(normalizePerson);
    if (kind === KIND_INDIVIDUAL) draft.people = draft.people.slice(0, 1);
    // Copy shared household contact onto people when their own field is blank.
    if (kind === KIND_FAMILY) {
      draft.people = draft.people.map((person) => {
        const next = { ...person };
        ['phone', 'email', 'street', 'city', 'province', 'postcode', 'country'].forEach((key) => {
          if (isBlank(next[key]) && !isBlank(draft.shared[key])) next[key] = draft.shared[key];
        });
        if (isBlank(next.family) && !isBlank(draft.shared.familyDisplayName)) {
          next.family = draft.shared.familyDisplayName;
        }
        return normalizePerson(next);
      });
    }
    return draft;
  }

  function validatePerson(person, label) {
    const errors = [];
    if (isBlank(person.firstName)) errors.push(label + ': first name is required.');
    if (isBlank(person.lastName)) errors.push(label + ': last name is required.');
    if (isBlank(person.phone)) errors.push(label + ': phone is required.');
    return errors;
  }

  function validateDraft(draftInput) {
    const draft = normalizeDraft(draftInput);
    const errors = [];
    if (draft.kind !== KIND_INDIVIDUAL && draft.kind !== KIND_FAMILY) {
      errors.push('Choose Individual or Family.');
    }
    if (!draft.people.length) errors.push('Add at least one person.');
    draft.people.forEach((person, index) => {
      const label = draft.kind === KIND_FAMILY ? ('Person ' + (index + 1)) : 'Member';
      errors.push.apply(errors, validatePerson(person, label));
    });
    if (draft.kind === KIND_FAMILY && isBlank(draft.shared.familyDisplayName) && draft.people.every((p) => isBlank(p.family))) {
      errors.push('Enter a family / household name.');
    }
    return { ok: errors.length === 0, errors, draft };
  }

  function dedupeKey(person) {
    const name = trim((person.firstName || '') + ' ' + (person.lastName || '')).toLowerCase().replace(/\s+/g, ' ');
    const phone = trim(person.phone).replace(/\s+/g, '');
    return name + '|' + phone;
  }

  function findPossibleDuplicates(state, person) {
    const members = (state && state.members) || [];
    const key = dedupeKey(person);
    const matches = [];
    for (const existing of members) {
      if (person.memberId && existing.id === person.memberId) {
        matches.push({ member: existing, reason: 'memberId' });
        continue;
      }
      if (key !== '|' && dedupeKey(existing) === key) {
        matches.push({ member: existing, reason: 'name+phone' });
      }
    }
    return matches;
  }

  function createSession(options) {
    const opts = options || {};
    const now = opts.nowIso || new Date().toISOString();
    const kind = opts.kind === KIND_FAMILY ? KIND_FAMILY : KIND_INDIVIDUAL;
    return {
      id: trim(opts.id) || ('collect-' + now.replace(/[^0-9]/g, '').slice(0, 14)),
      kind,
      phase: PHASE_FILL,
      startedByUid: trim(opts.startedByUid),
      startedByEmail: trim(opts.startedByEmail),
      draft: emptyDraft({ kind }),
      saveToken: '',
      savedOnce: false,
      lastSaveResult: null,
      createdAt: now,
      updatedAt: now
    };
  }

  function touchSession(session, patch) {
    const next = Object.assign({}, session, patch || {});
    next.updatedAt = (patch && patch.updatedAt) || new Date().toISOString();
    return next;
  }

  function markHandedOver(session) {
    const checked = validateDraft(session.draft);
    if (!checked.ok) {
      return { ok: false, errors: checked.errors, session };
    }
    return {
      ok: true,
      errors: [],
      session: touchSession(session, {
        phase: PHASE_HANDOVER,
        draft: checked.draft
      })
    };
  }

  function beginAdminReview(session) {
    return touchSession(session, { phase: PHASE_REVIEW });
  }

  function canSave(session) {
    if (!session) return false;
    if (session.savedOnce) return false;
    // Only a reviewed draft may start a save. PHASE_SAVING rejects a second beginSave.
    if (session.phase !== PHASE_REVIEW) return false;
    return validateDraft(session.draft).ok;
  }

  function beginSave(session) {
    if (!canSave(session)) {
      return { ok: false, session, error: session && session.savedOnce
        ? 'This collection was already saved.'
        : 'Finish review before saving.' };
    }
    const token = 'save-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    return {
      ok: true,
      session: touchSession(session, { phase: PHASE_SAVING, saveToken: token }),
      saveToken: token
    };
  }

  function completeSave(session, saveToken, result) {
    if (!session || session.saveToken !== saveToken) {
      return { ok: false, session, error: 'Save token mismatch — duplicate save blocked.' };
    }
    if (session.savedOnce) {
      return { ok: false, session, error: 'This collection was already saved.' };
    }
    const cleared = clearSensitive(session);
    return {
      ok: true,
      session: touchSession(cleared, {
        phase: PHASE_DONE,
        savedOnce: true,
        saveToken: '',
        lastSaveResult: result || { ok: true }
      })
    };
  }

  function failSave(session, saveToken, error) {
    if (!session || (saveToken && session.saveToken && session.saveToken !== saveToken)) {
      return { ok: false, session, error: 'Save token mismatch.' };
    }
    return {
      ok: false,
      session: touchSession(session, {
        phase: PHASE_REVIEW,
        saveToken: '',
        lastSaveResult: { ok: false, error: String(error || 'Save failed') }
      }),
      error: String(error || 'Save failed')
    };
  }

  function clearSensitive(session) {
    const kind = session && session.kind === KIND_FAMILY ? KIND_FAMILY : KIND_INDIVIDUAL;
    return touchSession(session || createSession({ kind }), {
      draft: emptyDraft({ kind }),
      saveToken: ''
    });
  }

  function peopleForImport(draftInput) {
    const draft = normalizeDraft(draftInput);
    return draft.people.map((person) => {
      const row = normalizePerson(person);
      if (draft.kind === KIND_FAMILY && isBlank(row.family) && !isBlank(draft.shared.familyDisplayName)) {
        row.family = draft.shared.familyDisplayName;
      }
      return row;
    });
  }

  function randomToken(bytes) {
    const size = Math.max(16, Number(bytes) || 24);
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let out = '';
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint8Array(size);
      crypto.getRandomValues(buf);
      for (let i = 0; i < size; i++) out += alphabet[buf[i] % alphabet.length];
      return out;
    }
    for (let i = 0; i < size; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
  }

  function buildFormUrl(options) {
    const opts = options || {};
    const base = liveAppUrl(opts.liveUrl).replace(/\/?$/, '/');
    const path = trim(opts.formPath) || intakeConfig().formPath;
    const token = trim(opts.token);
    if (!token) throw new Error('A secure form token is required.');
    // Token only in the URL fragment — never personal information.
    return base + path.replace(/^\//, '') + '#t=' + encodeURIComponent(token);
  }

  function parseFormToken(hashOrSearch) {
    const raw = String(hashOrSearch || '');
    if (!raw) return '';
    const hash = raw.startsWith('#') ? raw.slice(1) : raw;
    if (hash.indexOf('t=') >= 0) {
      const params = new URLSearchParams(hash.includes('=') ? hash : '');
      const fromHash = trim(params.get('t'));
      if (fromHash) return fromHash;
      const m = hash.match(/(?:^|[&#])t=([^&]+)/);
      if (m) return trim(decodeURIComponent(m[1]));
    }
    if (raw.startsWith('?') || raw.includes('token=')) {
      const params = new URLSearchParams(raw.startsWith('?') ? raw : raw.replace(/^[^?]*\?/, '?'));
      // Accept legacy ?token= for parsing only; builders never emit PII or query tokens with names.
      return trim(params.get('t') || params.get('token'));
    }
    return '';
  }

  function isValidEmail(value) {
    const email = trim(value);
    if (!email || /\s/.test(email)) return false;
    const at = email.indexOf('@');
    if (at < 1 || at !== email.lastIndexOf('@')) return false;
    const domain = email.slice(at + 1);
    return !!(domain && domain.indexOf('.') >= 1 && !domain.startsWith('.') && !domain.endsWith('.'));
  }

  function emailSubject(kind) {
    return kind === KIND_FAMILY ? EMAIL_SUBJECT_FAMILY : EMAIL_SUBJECT_INDIVIDUAL;
  }

  function emailBody(options) {
    const opts = options || {};
    const kind = opts.kind === KIND_FAMILY ? KIND_FAMILY : KIND_INDIVIDUAL;
    const formUrl = trim(opts.formUrl);
    const who = kind === KIND_FAMILY ? 'your family' : 'your';
    const lines = [
      'Hello,',
      '',
      'Please use this secure link to fill in ' + who + ' membership information for True Jesus Church (Kitchener-Waterloo):',
      '',
      formUrl || '[secure form link]',
      '',
      EMAIL_ACCESS_NOTE,
      '',
      'The link expires and can be revoked by the church administrator. After you submit, wait for the administrator to review the information.',
      '',
      'Thank you.'
    ];
    return lines.join('\n');
  }

  function buildMailtoUrl(email, options) {
    const address = trim(email);
    if (!isValidEmail(address)) throw new Error('Enter a valid email address that includes @ and a domain.');
    const subject = encodeURIComponent(emailSubject(options && options.kind));
    const body = encodeURIComponent(emailBody(options));
    return 'mailto:' + address + '?subject=' + subject + '&body=' + body;
  }

  function buildGmailComposeUrl(email, options) {
    const address = trim(email);
    if (!isValidEmail(address)) throw new Error('Enter a valid email address that includes @ and a domain.');
    return 'https://mail.google.com/mail/?view=cm&fs=1'
      + '&to=' + encodeURIComponent(address)
      + '&su=' + encodeURIComponent(emailSubject(options && options.kind))
      + '&body=' + encodeURIComponent(emailBody(options));
  }

  function describeBackendRequirements() {
    const cfg = intakeConfig();
    return {
      summary:
        'Secure emailed submissions need Cloud Functions (Blaze billing), locked-down Firestore intake collections, and Hosting for the public form. Do not open members/families to unauthenticated writes.',
      billing: 'Firebase Blaze (pay-as-you-go) is required to deploy Cloud Functions.',
      functions: [
        {
          name: cfg.createLinkFunction,
          auth: 'approved administrator',
          purpose: 'Create a random token link (Individual/Family), expiry, and revocable metadata. Return URL with token only.'
        },
        {
          name: cfg.submitFunction,
          auth: 'unauthenticated recipient with valid unused token',
          purpose: 'Validate token/expiry/revocation, write one private intake submission, mark link submitted atomically. No church-record reads.'
        },
        {
          name: cfg.revokeFunction,
          auth: 'approved administrator',
          purpose: 'Revoke an active link so further submissions fail.'
        }
      ],
      firestoreCollections: [
        'memberInfoLinks/{linkId} — token hash, kind, expiry, status, createdBy (admin-only read/write; public never reads)',
        'memberInfoSubmissions/{submissionId} — private intake payload (admin-only read; create only via Admin SDK / Functions)'
      ],
      rules: 'Keep allow read/write on members, families, attendance, and audits unchanged for public users. Public must never list or read church records or other submissions.',
      appCheck: 'Recommended on submit callable to reduce spam.',
      clientFlag: 'AppConfig.MEMBER_INFO_INTAKE.enabled stays false until Functions are provisioned.',
      currentlyEnabled: cfg.enabled
    };
  }

  const api = {
    KIND_INDIVIDUAL,
    KIND_FAMILY,
    PHASE_FILL,
    PHASE_HANDOVER,
    PHASE_REVIEW,
    PHASE_SAVING,
    PHASE_DONE,
    MEMBER_FIELD_KEYS,
    EMAIL_SUBJECT_INDIVIDUAL,
    EMAIL_SUBJECT_FAMILY,
    EMAIL_ACCESS_NOTE,
    liveAppUrl,
    intakeConfig,
    emptyPerson,
    emptySharedContact,
    emptyDraft,
    normalizePerson,
    normalizeDraft,
    validateDraft,
    dedupeKey,
    findPossibleDuplicates,
    createSession,
    markHandedOver,
    beginAdminReview,
    canSave,
    beginSave,
    completeSave,
    failSave,
    clearSensitive,
    peopleForImport,
    randomToken,
    buildFormUrl,
    parseFormToken,
    isValidEmail,
    emailSubject,
    emailBody,
    buildMailtoUrl,
    buildGmailComposeUrl,
    describeBackendRequirements
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MemberInfoCollection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
