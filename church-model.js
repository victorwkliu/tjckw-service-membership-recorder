/**
 * Pure data model for TJCKW Service & Membership Recorder (Version 2).
 * Maps the existing official JSON state to per-record Firestore documents,
 * plans minimal writes, and resolves field-level conflicts.
 * No Firebase SDK and no church records live in this file.
 *
 * Browser: window.ChurchModel
 * Node: module.exports
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChurchModel = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLLECTIONS = {
    members: 'members',
    memberVoting: 'memberVoting',
    families: 'families',
    familyMembers: 'familyMembers',
    services: 'services',
    attendance: 'attendance',
    users: 'users',
    settings: 'settings',
    boardMinutes: 'boardMinutes',
    auditLogs: 'auditLogs'
  };

  const SETTINGS_DOC_ID = 'app';

  const ROLES = {
    administrator: 'administrator',
    membershipRecorder: 'membershipRecorder',
    serviceRecorder: 'serviceRecorder',
    attendanceRecorder: 'attendanceRecorder',
    viewer: 'viewer'
  };

  const ROLE_LIST = Object.values(ROLES);

  const WRITE_ROLES = {
    members: [ROLES.membershipRecorder],
    families: [ROLES.membershipRecorder],
    familyMembers: [ROLES.membershipRecorder],
    services: [ROLES.serviceRecorder],
    attendance: [ROLES.attendanceRecorder],
    boardMinutes: [],
    settings: [],
    users: [],
    migration: []
  };

  const READ_COLLECTIONS = [
    'members', 'families', 'familyMembers', 'services', 'attendance',
    'boardMinutes', 'settings'
  ];

  const ADMINISTRATOR_ROLE_ID = 'administrator';
  const ROLE_CATALOG_DOC = 'app';
  const MAX_ROLES_PER_USER = 8;
  const MAX_CATALOG_ROLES = 12;
  const MAX_ADMINISTRATORS = 20;
  const PERMISSION_AREAS = ['members', 'families', 'services', 'attendance', 'boardMinutes', 'legalRecords', 'reports'];
  const ACTION_KEYS = ['memberImport', 'memberExport', 'backupExport', 'eligibleExport', 'officialImport'];
  const LEVELS = ['none', 'view', 'edit'];
  // Documents security rules may read. adminRegistry/app is read only when a
  // change adds or removes an approved administrator.
  const RULE_GET_DOCUMENTS = ['users/{uid}', 'roleCatalog/app', 'adminRegistry/app'];

  function permissionLevels(partial) {
    const levels = {};
    for (const key of PERMISSION_AREAS) levels[key] = partial && LEVELS.includes(partial[key]) ? partial[key] : 'none';
    return levels;
  }

  function permissionActions(partial) {
    const actions = {};
    for (const key of ACTION_KEYS) actions[key] = !!(partial && partial[key] === true);
    return actions;
  }

  function definePreset(id, name, permissions, actions) {
    return {
      id,
      name,
      predefined: true,
      preset: id,
      permissions: permissionLevels(permissions),
      actions: permissionActions(actions)
    };
  }

  const PRESET_ROLES = [
    definePreset('membershipRecorder', 'Membership Recorder', {
      members: 'edit', families: 'edit', services: 'view', attendance: 'view', reports: 'view'
    }, { memberImport: true, memberExport: true }),
    definePreset('serviceRecorder', 'Service Recorder', {
      members: 'view', families: 'view', services: 'edit', attendance: 'view', reports: 'view'
    }, {}),
    definePreset('attendanceRecorder', 'Attendance Recorder', {
      members: 'view', families: 'view', services: 'view', attendance: 'edit', reports: 'view'
    }, {}),
    definePreset('serviceAttendanceRecorder', 'Service & Attendance Recorder', {
      members: 'view', families: 'view', services: 'edit', attendance: 'edit', reports: 'view'
    }, {}),
    definePreset('boardMember', 'Church Board Member', {
      members: 'view', families: 'view', services: 'view', attendance: 'view',
      boardMinutes: 'edit', legalRecords: 'edit', reports: 'view'
    }, { eligibleExport: true }),
    definePreset('viewer', 'Viewer', {
      members: 'view', families: 'view', services: 'view', attendance: 'view', reports: 'view'
    }, {})
  ];

  function defaultRoleCatalog(options) {
    const roles = {};
    for (const role of PRESET_ROLES) roles[role.id] = clone(role);
    return {
      roles,
      revision: 1
    };
  }

  function levelRank(level) {
    if (level === 'edit') return 2;
    if (level === 'view') return 1;
    return 0;
  }

  function higherLevel(left, right) {
    return levelRank(left) >= levelRank(right) ? left : right;
  }

  function emptyGrants() {
    return { levels: permissionLevels({}), actions: permissionActions({}) };
  }

  function roleById(catalog, roleId) {
    const roles = catalog && catalog.roles;
    if (!roles || !Object.prototype.hasOwnProperty.call(roles, roleId)) return null;
    return roles[roleId];
  }

  /**
   * Combine every assigned role by looking it up in the catalog.
   * Role ids are never compared with a fixed recorder list here.
   * Unknown ids grant nothing, so deleting a role revokes it immediately.
   */
  function resolveGrants(user, catalog) {
    const grants = emptyGrants();
    if (!userIsApproved(user) || isAdmin(user)) return grants;
    // Rules grant nothing from a catalog whose permission index is missing, so
    // neither does the screen. Administrators initialize the index first.
    if (catalog && catalog.indexInitialized === false) return grants;
    const source = catalog || defaultRoleCatalog();
    for (const roleId of user.roles) {
      if (roleId === ADMINISTRATOR_ROLE_ID) continue;
      const role = roleById(source, roleId);
      if (!role) continue;
      const levels = permissionLevels(role.permissions);
      const actions = permissionActions(role.actions);
      for (const key of PERMISSION_AREAS) grants.levels[key] = higherLevel(grants.levels[key], levels[key]);
      for (const key of ACTION_KEYS) grants.actions[key] = grants.actions[key] || actions[key];
    }
    return grants;
  }

  function catalogFor(user, catalog) {
    return catalog || defaultRoleCatalog();
  }

  function hasLevel(user, catalog, key, minimum) {
    if (!userIsApproved(user)) return false;
    if (isAdmin(user)) return true;
    return levelRank(resolveGrants(user, catalog).levels[key]) >= levelRank(minimum);
  }

  function hasAction(user, catalog, key) {
    if (!userIsApproved(user)) return false;
    if (isAdmin(user)) return true;
    return resolveGrants(user, catalog).actions[key] === true;
  }

  function validRoleId(roleId) {
    return typeof roleId === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(roleId) && roleId !== ADMINISTRATOR_ROLE_ID;
  }

  function validateRoleRecord(role) {
    const errors = [];
    if (!role || typeof role !== 'object') return ['Role is missing'];
    if (!validRoleId(role.id)) errors.push('Role id must stay a permanent id other than administrator');
    if (typeof role.name !== 'string' || !role.name.trim() || role.name.trim().length > 80) errors.push('Role name is required');
    if (typeof role.predefined !== 'boolean') errors.push('Predefined must be true or false');
    if (role.preset != null && typeof role.preset !== 'string') errors.push('Preset must be text');
    const levels = role.permissions || {};
    const actions = role.actions || {};
    if (Object.keys(levels).some((key) => !PERMISSION_AREAS.includes(key))) errors.push('Unknown permission');
    if (Object.keys(actions).some((key) => !ACTION_KEYS.includes(key))) errors.push('Unknown action');
    for (const key of PERMISSION_AREAS) {
      if (levels[key] != null && !LEVELS.includes(levels[key])) errors.push('Permission must be none, view, or edit');
    }
    for (const key of ACTION_KEYS) {
      if (actions[key] != null && typeof actions[key] !== 'boolean') errors.push('Action grants must be true or false');
    }
    return errors;
  }

  function validateRoleCatalog(catalog, options) {
    const errors = [];
    if (!catalog || typeof catalog !== 'object' || !catalog.roles || typeof catalog.roles !== 'object' || Array.isArray(catalog.roles)) {
      return { ok: false, errors: ['Role catalog is missing'], catalog: null };
    }
    const ids = Object.keys(catalog.roles);
    if (ids.length > MAX_CATALOG_ROLES) errors.push('Too many roles');
    if (ids.includes(ADMINISTRATOR_ROLE_ID)) errors.push('Administrator is permanent and is not stored as a configurable role');
    for (const id of ids) {
      const role = catalog.roles[id];
      if (!role || role.id !== id) errors.push('Role id ' + id + ' does not match its record');
      errors.push(...validateRoleRecord(role));
    }
    // The administrator list is not part of the role catalog. It lives in
    // adminRegistry/app, which security rules tie to every administrator change.
    const normalized = {
      roles: {},
      revision: Number(catalog.revision) || 1
    };
    for (const id of ids) {
      const role = catalog.roles[id];
      normalized.roles[id] = {
        id,
        name: String(role.name || '').trim(),
        predefined: role.predefined === true,
        preset: typeof role.preset === 'string' ? role.preset : '',
        permissions: permissionLevels(role.permissions),
        actions: permissionActions(role.actions)
      };
    }
    return { ok: errors.length === 0, errors, catalog: errors.length ? null : normalized };
  }

  // The stored permission index is the one authoritative copy of who may view
  // or edit each area. Security rules read it, and this function derives every
  // role's displayed permissions from it, so the screen cannot disagree with
  // the database. A role-level permissions field in a stored document is
  // legacy: it is ignored when an index exists and only used to initialize
  // a catalog that has no index yet.
  function indexShapeValid(index) {
    if (!index || typeof index !== 'object' || Array.isArray(index)) return false;
    const keys = permissionIndexKeys();
    if (Object.keys(index).length !== keys.length) return false;
    return keys.every((key) => Array.isArray(index[key]) && index[key].every((id) => typeof id === 'string'));
  }

  function permissionIndexKeys() {
    const keys = [];
    for (const area of PERMISSION_AREAS) keys.push(area + 'View', area + 'Edit');
    return keys;
  }

  function permissionsFromIndex(index, roleId) {
    const levels = {};
    for (const area of PERMISSION_AREAS) {
      if (index[area + 'Edit'].includes(roleId)) levels[area] = 'edit';
      else if (index[area + 'View'].includes(roleId)) levels[area] = 'view';
      else levels[area] = 'none';
    }
    return levels;
  }

  // Differences between role-level permissions and the stored index. Used by
  // the migration report and tests. The index is what rules enforce.
  function permissionDrift(raw) {
    const drift = [];
    if (!raw || !indexShapeValid(raw.index)) return drift;
    for (const [id, role] of Object.entries(raw.roles || {})) {
      if (!role || !role.permissions) continue;
      const enforced = permissionsFromIndex(raw.index, id);
      const shown = permissionLevels(role.permissions);
      for (const area of PERMISSION_AREAS) {
        if (enforced[area] !== shown[area]) drift.push({ roleId: id, area, enforced: enforced[area], stored: shown[area] });
      }
    }
    return drift;
  }

  function normalizeRoleCatalog(raw) {
    if (!raw || typeof raw !== 'object' || !raw.roles || typeof raw.roles !== 'object' || Array.isArray(raw.roles)) return null;
    const hasIndex = indexShapeValid(raw.index);
    let source = raw;
    if (hasIndex) {
      source = Object.assign({}, raw, { roles: {} });
      for (const [id, role] of Object.entries(raw.roles)) {
        source.roles[id] = Object.assign({}, role, { permissions: permissionsFromIndex(raw.index, id) });
      }
    }
    const check = validateRoleCatalog(source);
    if (!check.ok) return null;
    check.catalog.indexInitialized = hasIndex;
    return check.catalog;
  }

  // The document written to roleCatalog/app. Role records carry names and
  // import/export actions. Permissions are stored only in the index.
  function serializeRoleCatalog(catalog) {
    const roles = {};
    for (const [id, role] of Object.entries((catalog && catalog.roles) || {})) {
      roles[id] = {
        id,
        name: String(role.name || '').trim(),
        predefined: role.predefined === true,
        preset: typeof role.preset === 'string' ? role.preset : '',
        actions: permissionActions(role.actions)
      };
    }
    return { roles, index: permissionIndex(catalog) };
  }

  // Security rules cannot loop over roles within their expression budget, so
  // the catalog stores, per area, the role ids that grant view and edit.
  function permissionIndex(catalog) {
    const index = {};
    const roles = Object.values((catalog && catalog.roles) || {}).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (const area of PERMISSION_AREAS) {
      index[area + 'View'] = roles.filter((role) => levelRank(role.permissions && role.permissions[area]) >= levelRank('view')).map((role) => role.id);
      index[area + 'Edit'] = roles.filter((role) => levelRank(role.permissions && role.permissions[area]) >= levelRank('edit')).map((role) => role.id);
    }
    return index;
  }

  function permissionIndexMatches(catalog, index) {
    return deepEqual(permissionIndex(catalog), index || {});
  }

  function nextRoleId(preferred) {
    if (preferred && validRoleId(preferred)) return preferred;
    return 'role_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36);
  }

  function withRole(catalog, role) {
    const next = clone(catalog);
    next.roles[role.id] = role;
    return validateRoleCatalog(next);
  }

  function createCustomRole(catalog, name, id) {
    const roleId = nextRoleId(id);
    return withRole(catalog, {
      id: roleId,
      name: String(name || 'New role').trim() || 'New role',
      predefined: false,
      preset: '',
      permissions: permissionLevels({}),
      actions: permissionActions({})
    });
  }

  function renameRole(catalog, roleId, name) {
    const role = roleById(catalog, roleId);
    if (!role) return { ok: false, errors: ['Role not found'], catalog: null };
    const next = clone(role);
    next.name = String(name || '').trim();
    return withRole(catalog, next);
  }

  function duplicateRole(catalog, roleId, id) {
    const role = roleById(catalog, roleId);
    if (!role) return { ok: false, errors: ['Role not found'], catalog: null };
    const copy = clone(role);
    copy.id = nextRoleId(id);
    copy.name = ('Copy of ' + role.name).slice(0, 80);
    copy.predefined = false;
    copy.preset = '';
    return withRole(catalog, copy);
  }

  function configureRole(catalog, roleId, permissions, actions) {
    const role = roleById(catalog, roleId);
    if (!role) return { ok: false, errors: ['Role not found'], catalog: null };
    const next = clone(role);
    next.permissions = permissions || {};
    next.actions = actions || {};
    return withRole(catalog, next);
  }

  function resetPredefinedRole(catalog, roleId) {
    const role = roleById(catalog, roleId);
    const template = PRESET_ROLES.find((item) => item.id === (role && role.preset));
    if (!role || !role.predefined || !template) return { ok: false, errors: ['Only a predefined role can be reset'], catalog: null };
    const next = clone(role);
    next.permissions = clone(template.permissions);
    next.actions = clone(template.actions);
    return withRole(catalog, next);
  }

  function usersWithRole(users, roleId) {
    return (users || []).filter((person) => person && Array.isArray(person.roles) && person.roles.includes(roleId));
  }

  function approvedAdministrators(users) {
    return (users || []).filter((person) => person && person.status === 'approved' && Array.isArray(person.roles) && person.roles.includes(ADMINISTRATOR_ROLE_ID));
  }

  function reviewAdminChange(users, uid, status, roles) {
    const nextUsers = (users || []).map((person) => person.uid === uid ? Object.assign({}, person, { status, roles }) : person);
    if (approvedAdministrators(nextUsers).length < 1) {
      return { ok: false, error: 'The last administrator cannot be removed or disabled.' };
    }
    return { ok: true, administratorUids: approvedAdministrators(nextUsers).map((person) => person.uid) };
  }

  /**
   * Whether an administrator may delete another person's users/{uid} profile.
   * The Firebase Authentication account is not deleted. Signing in again creates
   * a new pending profile through ensureProfile.
   */
  function reviewUserRemoval(users, uid, actorUid) {
    const targetUid = String(uid || '');
    if (!targetUid) return { ok: false, error: 'Choose an account to remove.' };
    if (actorUid && targetUid === String(actorUid)) {
      return { ok: false, error: 'You cannot remove your own account. Ask another administrator.' };
    }
    const people = Array.isArray(users) ? users : [];
    const person = people.find((row) => row && row.uid === targetUid);
    if (!person) return { ok: false, error: 'That account is not in the Authorized users list.' };
    const nextUsers = people.filter((row) => row && row.uid !== targetUid);
    if (approvedAdministrators(nextUsers).length < 1) {
      return { ok: false, error: 'The last administrator cannot be removed.' };
    }
    return {
      ok: true,
      person,
      wasAdministrator: isApprovedAdminPerson(person),
      createsPendingOnReturn: true
    };
  }

  function userRemovalAuditEntry(actorUid, before, revision, now) {
    const person = before || {};
    return {
      id: userAuditId(person.uid, revision),
      actorUid,
      action: 'users.remove',
      at: now,
      area: 'users',
      details: {
        targetUid: person.uid,
        before: accessSummary(person),
        after: null,
        authAccountDeleted: false,
        createsPendingOnReturn: true
      }
    };
  }

  function userRemovalConfirmMessage(person) {
    const name = String((person && (person.displayName || person.email || person.uid)) || 'this person');
    const email = person && person.email ? String(person.email) : '';
    const who = email && email !== name ? (name + ' (' + email + ')') : name;
    return 'Remove ' + who + ' from Authorized users?\n\n'
      + 'This removes their app access profile from the church database and from the Authorized users list.\n'
      + 'Church membership records, services, attendance, and historical audit records are kept.\n'
      + 'Their Google / Firebase Authentication account is not deleted.\n\n'
      + 'If they sign in again later, a new pending profile is created. They cannot open church records until an administrator approves them and assigns permissions.\n\n'
      + 'Continue only if you intend to remove this person\'s access.';
  }

  function isApprovedAdminPerson(person) {
    return !!(person && person.status === 'approved' && Array.isArray(person.roles) && person.roles.includes(ADMINISTRATOR_ROLE_ID));
  }

  /**
   * The administrator registry (adminRegistry/app) lists every approved
   * administrator. Security rules require any change that adds or removes an
   * approved administrator to change the registry by exactly that account, in
   * the same commit, and never to empty it. Two administrators who each
   * remove the other therefore cannot both succeed: the second commit sees a
   * registry that no longer matches what it read.
   */
  function planAdminRegistryChange(registryUids, uid, before, after) {
    const uids = Array.isArray(registryUids) ? registryUids.slice() : [];
    const was = isApprovedAdminPerson(before);
    const will = isApprovedAdminPerson(after);
    if (was === will) return { ok: true, change: null, uids };
    if (will) {
      if (uids.includes(uid)) return { ok: false, error: 'The administrator list already names this account. Repair the administrator list.' };
      if (uids.length + 1 > MAX_ADMINISTRATORS) return { ok: false, error: 'At most ' + MAX_ADMINISTRATORS + ' administrators are supported.' };
      return { ok: true, change: { uid, op: 'add' }, uids: uids.concat([uid]) };
    }
    if (!uids.includes(uid)) return { ok: false, error: 'The administrator list does not name this account. Repair the administrator list first.' };
    const next = uids.filter((item) => item !== uid);
    if (next.length < 1) return { ok: false, error: 'The last administrator cannot be removed or disabled.' };
    return { ok: true, change: { uid, op: 'remove' }, uids: next };
  }

  function adminRegistryDrift(registryUids, users) {
    const listed = new Set(Array.isArray(registryUids) ? registryUids : []);
    const actual = new Set(approvedAdministrators(users).map((person) => person.uid));
    return {
      missing: [...actual].filter((uid) => !listed.has(uid)).sort(),
      extra: [...listed].filter((uid) => !actual.has(uid)).sort()
    };
  }

  function userAuditId(uid, revision) { return 'user_' + uid + '_r' + revision; }
  function catalogAuditId(revision) { return 'roles_r' + revision; }
  function registryAuditId(revision) { return 'adminRegistry_r' + revision; }

  function accessSummary(person) {
    return { status: person && person.status ? person.status : 'pending', roles: person && Array.isArray(person.roles) ? person.roles.slice() : [] };
  }

  // Every administrator change writes one of these in the same commit. Rules
  // refuse the change without it, so a change cannot happen unrecorded.
  function userAuditEntry(actorUid, uid, before, after, revision, now) {
    return {
      id: userAuditId(uid, revision),
      actorUid,
      action: 'users.update',
      at: now,
      area: 'users',
      details: { targetUid: uid, before: accessSummary(before), after: accessSummary(after) }
    };
  }

  function registryAuditEntry(actorUid, registry, revision, now) {
    return {
      id: registryAuditId(revision),
      actorUid,
      action: registry.change ? 'adminRegistry.' + registry.change.op : 'adminRegistry.init',
      at: now,
      area: 'adminRegistry',
      details: { change: registry.change || null, uids: registry.uids.slice() }
    };
  }

  function planRoleRemoval(catalog, users, roleId, decisions) {
    const errors = [];
    if (roleId === ADMINISTRATOR_ROLE_ID || !roleById(catalog, roleId)) errors.push('That role cannot be removed');
    const affected = usersWithRole(users, roleId);
    const userWrites = [];
    const nextUsers = (users || []).map((person) => Object.assign({}, person, { roles: (person.roles || []).slice() }));
    for (const person of affected) {
      const decision = decisions && decisions[person.uid];
      if (!decision || (decision.mode !== 'remove' && decision.mode !== 'reassign')) {
        errors.push((person.displayName || person.email || person.uid) + ' needs reassignment or removal');
        continue;
      }
      let roles;
      if (decision.mode === 'remove') roles = (person.roles || []).filter((id) => id !== roleId);
      else roles = Array.isArray(decision.roles) ? decision.roles.slice() : [];
      if ((person.roles || []).includes(ADMINISTRATOR_ROLE_ID) && !roles.includes(ADMINISTRATOR_ROLE_ID)) roles.unshift(ADMINISTRATOR_ROLE_ID);
      if (roles.includes(roleId)) errors.push('Reassignment still includes the removed role');
      if (roles.length > MAX_ROLES_PER_USER) errors.push('A person can have at most ' + MAX_ROLES_PER_USER + ' roles');
      const unknown = roles.filter((id) => id !== ADMINISTRATOR_ROLE_ID && !roleById(catalog, id));
      if (unknown.length) errors.push('Reassignment uses a role that does not exist');
      userWrites.push({ uid: person.uid, roles });
      const target = nextUsers.find((item) => item.uid === person.uid);
      if (target) target.roles = roles;
    }
    if (approvedAdministrators(nextUsers).length < 1) errors.push('The last administrator cannot be removed or disabled.');
    const nextCatalog = clone(catalog);
    if (nextCatalog.roles) delete nextCatalog.roles[roleId];
    const checked = errors.length ? { ok: false, errors, catalog: null } : validateRoleCatalog(nextCatalog);
    return {
      ok: checked.ok === true && errors.length === 0,
      errors: errors.concat(checked.errors || []),
      nextCatalog: checked.catalog,
      userWrites,
      affected: affected.map((person) => ({
        uid: person.uid,
        email: person.email || '',
        displayName: person.displayName || '',
        roles: (person.roles || []).slice()
      })),
      audit: {
        action: 'roles.remove',
        roleId,
        affectedUids: affected.map((person) => person.uid),
        decisions: decisions || {}
      }
    };
  }

  function roleAuditEntry(actorUid, action, details, now, id) {
    const entry = {
      actorUid,
      action,
      at: now,
      area: 'roles',
      details: details || {}
    };
    if (id) entry.id = id;
    return entry;
  }

  const META_KEYS = new Set([
    'revision', 'createdBy', 'updatedBy', 'archived', 'archivedAt', 'archivedBy'
  ]);

  const VOLATILE_META = new Set([
    'dirty', 'lastSavedAt', 'lastOpenedAt', 'openedFileLastModified', 'loadedDataSavedAt',
    // Export labelling is file metadata. It is never stored as a church record.
    'export'
  ]);

  const NESTED_OBJECTS = new Set(['corporateVoting', 'memberColumns', 'voterReportColumns', 'meta']);

  const SPARK_DAILY = { reads: 50000, writes: 20000, deletes: 20000 };

  const FIRESTORE_REGION = 'northamerica-northeast2';
  const FIRESTORE_REGION_LABEL = 'Toronto (northamerica-northeast2)';
  const FIRESTORE_REGION_FALLBACK = 'northamerica-northeast1';

  function clone(value) {
    if (value == null) return value;
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeForCompare(value) {
    if (Array.isArray(value)) return value.map(normalizeForCompare);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value).sort()) {
        if (value[key] === undefined) continue;
        out[key] = normalizeForCompare(value[key]);
      }
      return out;
    }
    return value;
  }

  function deepEqual(a, b) {
    return JSON.stringify(normalizeForCompare(a)) === JSON.stringify(normalizeForCompare(b));
  }

  function attendanceDocId(serviceId, memberId) {
    return 'entry__' + serviceId + '__' + memberId;
  }

  function attendanceMarkerId(serviceId) {
    return 'record__' + serviceId;
  }

  function familyMemberDocId(familyId, memberId) {
    return familyId + '__' + memberId;
  }

  function isSafeDocId(id) {
    const s = String(id || '');
    return s.length > 0 && s.length <= 700 && !s.includes('/') && !s.includes('__proto__');
  }

  // A complete administrative backup is the only file that may be imported as
  // official data. A restricted export holds only what the exporting role can
  // read, is labelled in both its name and its meta.export block, and is
  // refused by analyzeImport.
  const EXPORT_COLLECTIONS = ['members', 'memberVoting', 'families', 'familyMembers', 'services', 'attendance', 'boardMinutes', 'settings'];

  function exportScopeFor(user) {
    return isAdmin(user) ? 'complete' : 'restricted';
  }

  function exportDescriptor(user, catalog, build, now) {
    const scope = exportScopeFor(user);
    const omitted = scope === 'complete' ? [] : EXPORT_COLLECTIONS.filter((name) => !canRead(user, name, catalog));
    return {
      scope,
      exportedAt: now,
      exportedBy: (user && user.uid) || '',
      build: build || '',
      omittedCollections: omitted,
      note: scope === 'complete'
        ? 'Complete administrative backup of church records. User accounts, roles, and audit logs are managed separately.'
        : 'Restricted export. It holds only the records this role may read and is not a backup. It cannot be imported as official data.'
    };
  }

  function stampExport(state, descriptor) {
    const copy = clone(state) || emptyShell();
    copy.meta = Object.assign({}, copy.meta || {}, { export: descriptor });
    return copy;
  }

  function torontoStamp(when) {
    const parts = {};
    for (const p of new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Toronto',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(when)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const hour = parts.hour === '24' ? '00' : parts.hour;
    return parts.year + '-' + parts.month + '-' + parts.day + '_' + hour + parts.minute + parts.second;
  }

  function restrictedExportFilename(date) {
    return 'church-recorder-restricted-export-' + torontoStamp(date instanceof Date ? date : new Date()) + '.json';
  }

  function backupFilename(date) {
    return 'church-recorder-backup-' + torontoStamp(date instanceof Date ? date : new Date()) + '.json';
  }

  function emptyShell() {
    return {
      version: 1,
      serviceTypes: [],
      memberStatuses: ['Active', 'Inactive', 'Lost'],
      membershipCategories: ['Member', 'True Seeker', 'Visiting Member'],
      categories: [],
      groups: ['Choir', 'Youth', 'Women', 'Men', 'Ushers'],
      families: [],
      familyMembers: [],
      meta: {},
      memberColumns: {
        name: true, phone: true, email: true, status: true, group: true,
        family: true, attendance: true, joined: true, address: true
      },
      voterReportColumns: {
        status: true, membershipCategory: true, group: true,
        attendance: true, checks: true, eligibility: true, period: true
      },
      boardMinutes: [],
      services: [],
      members: []
    };
  }

  function stripVolatileMeta(meta) {
    const out = {};
    for (const [key, value] of Object.entries(meta || {})) {
      if (!VOLATILE_META.has(key)) out[key] = value;
    }
    return out;
  }

  function domainCopy(doc) {
    const copy = clone(doc) || {};
    for (const key of META_KEYS) delete copy[key];
    return copy;
  }

  function flattenDoc(doc) {
    const src = domainCopy(doc);
    const out = {};
    for (const [key, value] of Object.entries(src)) {
      if (value && typeof value === 'object' && !Array.isArray(value) && NESTED_OBJECTS.has(key)) {
        for (const [child, childValue] of Object.entries(value)) {
          out[key + '.' + child] = childValue;
        }
      } else {
        out[key] = value;
      }
    }
    return out;
  }

  const SOFT_META = new Set(['createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'revision']);

  function changedFields(before, after) {
    const a = flattenDoc(before || {});
    const b = flattenDoc(after || {});
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const patch = {};
    for (const key of keys) {
      if (SOFT_META.has(key) && (a[key] == null || b[key] == null)) continue;
      if (!deepEqual(a[key], b[key])) patch[key] = b[key];
    }
    return patch;
  }

  function applyFieldPatch(target, flatPatch) {
    const next = clone(target) || {};
    for (const [path, value] of Object.entries(flatPatch || {})) {
      const dot = path.indexOf('.');
      if (dot === -1) {
        next[path] = clone(value);
      } else {
        const parent = path.slice(0, dot);
        const child = path.slice(dot + 1);
        const current = (next[parent] && typeof next[parent] === 'object') ? next[parent] : {};
        next[parent] = { ...current, [child]: clone(value) };
      }
    }
    return next;
  }

  /**
   * Overlay only the fields the user changed (submitted vs the baseline they started from)
   * onto the latest record, which may already include another person's updates.
   */
  function overlayChanges(latest, baseline, submitted) {
    const patch = changedFields(baseline || {}, submitted || {});
    return applyFieldPatch(latest || submitted || {}, patch);
  }

  /**
   * Apply checkbox changes to the service currently in state.
   * A snapshot can replace the object captured when the editor opened.
   */
  function applyAttendanceEdit(state, serviceId, input) {
    const current = findById(state && state.services, serviceId);
    if (!current) return null;
    const opts = input || {};
    const checkedIds = opts.checkedIds || [];
    current.attendedBy = opts.official
      ? mergeAttendanceToggle({
        baselineIds: opts.baselineIds || [],
        checkedIds,
        latestIds: opts.latestIds || []
      })
      : checkedIds.slice();
    current.attendance = current.attendedBy.length;
    current.attendanceRecordedAt = opts.recordedAt || new Date().toISOString();
    return current;
  }

  function mergeAttendanceToggle({ baselineIds, checkedIds, latestIds }) {
    const baseline = new Set(baselineIds || []);
    const checked = new Set(checkedIds || []);
    const latest = new Set(latestIds || []);
    const next = new Set(latest);
    const ids = new Set([...baseline, ...checked, ...latest]);
    for (const id of ids) {
      const baseOn = baseline.has(id);
      const userOn = checked.has(id);
      if (baseOn !== userOn) {
        if (userOn) next.add(id);
        else next.delete(id);
      }
    }
    return [...next].sort();
  }

  /**
   * While the attendance editor is open, mirror remote presence onto boxes
   * the operator has not touched. Local toggles and the roster order stay put.
   */
  function syncAttendanceEditor(input) {
    const opts = input || {};
    const baseline = new Set(opts.baselineIds || []);
    const checked = new Set(opts.checkedIds || []);
    const latest = new Set(opts.latestIds || []);
    const nextChecked = new Set(checked);
    const nextBaseline = new Set(baseline);
    const ids = new Set([...baseline, ...checked, ...latest]);
    for (const id of ids) {
      const baseOn = baseline.has(id);
      const userOn = checked.has(id);
      if (baseOn !== userOn) continue;
      const remoteOn = latest.has(id);
      if (baseOn === remoteOn) continue;
      if (remoteOn) {
        nextChecked.add(id);
        nextBaseline.add(id);
      } else {
        nextChecked.delete(id);
        nextBaseline.delete(id);
      }
    }
    return {
      checkedIds: [...nextChecked].sort(),
      baselineIds: [...nextBaseline].sort()
    };
  }

  function findById(list, id) {
    return (list || []).find((item) => item && item.id === id) || null;
  }

  function indexById(list) {
    const out = {};
    for (const item of list || []) {
      if (item && item.id) out[item.id] = item;
    }
    return out;
  }

  function projectState(state) {
    const src = state || emptyShell();
    const members = {};
    const families = {};
    const familyMembers = {};
    const services = {};
    const attendance = {};
    const boardMinutes = {};

    const memberVoting = {};
    for (const member of src.members || []) {
      if (!member || !member.id) continue;
      const copy = domainCopy(member);
      if (copy.corporateVoting && typeof copy.corporateVoting === 'object' && !Array.isArray(copy.corporateVoting)) {
        memberVoting[member.id] = { id: member.id, memberId: member.id, corporateVoting: clone(copy.corporateVoting) };
      }
      delete copy.corporateVoting;
      members[member.id] = copy;
    }
    for (const family of src.families || []) {
      if (!family || !family.id) continue;
      families[family.id] = domainCopy(family);
    }
    for (const link of src.familyMembers || []) {
      if (!link || !link.familyId || !link.memberId) continue;
      const id = familyMemberDocId(link.familyId, link.memberId);
      familyMembers[id] = {
        ...domainCopy(link),
        id,
        active: link.active !== false
      };
    }
    for (const service of src.services || []) {
      if (!service || !service.id) continue;
      const copy = domainCopy(service);
      const attended = Array.isArray(copy.attendedBy) ? copy.attendedBy.filter(Boolean) : [];
      const recordedAt = copy.attendanceRecordedAt || '';
      delete copy.attendedBy;
      delete copy.attendance;
      delete copy.attendanceRecordedAt;
      services[service.id] = copy;
      if (recordedAt || attended.length) {
        attendance[attendanceMarkerId(service.id)] = {
          id: attendanceMarkerId(service.id),
          kind: 'marker',
          serviceId: service.id,
          serviceDate: copy.date || '',
          recordedAt: recordedAt || ''
        };
      }
      for (const memberId of attended) {
        const id = attendanceDocId(service.id, memberId);
        attendance[id] = {
          id,
          kind: 'entry',
          serviceId: service.id,
          memberId,
          serviceDate: copy.date || '',
          present: true
        };
      }
    }
    for (const minute of src.boardMinutes || []) {
      if (!minute || !minute.id) continue;
      boardMinutes[minute.id] = domainCopy(minute);
    }

    const settings = {
      serviceTypes: clone(src.serviceTypes || []),
      memberStatuses: clone(src.memberStatuses || []),
      membershipCategories: clone(src.membershipCategories || []),
      categories: clone(src.categories || []),
      groups: clone(src.groups || []),
      memberColumns: clone(src.memberColumns || {}),
      voterReportColumns: clone(src.voterReportColumns || {}),
      meta: stripVolatileMeta(src.meta)
    };

    return { members, memberVoting, families, familyMembers, services, attendance, boardMinutes, settings };
  }

  function assembleState(projected, shell) {
    const base = clone(shell || emptyShell());
    const proj = projected || projectState(emptyShell());
    const settings = proj.settings || {};
    base.version = 1;
    base.serviceTypes = clone(settings.serviceTypes || []);
    base.memberStatuses = clone(settings.memberStatuses || base.memberStatuses);
    base.membershipCategories = clone(settings.membershipCategories || base.membershipCategories);
    base.categories = clone(settings.categories || []);
    base.groups = clone(settings.groups || base.groups);
    if (settings.memberColumns && typeof settings.memberColumns === 'object') {
      base.memberColumns = clone(settings.memberColumns);
    }
    if (settings.voterReportColumns && typeof settings.voterReportColumns === 'object') {
      base.voterReportColumns = clone(settings.voterReportColumns);
    }
    base.meta = stripVolatileMeta(settings.meta || {});

    const voting = proj.memberVoting || {};
    base.members = Object.values(proj.members || {})
      .filter((member) => member && !member.archived)
      .map((member) => {
        const copy = domainCopy(member);
        delete copy.corporateVoting;
        const record = voting[member.id];
        if (record && !record.archived && record.corporateVoting && typeof record.corporateVoting === 'object') {
          copy.corporateVoting = clone(record.corporateVoting);
        }
        return copy;
      })
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));

    const activeMemberIds = new Set(base.members.map((member) => member.id));

    base.families = Object.values(proj.families || {})
      .filter((family) => family && !family.archived)
      .map((family) => domainCopy(family))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));

    base.familyMembers = Object.values(proj.familyMembers || {})
      .filter((link) => link && link.active !== false && !link.archived && activeMemberIds.has(link.memberId))
      .map((link) => {
        const copy = domainCopy(link);
        delete copy.active;
        return copy;
      })
      .sort((a, b) => (a.familyId + a.memberId).localeCompare(b.familyId + b.memberId));

    base.services = Object.values(proj.services || {})
      .filter((service) => service && !service.archived)
      .map((service) => {
        const copy = domainCopy(service);
        const entries = Object.values(proj.attendance || {}).filter((row) =>
          row && row.kind === 'entry' && row.serviceId === service.id && row.present && activeMemberIds.has(row.memberId)
        );
        copy.attendedBy = entries.map((row) => row.memberId).sort();
        copy.attendance = copy.attendedBy.length;
        const marker = (proj.attendance || {})[attendanceMarkerId(service.id)];
        if (marker || entries.length) {
          copy.attendanceRecordedAt = marker && marker.recordedAt ? marker.recordedAt : (copy.attendanceRecordedAt || '');
        }
        return copy;
      })
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));

    base.boardMinutes = Object.values(proj.boardMinutes || {})
      .filter((minute) => minute && !minute.archived)
      .map((minute) => domainCopy(minute))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));

    return base;
  }

  function toOfficialJson(state) {
    const assembled = assembleState(projectState(state), state);
    assembled.meta = stripVolatileMeta(assembled.meta);
    return assembled;
  }

  function revisionKey(collection, id) {
    return collection + '/' + id;
  }

  function pushOp(ops, op) {
    ops.push(op);
  }

  function diffEntityMap(ops, collection, beforeMap, afterMap, revisions, removalType) {
    const ids = new Set([...Object.keys(beforeMap || {}), ...Object.keys(afterMap || {})]);
    for (const id of ids) {
      const before = beforeMap[id];
      const after = afterMap[id];
      const rev = revisions[revisionKey(collection, id)];
      if (!before && after) {
        pushOp(ops, {
          type: 'create',
          collection,
          id,
          full: clone(after),
          fields: flattenDoc(after),
          base: {},
          baseRevision: 0
        });
      } else if (before && !after) {
        pushOp(ops, {
          type: removalType,
          collection,
          id,
          full: { ...domainCopy(before), active: false, archived: true },
          fields: { archived: true },
          base: { archived: false },
          baseRevision: rev || before.revision || 0
        });
      } else if (before && after && !deepEqual(flattenDoc(before), flattenDoc(after))) {
        const fields = changedFields(before, after);
        if (!Object.keys(fields).length) continue;
        const base = {};
        const flatBefore = flattenDoc(before);
        for (const key of Object.keys(fields)) base[key] = flatBefore[key];
        pushOp(ops, {
          type: 'patch',
          collection,
          id,
          full: clone(after),
          fields,
          base,
          baseRevision: rev || before.revision || 0
        });
      }
    }
  }

  /**
   * An edit session remembers the record as it was when the form opened.
   * A later snapshot must not replace that original, or a same-field save
   * looks like a normal edit of the other person's value.
   */
  function applyEditOrigins(ops, sessions) {
    const byKey = {};
    for (const session of sessions || []) {
      if (!session || !session.collection || session.id == null) continue;
      byKey[revisionKey(session.collection, session.id)] = session;
    }
    for (const op of ops || []) {
      if (!op || op.type === 'create' || op.type === 'archive') continue;
      const session = byKey[revisionKey(op.collection, op.id)];
      if (!session) continue;
      const flat = flattenDoc(session.baseline || {});
      const base = {};
      for (const field of Object.keys(op.fields || {})) {
        base[field] = Object.prototype.hasOwnProperty.call(flat, field) ? flat[field] : undefined;
      }
      op.base = base;
      op.baseRevision = Number(session.baseRevision || 0);
    }
    return ops;
  }

  function planWrites(beforeState, afterState, revisions, editSessions) {
    const before = projectState(beforeState || emptyShell());
    const after = projectState(afterState || emptyShell());
    const revs = revisions || {};
    const ops = [];

    diffEntityMap(ops, 'members', before.members, after.members, revs, 'archive');
    diffEntityMap(ops, 'memberVoting', before.memberVoting, after.memberVoting, revs, 'archive');
    diffEntityMap(ops, 'families', before.families, after.families, revs, 'archive');
    diffEntityMap(ops, 'services', before.services, after.services, revs, 'archive');
    diffEntityMap(ops, 'boardMinutes', before.boardMinutes, after.boardMinutes, revs, 'archive');

    const beforeLinks = before.familyMembers;
    const afterLinks = after.familyMembers;
    const linkIds = new Set([...Object.keys(beforeLinks), ...Object.keys(afterLinks)]);
    for (const id of linkIds) {
      const prev = beforeLinks[id];
      const next = afterLinks[id];
      const rev = revs[revisionKey('familyMembers', id)] || 0;
      if (!prev && next) {
        pushOp(ops, {
          type: 'create',
          collection: 'familyMembers',
          id,
          full: clone(next),
          fields: flattenDoc(next),
          base: {},
          baseRevision: 0
        });
      } else if (prev && !next) {
        pushOp(ops, {
          type: 'upsert',
          collection: 'familyMembers',
          id,
          full: { ...domainCopy(prev), id, active: false, endedAt: prev.endedAt || '' },
          fields: { active: false },
          base: { active: true },
          baseRevision: rev || prev.revision || 0
        });
      } else if (prev && next && !deepEqual(flattenDoc(prev), flattenDoc(next))) {
        const fields = changedFields(prev, next);
        if (!Object.keys(fields).length) continue;
        const base = {};
        const flatBefore = flattenDoc(prev);
        for (const key of Object.keys(fields)) base[key] = flatBefore[key];
        pushOp(ops, {
          type: 'patch',
          collection: 'familyMembers',
          id,
          full: clone(next),
          fields,
          base,
          baseRevision: rev || prev.revision || 0
        });
      }
    }

    const serviceIds = new Set([
      ...Object.keys(before.services),
      ...Object.keys(after.services)
    ]);
    for (const serviceId of serviceIds) {
      const prevService = (beforeState && (beforeState.services || []).find((s) => s && s.id === serviceId)) || null;
      const nextService = (afterState && (afterState.services || []).find((s) => s && s.id === serviceId)) || null;
      if (!nextService) continue;
      const prevSet = new Set((prevService && prevService.attendedBy) || []);
      const nextSet = new Set((nextService && nextService.attendedBy) || []);
      const memberIds = new Set([...prevSet, ...nextSet]);
      const dateChanged = String((prevService && prevService.date) || '') !== String(nextService.date || '');
      for (const memberId of memberIds) {
        const was = prevSet.has(memberId);
        const now = nextSet.has(memberId);
        if (was === now && !(now && dateChanged)) continue;
        const id = attendanceDocId(serviceId, memberId);
        pushOp(ops, {
          type: 'upsert',
          collection: 'attendance',
          id,
          full: {
            id,
            kind: 'entry',
            serviceId,
            memberId,
            serviceDate: nextService.date || '',
            present: now
          },
          fields: { present: now, serviceDate: nextService.date || '', kind: 'entry', serviceId, memberId },
          base: { present: was },
          baseRevision: revs[revisionKey('attendance', id)] || 0
        });
      }
      const prevRecorded = !!(prevService && (prevService.attendanceRecordedAt || (prevService.attendedBy || []).length));
      const nextRecorded = !!(nextService.attendanceRecordedAt || (nextService.attendedBy || []).length);
      if (!prevRecorded && nextRecorded) {
        const id = attendanceMarkerId(serviceId);
        pushOp(ops, {
          type: 'upsert',
          collection: 'attendance',
          id,
          full: {
            id,
            kind: 'marker',
            serviceId,
            serviceDate: nextService.date || '',
            recordedAt: nextService.attendanceRecordedAt || ''
          },
          fields: {
            kind: 'marker',
            serviceId,
            serviceDate: nextService.date || '',
            recordedAt: nextService.attendanceRecordedAt || ''
          },
          base: {},
          baseRevision: revs[revisionKey('attendance', id)] || 0
        });
      }
    }

    const beforeSettings = flattenDoc(before.settings);
    const afterSettings = flattenDoc(after.settings);
    if (!deepEqual(beforeSettings, afterSettings)) {
      const fields = {};
      const base = {};
      const keys = new Set([...Object.keys(beforeSettings), ...Object.keys(afterSettings)]);
      for (const key of keys) {
        if (SOFT_META.has(key) && (beforeSettings[key] == null || afterSettings[key] == null)) continue;
        if (!deepEqual(beforeSettings[key], afterSettings[key])) {
          fields[key] = afterSettings[key];
          base[key] = beforeSettings[key];
        }
      }
      if (!Object.keys(fields).length) {
        applyEditOrigins(ops, editSessions);
        return { ops };
      }
      const settingsRevision = revs[revisionKey('settings', SETTINGS_DOC_ID)] || 0;
      pushOp(ops, {
        type: settingsRevision ? 'patch' : 'create',
        collection: 'settings',
        id: SETTINGS_DOC_ID,
        full: clone(after.settings),
        fields,
        base,
        baseRevision: settingsRevision
      });
    }

    applyEditOrigins(ops, editSessions);
    return { ops };
  }

  function partitionOps(ops) {
    const list = ops || [];
    const hasFamily = list.some((op) => op.collection === 'families' || op.collection === 'familyMembers');
    const groups = [];
    const bundled = new Set();
    if (hasFamily) {
      const group = list.filter((op) =>
        op.collection === 'families' || op.collection === 'familyMembers' || op.collection === 'members' || op.collection === 'memberVoting'
      );
      if (group.length) {
        groups.push(group);
        for (const op of group) bundled.add(op);
      }
    }
    for (const op of list) {
      if (bundled.has(op)) continue;
      if (op.collection === 'members' || op.collection === 'memberVoting') {
        const pair = list.filter((other) => !bundled.has(other)
          && (other.collection === 'members' || other.collection === 'memberVoting')
          && String(other.id) === String(op.id));
        for (const other of pair) bundled.add(other);
        groups.push(pair);
        continue;
      }
      groups.push([op]);
    }
    return groups;
  }

  function hashString(text) {
    let h = 0x811c9dc5;
    const s = String(text);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function auditIdForOps(ops) {
    const body = (ops || []).map((op) => ({
      t: op.type,
      c: op.collection,
      id: op.id,
      f: op.fields || op.full || {}
    }));
    return 'a_' + hashString(JSON.stringify(normalizeForCompare(body)));
  }

  function serverDomain(doc) {
    if (!doc) return null;
    return flattenDoc(doc);
  }

  function projectionFromServerDocs(serverDocs) {
    const projected = {
      members: {},
      memberVoting: {},
      families: {},
      familyMembers: {},
      services: {},
      attendance: {},
      boardMinutes: {},
      settings: {}
    };
    for (const [key, doc] of Object.entries(serverDocs || {})) {
      if (!doc) continue;
      const slash = key.indexOf('/');
      if (slash < 1) continue;
      const collection = key.slice(0, slash);
      const id = key.slice(slash + 1);
      if (collection === 'settings') {
        projected.settings = domainCopy(doc);
      } else if (projected[collection]) {
        const copy = { ...domainCopy(doc), id: doc.id || id };
        if (collection === 'members') delete copy.corporateVoting;
        if (doc.archived) copy.archived = true;
        if (doc.active === false) copy.active = false;
        projected[collection][id] = copy;
      }
    }
    return projected;
  }

  function stateFromServerDocs(serverDocs, shell) {
    return assembleState(projectionFromServerDocs(serverDocs), shell);
  }

  function nestedWriteFromFlat(fields, server) {
    const dotted = {};
    const replacements = {};
    for (const [path, value] of Object.entries(fields || {})) {
      const dot = path.indexOf('.');
      if (dot === -1) {
        dotted[path] = value;
        continue;
      }
      const parent = path.slice(0, dot);
      const child = path.slice(dot + 1);
      if (!server || server[parent] == null || typeof server[parent] !== 'object') {
        replacements[parent] = { ...(replacements[parent] || {}), [child]: value };
      } else {
        dotted[path] = value;
      }
    }
    return { ...dotted, ...replacements };
  }

  function desiredFlat(op) {
    if (op.type === 'archive') return { archived: true };
    if (op.fields && Object.keys(op.fields).length) return op.fields;
    return flattenDoc(op.full || {});
  }

  /**
   * Decide writes against the server copies already read inside a transaction.
   * serverDocs keys are "collection/id". Missing docs are null.
   * The server map is not mutated.
   */
  function evaluateGroup(serverDocs, ops, ctx) {
    const context = ctx || {};
    const now = context.now || new Date().toISOString();
    const actorUid = context.actorUid || '';
    const grants = Array.isArray(context.grants) ? context.grants : [];
    const conflicts = [];
    const writes = [];

    for (const op of ops || []) {
      const key = revisionKey(op.collection, op.id);
      const server = serverDocs ? serverDocs[key] : null;
      const serverFlat = serverDomain(server);
      const desired = desiredFlat(op);
      const creating = !server && (op.type === 'create' || op.type === 'upsert' || op.collection === 'settings');

      if (creating) {
        if (op.type === 'upsert' && op.full && op.full.present === false) continue;
        if (op.type === 'upsert' && op.full && op.full.active === false) {
          writes.push({
            type: 'set',
            collection: op.collection,
            id: op.id,
            data: {
              ...clone(op.full),
              active: false,
              endedAt: op.full.endedAt || now,
              createdAt: (op.full && op.full.createdAt) || now,
              createdBy: actorUid,
              updatedAt: (op.full && op.full.updatedAt) || now,
              updatedBy: actorUid,
              revision: 1
            }
          });
          continue;
        }
        writes.push({
          type: 'set',
          collection: op.collection,
          id: op.id,
          data: {
            ...clone(op.full || {}),
            createdAt: (op.full && op.full.createdAt) || now,
            createdBy: actorUid,
            updatedAt: (op.full && op.full.updatedAt) || now,
            updatedBy: actorUid,
            revision: 1,
            archived: false,
            ...(op.collection === 'familyMembers' ? { active: (op.full || {}).active !== false } : {})
          }
        });
        continue;
      }

      if (server && op.type === 'create') {
        const proposedFlat = flattenDoc(op.full || {});
        const same = Object.keys(proposedFlat).every((field) => deepEqual(serverFlat[field], proposedFlat[field]));
        if (same) continue;
        if (op.collection !== 'settings') {
          conflicts.push({
            collection: op.collection,
            id: op.id,
            field: '*',
            label: op.collection + ' ' + op.id,
            original: null,
            current: domainCopy(server),
            proposed: op.full || desired
          });
          continue;
        }
      }

      if (!server) {
        if (op.type === 'archive') continue;
        if (op.type === 'upsert' && desired.present === false) continue;
        conflicts.push({
          collection: op.collection,
          id: op.id,
          field: '*',
          label: op.collection + ' ' + op.id,
          original: op.base || null,
          current: null,
          proposed: op.full || desired
        });
        continue;
      }

      if (server.archived && op.type === 'archive') continue;

      const serverRevision = Number(server.revision || 0);
      const patch = {};
      let blocked = false;

      if (op.type === 'archive') {
        if (server.archived) continue;
        patch.archived = true;
        patch.archivedAt = now;
        patch.archivedBy = actorUid;
      } else {
        // Compare original, the value just read in this transaction, and the
        // proposal. A matching revision is not enough: a snapshot can advance
        // the local revision before the second person saves.
        for (const [field, proposed] of Object.entries(desired)) {
          const current = serverFlat ? serverFlat[field] : undefined;
          const hasOriginal = !!(op.base && Object.prototype.hasOwnProperty.call(op.base, field));
          const original = hasOriginal ? op.base[field] : undefined;
          if (deepEqual(current, proposed)) continue;
          // A Keep-mine choice authorizes this field only while the database
          // still holds the value shown in the dialog, and only for that proposal.
          const granted = grants.some((grant) => grant
            && grant.collection === op.collection
            && String(grant.id) === String(op.id)
            && grant.field === field
            && deepEqual(grant.observed, current)
            && deepEqual(grant.proposed, proposed));
          if (granted || !hasOriginal || deepEqual(current, original)) {
            patch[field] = proposed;
          } else {
            blocked = true;
            conflicts.push({
              collection: op.collection,
              id: op.id,
              field,
              label: fieldLabel(field),
              original,
              current,
              proposed
            });
          }
        }
      }

      if (blocked) continue;
      if (!Object.keys(patch).length) continue;

      const data = nestedWriteFromFlat(patch, server);
      data.revision = serverRevision + 1;
      data.updatedAt = now;
      data.updatedBy = actorUid;
      writes.push({ type: 'update', collection: op.collection, id: op.id, data });
    }

    if (conflicts.length) {
      return { ok: false, conflicts, writes: [], revisions: {} };
    }

    const revisions = {};
    for (const write of writes) {
      revisions[revisionKey(write.collection, write.id)] = write.data.revision;
    }

    let audit = null;
    if (writes.length) {
      audit = {
        id: auditIdForOps(ops) + '_' + String(actorUid || 'anon').replace(/[^A-Za-z0-9]/g, '').slice(0, 28) + '_' + Date.parse(now).toString(36),
        actorUid,
        action: ops.map((op) => op.type + ':' + op.collection + '/' + op.id).join(', '),
        at: now,
        collections: [...new Set(ops.map((op) => op.collection))],
        docIds: ops.map((op) => op.id)
      };
    }

    return { ok: true, conflicts: [], writes, revisions, audit };
  }

  function fieldLabel(field) {
    const known = {
      phone: 'Phone',
      email: 'Email',
      firstName: 'First name',
      lastName: 'Last name',
      chineseName: 'Chinese name',
      status: 'Status',
      membershipCategory: 'Membership category',
      group: 'Group',
      familyId: 'Family',
      family: 'Family name',
      date: 'Service date',
      startTime: 'Start time',
      type: 'Service type',
      title: 'Theme / topic',
      minister: 'Speaker',
      notes: 'Notes',
      present: 'Attendance',
      street: 'Street',
      city: 'City',
      province: 'Province',
      postcode: 'Postcode',
      'corporateVoting.legalRegisterCurrent': 'Legal register current',
      'corporateVoting.boardAdmitted': 'Board admitted'
    };
    return known[field] || field;
  }

  function applyWriteToServer(serverDocs, write) {
    const key = revisionKey(write.collection, write.id);
    if (write.type === 'delete') {
      delete serverDocs[key];
      return;
    }
    if (write.type === 'set') {
      serverDocs[key] = clone(write.data);
      return;
    }
    const current = clone(serverDocs[key] || {});
    for (const [path, value] of Object.entries(write.data || {})) {
      const dot = path.indexOf('.');
      if (dot === -1) {
        current[path] = clone(value);
      } else {
        const parent = path.slice(0, dot);
        const child = path.slice(dot + 1);
        const obj = (current[parent] && typeof current[parent] === 'object') ? current[parent] : {};
        obj[child] = clone(value);
        current[parent] = obj;
      }
    }
    serverDocs[key] = current;
  }

  function applyResult(serverDocs, result) {
    for (const write of (result && result.writes) || []) applyWriteToServer(serverDocs, write);
    return serverDocs;
  }

  function isAdmin(user) {
    return !!(user && user.status === 'approved' && Array.isArray(user.roles) && user.roles.includes(ROLES.administrator));
  }

  function userIsApproved(user) {
    return !!(user && user.status === 'approved' && Array.isArray(user.roles));
  }

  function canRead(user, collection, catalog) {
    if (!user || !user.uid) return false;
    if (collection === 'self' || collection === 'roleCatalog') return collection === 'self' ? true : userIsApproved(user);
    if (collection === 'users' || collection === 'auditLogs' || collection === 'settings') return isAdmin(user);
    if (!userIsApproved(user)) return false;
    if (collection === 'members') return hasLevel(user, catalog, 'members', 'view');
    if (collection === 'memberVoting') return hasLevel(user, catalog, 'legalRecords', 'view');
    // Members and Families are separate permissions. Viewing members does not
    // open family records, and viewing families does not open member records.
    if (collection === 'families' || collection === 'familyMembers') return hasLevel(user, catalog, 'families', 'view');
    if (collection === 'services') return hasLevel(user, catalog, 'services', 'view');
    if (collection === 'attendance') return hasLevel(user, catalog, 'attendance', 'view');
    if (collection === 'boardMinutes') return hasLevel(user, catalog, 'boardMinutes', 'view');
    return false;
  }

  function canReadOwnProfile(user) {
    return !!(user && user.uid);
  }

  function canWrite(user, collection, catalog) {
    if (!userIsApproved(user)) return false;
    if (collection === 'auditLogs') return false;
    if (isAdmin(user)) return true;
    if (collection === 'users' || collection === 'settings' || collection === 'roleCatalog') return false;
    if (collection === 'members') return hasLevel(user, catalog, 'members', 'edit');
    if (collection === 'memberVoting') return hasLevel(user, catalog, 'legalRecords', 'edit');
    if (collection === 'families' || collection === 'familyMembers') return hasLevel(user, catalog, 'families', 'edit');
    if (collection === 'services') return hasLevel(user, catalog, 'services', 'edit');
    if (collection === 'attendance') return hasLevel(user, catalog, 'attendance', 'edit');
    if (collection === 'boardMinutes') return hasLevel(user, catalog, 'boardMinutes', 'edit');
    if (collection === 'migration') return hasAction(user, catalog, 'officialImport');
    return false;
  }

  function canAppendAudit(user) {
    return userIsApproved(user);
  }

  function isLegalField(field) {
    return field === 'corporateVoting' || String(field).startsWith('corporateVoting.');
  }

  // A member document carries two cached family fields. Changing them changes
  // a family relationship, so they follow the Families permission.
  const FAMILY_CACHE_FIELDS = ['familyId', 'family'];

  function isFamilyCacheField(field) {
    return FAMILY_CACHE_FIELDS.includes(field);
  }

  const SYSTEM_STAMP_FIELDS = ['id', 'revision', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy'];

  /**
   * Members and Families are enforced independently. Member data needs Members
   * edit. The two family cache fields on a member need Families edit, and a
   * Families editor may change those two fields alone without Members edit.
   * touchedFamily lists the family cache fields the write really changes.
   */
  function canWriteFields(user, collection, fields, catalog, touchedFamily) {
    if (collection === 'auditLogs') return canAppendAudit(user);
    const list = fields || [];
    if (collection === 'members') {
      if (list.some((field) => isLegalField(field))) return false;
      const familyFields = touchedFamily || list.filter((field) => isFamilyCacheField(field));
      const otherFields = list.filter((field) => !isFamilyCacheField(field) && !SYSTEM_STAMP_FIELDS.includes(field));
      if (familyFields.length && !hasLevel(user, catalog, 'families', 'edit')) return false;
      if (!otherFields.length && familyFields.length) return userIsApproved(user);
      return canWrite(user, collection, catalog);
    }
    return canWrite(user, collection, catalog);
  }

  function isBlankValue(value) {
    return value === null || value === undefined || value === '';
  }

  // Rendering fills blank voting defaults into members. A role that cannot
  // edit legal records must not send those defaults as voting writes.
  function dropBlankVotingOps(user, ops, catalog) {
    if (canWrite(user, 'memberVoting', catalog)) return (ops || []).slice();
    return (ops || []).filter((op) => {
      if (op.collection !== 'memberVoting' || op.type === 'archive') return true;
      return Object.entries(op.fields || {}).some(([field, value]) => field !== 'id' && field !== 'memberId' && !isBlankValue(value));
    });
  }

  // A new member with blank family fields does not touch any family.
  function familyFieldsTouched(op) {
    if (!op || op.collection !== 'members') return [];
    return Object.entries(op.fields || {})
      .filter(([field, value]) => isFamilyCacheField(field) && !((op.type === 'create' || op.type === 'upsert') && isBlankValue(value)))
      .map(([field]) => field);
  }

  function deniedOps(user, ops, catalog) {
    return (ops || []).filter((op) => !canWriteFields(user, op.collection, Object.keys(op.fields || {}), catalog, familyFieldsTouched(op)));
  }

  function blankUiAccess() {
    return {
      viewRecords: false,
      viewServices: false,
      viewMembers: false,
      viewFamilies: false,
      viewAttendance: false,
      viewReports: false,
      editMembers: false,
      editServices: false,
      editFamilies: false,
      recordAttendance: false,
      showSettings: false,
      legalRecords: false,
      legalEdit: false,
      backupExport: false,
      completeBackup: false,
      restrictedExport: false,
      memberExport: false,
      memberImport: false,
      eligibleExport: false,
      quickAdd: false,
      retrySave: false
    };
  }

  /**
   * What the signed-in person may see or operate. Multiple roles combine
   * through the role catalog. Administrators keep full access. Hiding a
   * control is not the security boundary.
   */
  function uiAccess(user, catalog) {
    if (!userIsApproved(user)) return blankUiAccess();
    const admin = isAdmin(user);
    const viewServices = hasLevel(user, catalog, 'services', 'view');
    const viewMembers = hasLevel(user, catalog, 'members', 'view');
    const viewFamilies = hasLevel(user, catalog, 'families', 'view');
    const viewAttendance = hasLevel(user, catalog, 'attendance', 'view');
    const viewReports = hasLevel(user, catalog, 'reports', 'view');
    const editMembers = hasLevel(user, catalog, 'members', 'edit');
    const editServices = hasLevel(user, catalog, 'services', 'edit');
    const editFamilies = hasLevel(user, catalog, 'families', 'edit');
    const recordAttendance = hasLevel(user, catalog, 'attendance', 'edit');
    const legalEdit = hasLevel(user, catalog, 'legalRecords', 'edit');
    const legalRecords = hasLevel(user, catalog, 'legalRecords', 'view');
    return {
      viewRecords: admin || viewServices || viewMembers || viewAttendance || viewReports,
      viewServices,
      viewMembers,
      viewFamilies,
      viewAttendance,
      viewReports,
      editMembers,
      editServices,
      editFamilies,
      recordAttendance,
      showSettings: admin,
      legalRecords,
      legalEdit,
      // Only an administrator may take a complete backup. The grantable
      // "backup export" action produces a restricted export of the records
      // that role can read, and the file says so.
      backupExport: hasAction(user, catalog, 'backupExport'),
      completeBackup: admin,
      restrictedExport: !admin && hasAction(user, catalog, 'backupExport'),
      memberExport: hasAction(user, catalog, 'memberExport'),
      memberImport: hasAction(user, catalog, 'memberImport'),
      eligibleExport: hasAction(user, catalog, 'eligibleExport'),
      quickAdd: editMembers || editServices,
      retrySave: admin || editMembers || editServices || recordAttendance || hasLevel(user, catalog, 'boardMinutes', 'edit') || hasLevel(user, catalog, 'families', 'edit')
    };
  }

  function normalizeUser(raw, auth) {
    const roles = [];
    for (const role of (raw && Array.isArray(raw.roles) ? raw.roles : [])) {
      const id = typeof role === 'string' ? role.trim() : '';
      if ((id === ADMINISTRATOR_ROLE_ID || validRoleId(id)) && !roles.includes(id)) roles.push(id);
    }
    return {
      uid: (auth && auth.uid) || (raw && raw.uid) || '',
      email: (raw && raw.email) || (auth && auth.email) || '',
      displayName: (raw && raw.displayName) || (auth && auth.displayName) || '',
      status: raw && raw.status === 'approved' ? 'approved' : (raw && raw.status === 'disabled' ? 'disabled' : 'pending'),
      roles,
      revision: Number(raw && raw.revision) || 0
    };
  }

  function pendingProfile(auth, now) {
    return {
      email: auth.email || '',
      displayName: auth.displayName || '',
      status: 'pending',
      roles: [],
      createdAt: now,
      createdBy: auth.uid,
      updatedAt: now,
      updatedBy: auth.uid,
      revision: 1
    };
  }

  function normalizeServiceStartTime(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const match = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!match) return '';
    const h = Math.min(23, Math.max(0, Number(match[1])));
    const min = Math.min(59, Math.max(0, Number(match[2])));
    if (!Number.isFinite(h) || !Number.isFinite(min)) return '';
    return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
  }

  function serviceSessionTimeHint(service) {
    const explicit = normalizeServiceStartTime(service && service.startTime);
    if (explicit) {
      const parts = explicit.split(':').map(Number);
      const minutes = parts[0] * 60 + parts[1];
      return { minutes, known: true, band: minutes < 12 * 60 ? 'morning' : 'afternoon', explicit: true };
    }
    const type = String((service && service.type) || '').toLowerCase();
    if (type.includes('morning')) return { minutes: null, known: true, band: 'morning', explicit: false };
    if (type.includes('afternoon') || type.includes('evening')) return { minutes: null, known: true, band: 'afternoon', explicit: false };
    return { minutes: null, known: false, band: 'unknown', explicit: false };
  }

  function compareServicesWithinDay(a, b) {
    const ha = serviceSessionTimeHint(a);
    const hb = serviceSessionTimeHint(b);
    if (ha.known !== hb.known) return ha.known ? -1 : 1;
    if (ha.minutes != null && hb.minutes != null && ha.minutes !== hb.minutes) return ha.minutes - hb.minutes;
    const bandRank = { morning: 0, afternoon: 1, unknown: 2 };
    const bra = bandRank[ha.band] ?? 2;
    const brb = bandRank[hb.band] ?? 2;
    if (bra !== brb) return bra - brb;
    if (ha.explicit !== hb.explicit) return ha.explicit ? -1 : 1;
    const byType = String((a && a.type) || '').localeCompare(String((b && b.type) || ''));
    if (byType) return byType;
    const byTitle = String((a && a.title) || '').localeCompare(String((b && b.title) || ''));
    if (byTitle) return byTitle;
    return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
  }

  function compareServicesNewestFirst(a, b) {
    const da = (a && a.date) || '';
    const db = (b && b.date) || '';
    if (da !== db) return db.localeCompare(da);
    return compareServicesWithinDay(a, b);
  }

  function sortServicesNewestFirst(list) {
    return (list || []).slice().sort(compareServicesNewestFirst);
  }

  // Standard display order for service types in every selector, filter and report option:
  // Sabbath Morning, Sabbath Afternoon, ESSC, then any custom types alphabetically.
  // Display only: stored lists, service records and their type values are never rewritten.
  const STANDARD_SERVICE_TYPE_ORDER = ['sabbath morning', 'sabbath afternoon', 'essc'];

  function serviceTypeRank(name) {
    const i = STANDARD_SERVICE_TYPE_ORDER.indexOf(String(name == null ? '' : name).trim().toLowerCase());
    return i === -1 ? STANDARD_SERVICE_TYPE_ORDER.length : i;
  }

  function compareServiceTypes(a, b) {
    const ra = serviceTypeRank(a);
    const rb = serviceTypeRank(b);
    if (ra !== rb) return ra - rb;
    return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b));
  }

  function sortServiceTypes(list) {
    return (Array.isArray(list) ? list : []).slice().sort(compareServiceTypes);
  }

  function attendanceRanking(state) {
    const services = (state && state.services) || [];
    return ((state && state.members) || []).map((member) => ({
      id: member.id,
      name: member.name || '',
      attended: services.filter((service) => (service.attendedBy || []).includes(member.id)).length
    })).sort((a, b) => b.attended - a.attended || String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)));
  }

  function validateRelationships(state) {
    const errors = [];
    const warnings = [];
    const memberIds = new Set();
    const serviceIds = new Set();
    const familyIds = new Set();
    for (const member of state.members || []) {
      if (!member || !isSafeDocId(member.id)) errors.push('Member is missing a valid id.');
      else if (memberIds.has(member.id)) errors.push('Duplicate member id: ' + member.id);
      else memberIds.add(member.id);
      if (member && !String(member.name || member.firstName || '').trim()) warnings.push('Member ' + (member.id || '?') + ' has no name.');
    }
    for (const service of state.services || []) {
      if (!service || !isSafeDocId(service.id)) errors.push('Service is missing a valid id.');
      else if (serviceIds.has(service.id)) errors.push('Duplicate service id: ' + service.id);
      else serviceIds.add(service.id);
      if (service && !service.date) warnings.push('Service ' + (service.id || '?') + ' has no date.');
      for (const memberId of service.attendedBy || []) {
        if (!memberIds.has(memberId)) warnings.push('Attendance for service ' + service.id + ' references unknown member ' + memberId + '.');
      }
    }
    for (const family of state.families || []) {
      if (!family || !isSafeDocId(family.id)) errors.push('Family is missing a valid id.');
      else if (familyIds.has(family.id)) errors.push('Duplicate family id: ' + family.id);
      else familyIds.add(family.id);
    }
    const seenMember = new Map();
    for (const link of state.familyMembers || []) {
      if (!link) continue;
      if (!familyIds.has(link.familyId)) errors.push('Family link references missing family ' + link.familyId + '.');
      if (!memberIds.has(link.memberId)) errors.push('Family link references missing member ' + link.memberId + '.');
      if (seenMember.has(link.memberId)) errors.push('Member ' + link.memberId + ' is in more than one family.');
      seenMember.set(link.memberId, link.familyId);
    }
    const minuteIds = new Set();
    for (const minute of state.boardMinutes || []) {
      if (!minute || !isSafeDocId(minute.id)) errors.push('Board minute is missing a valid id.');
      else if (minuteIds.has(minute.id)) errors.push('Duplicate board minute id: ' + minute.id);
      else minuteIds.add(minute.id);
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  function countState(state) {
    const attendance = (state.services || []).reduce((sum, service) => sum + ((service.attendedBy || []).length), 0);
    return {
      members: (state.members || []).length,
      families: (state.families || []).length,
      familyMembers: (state.familyMembers || []).length,
      services: (state.services || []).length,
      attendance,
      boardMinutes: (state.boardMinutes || []).length,
      settings: 1
    };
  }

  function analyzeImport(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return { ok: false, errors: ['File is not a church recorder JSON object.'], warnings: [], counts: {}, state: null };
    }
    const stamp = json.meta && typeof json.meta === 'object' ? json.meta.export : null;
    if (stamp && stamp.scope !== 'complete') {
      return {
        ok: false,
        errors: ['This file is a restricted export, not a complete backup. It holds only the records one role could read and cannot be imported as official data.'],
        warnings: [],
        counts: {},
        state: null
      };
    }
    const rawErrors = [];
    for (const label of ['members', 'services', 'families', 'boardMinutes']) {
      const seen = new Set();
      const singular = label === 'families' ? 'family' : label.replace(/s$/, '');
      for (const item of Array.isArray(json[label]) ? json[label] : []) {
        if (!item || !isSafeDocId(item.id)) rawErrors.push(singular + ' entry is missing a valid id.');
        else if (seen.has(item.id)) rawErrors.push('Duplicate ' + singular + ' id: ' + item.id);
        else seen.add(item.id);
      }
    }
    const state = toOfficialJson({
      ...emptyShell(),
      ...json,
      meta: { ...(emptyShell().meta), ...(json.meta || {}) },
      members: Array.isArray(json.members) ? json.members : [],
      services: Array.isArray(json.services) ? json.services : [],
      families: Array.isArray(json.families) ? json.families : [],
      familyMembers: Array.isArray(json.familyMembers) ? json.familyMembers : [],
      boardMinutes: Array.isArray(json.boardMinutes) ? json.boardMinutes : [],
      serviceTypes: Array.isArray(json.serviceTypes) ? json.serviceTypes : [],
      memberStatuses: Array.isArray(json.memberStatuses) ? json.memberStatuses : emptyShell().memberStatuses,
      membershipCategories: Array.isArray(json.membershipCategories) ? json.membershipCategories : emptyShell().membershipCategories,
      groups: Array.isArray(json.groups) ? json.groups : emptyShell().groups
    });
    const relationship = validateRelationships(state);
    const errors = rawErrors.concat(relationship.errors);
    return {
      ok: rawErrors.length === 0 && relationship.ok,
      errors,
      warnings: relationship.warnings,
      counts: countState(state),
      state
    };
  }

  function planImport(existingState, incomingState, revisions) {
    const planned = planWrites(existingState || emptyShell(), incomingState, revisions || {});
    const ops = planned.ops.filter((op) => {
      if (op.type === 'archive') return false;
      if (op.type === 'upsert' && op.full && (op.full.present === false || op.full.active === false)) return false;
      return true;
    });
    const incoming = countState(incomingState);
    const existing = countState(existingState || emptyShell());
    return {
      ops,
      counts: incoming,
      existing,
      creates: ops.filter((op) => op.type === 'create' || (op.type === 'upsert' && !(revisions && revisions[revisionKey(op.collection, op.id)]))).length,
      updates: ops.filter((op) => op.type === 'patch').length
    };
  }

  function verifyImport(source, loaded) {
    const errors = [];
    const src = toOfficialJson(source);
    const got = toOfficialJson(loaded);
    function comparable(doc) {
      const copy = domainCopy(doc);
      for (const key of SOFT_META) delete copy[key];
      if (Array.isArray(copy.attendedBy)) {
        copy.attendedBy = copy.attendedBy.slice().sort();
        copy.attendance = copy.attendedBy.length;
      }
      return copy;
    }
    function checkList(label) {
      const want = src[label] || [];
      const have = new Map((got[label] || []).map((item) => [item.id, item]));
      const seen = new Set();
      for (const item of want) {
        if (seen.has(item.id)) errors.push('Duplicate ' + label + ' id in source: ' + item.id);
        seen.add(item.id);
        const other = have.get(item.id);
        if (!other) {
          errors.push('Missing ' + label + ' ' + item.id + ' after import.');
          continue;
        }
        if (!deepEqual(comparable(item), comparable(other))) errors.push(label + ' ' + item.id + ' does not match the source.');
      }
    }
    checkList('members');
    checkList('families');
    checkList('services');
    checkList('boardMinutes');
    const linkKey = (link) => link.familyId + '__' + link.memberId;
    const gotLinks = new Map((got.familyMembers || []).map((link) => [linkKey(link), link]));
    for (const link of src.familyMembers || []) {
      const other = gotLinks.get(linkKey(link));
      if (!other) errors.push('Missing family link ' + linkKey(link) + '.');
      else if (other.relationshipRole !== link.relationshipRole) errors.push('Family link ' + linkKey(link) + ' role changed.');
    }
    if (!deepEqual(src.serviceTypes, got.serviceTypes)) errors.push('Service types do not match.');
    if (!deepEqual(src.membershipCategories, got.membershipCategories)) errors.push('Membership categories do not match.');
    return { ok: errors.length === 0, errors, sourceCounts: countState(src), loadedCounts: countState(got) };
  }

  function serverHasDesired(serverState, op) {
    const projected = projectState(serverState || emptyShell());
    if (op.collection === 'settings') {
      const flat = flattenDoc(projected.settings || {});
      return Object.entries(op.fields || {}).every(([key, value]) => deepEqual(flat[key], value));
    }
    if (op.collection === 'attendance') {
      const row = (projected.attendance || {})[op.id];
      if (op.full && op.full.present === false) return !row || row.present === false;
      if (!row) return false;
      return Object.entries(op.fields || {}).every(([key, value]) => SOFT_META.has(key) || deepEqual(row[key], value));
    }
    const bucket = projected[op.collection] || {};
    const doc = bucket[op.id];
    if (op.type === 'archive') return !doc;
    if (!doc) return false;
    const flat = flattenDoc(doc);
    const fields = op.fields && Object.keys(op.fields).length ? op.fields : flattenDoc(op.full || {});
    return Object.entries(fields).every(([key, value]) => SOFT_META.has(key) || deepEqual(flat[key], value));
  }

  function applyOpsToState(serverState, ops) {
    const projected = projectState(serverState || emptyShell());
    for (const op of ops || []) {
      if (op.collection === 'settings') {
        projected.settings = applyFieldPatch(projected.settings || {}, op.fields || {});
        continue;
      }
      if (op.collection === 'attendance') {
        if (op.full && op.full.present === false) delete projected.attendance[op.id];
        else projected.attendance[op.id] = { ...(projected.attendance[op.id] || {}), ...(op.full || {}) };
        continue;
      }
      const bucket = projected[op.collection];
      if (!bucket) continue;
      if (op.type === 'archive') {
        delete bucket[op.id];
      } else if (op.type === 'create') {
        bucket[op.id] = clone(op.full || {});
      } else {
        bucket[op.id] = applyFieldPatch(bucket[op.id] || op.full || {}, op.fields || {});
      }
    }
    return assembleState(projected, serverState || emptyShell());
  }

  function revertOpsToState(serverState, previousAcked, ops) {
    const projected = projectState(serverState || emptyShell());
    const old = projectState(previousAcked || emptyShell());
    for (const op of ops || []) {
      if (op.collection === 'settings') {
        const oldFlat = flattenDoc(old.settings || {});
        const patch = {};
        for (const key of Object.keys(op.fields || {})) patch[key] = oldFlat[key];
        projected.settings = applyFieldPatch(projected.settings || {}, patch);
        continue;
      }
      const bucket = projected[op.collection];
      const previous = (old[op.collection] || {})[op.id];
      if (!bucket) continue;
      if (op.type === 'create' || !previous) {
        delete bucket[op.id];
        continue;
      }
      const oldFlat = flattenDoc(previous);
      const patch = {};
      for (const key of Object.keys(op.fields || {})) patch[key] = oldFlat[key];
      bucket[op.id] = applyFieldPatch(bucket[op.id] || previous, patch);
    }
    return assembleState(projected, serverState || emptyShell());
  }

  function rebaseOntoServer(previousAcked, serverState, localState, revisions) {
    const pending = planWrites(previousAcked || emptyShell(), localState || emptyShell(), revisions || {}).ops
      .filter((op) => !serverHasDesired(serverState, op));
    return {
      pending,
      local: applyOpsToState(serverState, pending),
      acked: pending.length ? revertOpsToState(serverState, previousAcked || emptyShell(), pending) : clone(serverState)
    };
  }
  function withinSparkDailyLimit(usage) {
    const reads = Number(usage && usage.reads) || 0;
    const writes = Number(usage && usage.writes) || 0;
    const deletes = Number(usage && usage.deletes) || 0;
    return reads <= SPARK_DAILY.reads && writes <= SPARK_DAILY.writes && deletes <= SPARK_DAILY.deletes;
  }

  function representativeTestUsage() {
    // Two sessions, synthetic church: listeners read each small collection once,
    // plus one date-range attendance query, plus a handful of record writes.
    const docsPerSession = 20 + 8 + 4 + 4 + 1 + 1 + 30;
    return {
      reads: docsPerSession * 2,
      writes: 12,
      deletes: 0,
      note: 'Representative dual-session synthetic test. Real migration reads the imported file once more.'
    };
  }

  return {
    COLLECTIONS,
    SETTINGS_DOC_ID,
    ROLES,
    ROLE_LIST,
    ADMINISTRATOR_ROLE_ID,
    PERMISSION_AREAS,
    ACTION_KEYS,
    RULE_GET_DOCUMENTS,
    MAX_ADMINISTRATORS,
    EXPORT_COLLECTIONS,
    defaultRoleCatalog,
    normalizeRoleCatalog,
    serializeRoleCatalog,
    permissionDrift,
    permissionsFromIndex,
    indexShapeValid,
    permissionIndexKeys,
    validateRoleCatalog,
    resolveGrants,
    createCustomRole,
    renameRole,
    duplicateRole,
    configureRole,
    resetPredefinedRole,
    planRoleRemoval,
    reviewAdminChange,
    reviewUserRemoval,
    userRemovalAuditEntry,
    userRemovalConfirmMessage,
    isApprovedAdminPerson,
    approvedAdministrators,
    planAdminRegistryChange,
    adminRegistryDrift,
    userAuditId,
    catalogAuditId,
    registryAuditId,
    userAuditEntry,
    registryAuditEntry,
    exportScopeFor,
    exportDescriptor,
    stampExport,
    restrictedExportFilename,
    FAMILY_CACHE_FIELDS,
    usersWithRole,
    roleAuditEntry,
    SPARK_DAILY,
    FIRESTORE_REGION,
    FIRESTORE_REGION_LABEL,
    FIRESTORE_REGION_FALLBACK,
    clone,
    deepEqual,
    attendanceDocId,
    attendanceMarkerId,
    familyMemberDocId,
    isSafeDocId,
    backupFilename,
    emptyShell,
    stripVolatileMeta,
    flattenDoc,
    changedFields,
    applyFieldPatch,
    overlayChanges,
    mergeAttendanceToggle,
    syncAttendanceEditor,
    applyAttendanceEdit,
    projectState,
    assembleState,
    projectionFromServerDocs,
    stateFromServerDocs,
    toOfficialJson,
    planWrites,
    applyEditOrigins,
    partitionOps,
    evaluateGroup,
    applyResult,
    applyWriteToServer,
    auditIdForOps,
    canRead,
    canReadOwnProfile,
    canWrite,
    canWriteFields,
    canAppendAudit,
    deniedOps,
    dropBlankVotingOps,
    permissionIndex,
    permissionIndexMatches,
    uiAccess,
    isAdmin,
    userIsApproved,
    normalizeUser,
    pendingProfile,
    normalizeServiceStartTime,
    compareServicesWithinDay,
    compareServicesNewestFirst,
    sortServicesNewestFirst,
    serviceTypeRank,
    compareServiceTypes,
    sortServiceTypes,
    attendanceRanking,
    validateRelationships,
    countState,
    analyzeImport,
    planImport,
    verifyImport,
    serverHasDesired,
    applyOpsToState,
    rebaseOntoServer,
    withinSparkDailyLimit,
    representativeTestUsage,
    fieldLabel,
    findById,
    indexById
  };
});
