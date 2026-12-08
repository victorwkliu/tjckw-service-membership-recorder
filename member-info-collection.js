/**
 * Member / family information collection helpers for on-device entry.
 * Draft → hand over → authenticated administrator save into official membership
 * in the protected church database. Paper copies use the separate printable form.
 */
(function (root) {
  'use strict';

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

  const api = {
    KIND_INDIVIDUAL,
    KIND_FAMILY,
    PHASE_FILL,
    PHASE_HANDOVER,
    PHASE_REVIEW,
    PHASE_SAVING,
    PHASE_DONE,
    MEMBER_FIELD_KEYS,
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
    peopleForImport
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MemberInfoCollection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
