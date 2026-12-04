/**
 * Browser adapter: Firebase Auth, Firestore listeners, and per-record saves.
 * Depends on window.ChurchModel and the Firebase compat SDK (loaded on demand).
 */
(function () {
  'use strict';

  const SDK = '11.10.0';
  const DEMO_CONFIG = {
    apiKey: 'demo-api-key',
    authDomain: 'demo-tjckw-recorder.firebaseapp.com',
    projectId: 'demo-tjckw-recorder',
    appId: 'demo-tjckw-recorder'
  };

  const COLLECTION_NAMES = ['members', 'families', 'familyMembers', 'services', 'boardMinutes'];

  const hooks = {
    getState: () => ({}),
    setState: () => {},
    freshState: () => ({}),
    render: () => {},
    showToast: () => {},
    isAttendanceEditorOpen: () => false,
    exportBackup: () => {}
  };

  const cache = {
    members: new Map(),
    families: new Map(),
    familyMembers: new Map(),
    services: new Map(),
    attendance: new Map(),
    boardMinutes: new Map(),
    settings: new Map(),
    users: new Map()
  };

  let official = false;
  let emulator = false;
  let db = null;
  let auth = null;
  let user = null;
  let acked = null;
  let pendingVerify = null;
  let revisions = {};
  const editSessions = new Map();
  let ready = false;
  let saving = false;
  let snapshotPaused = false;
  let buffered = false;
  let started = false;
  let keepAttendanceUi = false;
  let conflictOpen = false;
  let lastSyncAt = '';
  let lastError = '';
  let status = 'offline';
  let online = typeof navigator === 'undefined' ? true : navigator.onLine;
  let toastArmed = false;
  let saveChain = Promise.resolve();
  const toastQueue = [];
  const unsubs = [];
  const loadedAttendanceServices = new Set();
  let coveredFrom = '';
  let coveredTo = '';
  let usage = { reads: 0, writes: 0, deletes: 0 };
  let userUnsub = null;
  let attendanceUnsub = null;
  let sessionToken = 0;
  let dataEpoch = 0;
  let roleGuardSwitching = false;
  let roleCatalog = ChurchModel.defaultRoleCatalog();
  let catalogUnsub = null;
  let roleRemovalId = '';
  let initialExpected = 0;
  const initialSeen = new Set();

  function isOfficialMode() { return official; }
  function isReady() { return ready; }
  function getUser() { return user; }
  function getAckedState() { return acked; }
  function shouldKeepAttendanceUi() { return keepAttendanceUi; }
  function sessionKey(collection, id) {
    return collection + '/' + id;
  }

  function editSessionList() {
    return [...editSessions.values()];
  }

  function beginEditSession(collection, id, baseline) {
    if (!collection || id == null) return;
    const key = sessionKey(collection, id);
    // A new form open always starts a new baseline. A pinned session from an
    // earlier save must not keep authorizing later edits of the same record.
    editSessions.set(key, {
      collection,
      id,
      baseline: ChurchModel.clone(baseline || {}),
      baseRevision: Number(revisions[key] || (baseline && baseline.revision) || 0),
      pinned: false
    });
  }

  function pinEditSession(collection, id, baseline) {
    if (!collection || id == null) return;
    let session = editSessions.get(sessionKey(collection, id));
    if (!session && baseline) {
      beginEditSession(collection, id, baseline);
      session = editSessions.get(sessionKey(collection, id));
    }
    if (session) session.pinned = true;
  }

  function pinnedSessionObjects() {
    return [...editSessions.values()].filter((session) => session && session.pinned);
  }

  function releaseSessions(sessions) {
    const drop = new Set(sessions || []);
    for (const [key, session] of editSessions) {
      if (drop.has(session)) editSessions.delete(key);
    }
  }

  function endEditSession(collection, id) {
    const key = sessionKey(collection, id);
    const session = editSessions.get(key);
    if (!session || session.pinned) return;
    editSessions.delete(key);
  }

  function recordRevision(collection, id) {
    return Number(revisions[sessionKey(collection, id)] || 0);
  }

  function pendingOps() {
    if (!official || !acked) return [];
    try {
      return ChurchModel.planWrites(acked, hooks.getState(), revisions, editSessionList()).ops;
    } catch (err) {
      return [];
    }
  }

  function hasPending() {
    return pendingOps().length > 0;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Could not load ' + src)));
        if (existing.dataset.loaded === '1') resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => { script.dataset.loaded = '1'; resolve(); };
      script.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(script);
    });
  }

  function hasChurchProject() {
    return !!(window.FIREBASE_WEB_CONFIG && window.FIREBASE_WEB_CONFIG.projectId);
  }

  function wantsOfficial() {
    const params = new URLSearchParams(location.search);
    if (params.get('cloud') === '1') {
      try { sessionStorage.removeItem('church.cloud.sandbox'); } catch (err) { /* keep going */ }
      return true;
    }
    if (params.get('sandbox') === '1' || sessionStorage.getItem('church.cloud.sandbox') === '1') return false;
    const host = location.hostname;
    if (params.get('emulator') === '1' || host === 'localhost' || host === '127.0.0.1') return true;
    return hasChurchProject();
  }

  function useEmulatorNow() {
    const params = new URLSearchParams(location.search);
    if (params.get('cloud') === '1') return false;
    if (params.get('emulator') === '1') return true;
    const host = location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1';
    if (!local) return false;
    return !hasChurchProject();
  }

  function showGate(message, detail) {
    const gate = document.getElementById('authGate');
    const msg = document.getElementById('authGateMessage');
    const extra = document.getElementById('authGateDetail');
    if (msg) msg.textContent = message || '';
    if (extra) extra.textContent = detail || '';
    if (gate) gate.classList.remove('hidden');
    const sandbox = document.getElementById('btnUseLocalSandbox');
    if (sandbox) sandbox.classList.toggle('hidden', location.protocol === 'https:' && location.hostname.endsWith('github.io'));
  }

  function hideGate() {
    const extra = document.getElementById('authGateDetail');
    if (extra) extra.textContent = '';
    document.getElementById('authGate')?.classList.add('hidden');
  }

  function signedOutDetail() {
    return emulator
      ? 'This browser is using the local Firebase emulators. Church records are not loaded until an approved account signs in.'
      : 'Church records stay in Cloud Firestore. A new Google account cannot read them until an administrator approves it.';
  }

  function formatSync(iso) {
    if (!iso) return 'Last sync: —';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'Last sync: —';
    return 'Last sync: ' + date.toLocaleString('en-CA', {
      timeZone: 'America/Toronto',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function updateHeader() {
    const bar = document.getElementById('cloudStatusBar');
    if (bar) bar.classList.toggle('hidden', !official);
    const userLine = document.getElementById('cloudUserLine');
    const connLine = document.getElementById('cloudConnLine');
    const saveLine = document.getElementById('cloudSaveLine');
    const syncLine = document.getElementById('cloudSyncLine');
    const errorLine = document.getElementById('cloudErrorLine');
    const retry = document.getElementById('btnCloudRetry');
    if (!official) return;
    if (userLine) {
      userLine.textContent = user
        ? (user.displayName || user.email || 'Signed in') + (user.roles && user.roles.length ? ' · ' + user.roles.join(', ') : '')
        : 'Not signed in';
    }
    if (connLine) {
      if (!user) connLine.textContent = 'Sign-in required';
      else if (!ChurchModel.userIsApproved(user)) connLine.textContent = user.status === 'disabled' ? 'Disabled' : 'Not approved';
      else connLine.textContent = !online ? 'Offline' : (ready ? 'Connected' : 'Connecting');
    }
    const pending = hasPending() || status === 'saving' || status === 'error';
    if (saveLine) {
      if (status === 'saving') saveLine.textContent = 'Saving…';
      else if (status === 'error') saveLine.textContent = 'Unsaved changes';
      else if (hasPending()) saveLine.textContent = 'Unsaved changes';
      else saveLine.textContent = 'No unsaved changes';
    }
    if (syncLine) syncLine.textContent = formatSync(lastSyncAt);
    if (errorLine) {
      errorLine.textContent = lastError || '';
      errorLine.classList.toggle('hidden', !lastError);
    }
    const canRetry = !!(user && ChurchModel.uiAccess(user, roleCatalog).retrySave);
    if (retry) retry.classList.toggle('hidden', !canRetry || (status !== 'error' && !hasPending()));
    const project = document.getElementById('cloudProjectLine');
    const region = document.getElementById('cloudRegionLine');
    const usageLine = document.getElementById('cloudUsageLine');
    if (project) {
      const id = (db && db.app && db.app.options && db.app.options.projectId) || '';
      project.textContent = (emulator ? 'Emulator' : 'Cloud') + (id ? ' · ' + id : '');
    }
    if (region) region.textContent = emulator ? 'Local emulator (production target: Toronto)' : ChurchModel.FIRESTORE_REGION_LABEL;
    if (usageLine) {
      usageLine.textContent = usage.reads + ' reads · ' + usage.writes + ' writes · ' + usage.deletes + ' deletes this session';
    }
    renderUsers();
    renderRolesPanel();
  }

  function renderUsers() {
    const host = document.getElementById('cloudUsersList');
    if (!host) return;
    if (!user || !ChurchModel.isAdmin(user)) {
      host.innerHTML = '<p class="text-sm text-slate-500">An administrator can approve accounts and assign roles here.</p>';
      return;
    }
    const rows = [...cache.users.values()].sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')));
    if (!rows.length) {
      host.innerHTML = '<p class="text-sm text-slate-500">No accounts have signed in yet.</p>';
      return;
    }
    host.innerHTML = rows.map((row) => {
      const choices = [{ id: ChurchModel.ADMINISTRATOR_ROLE_ID, name: 'Administrator' }].concat(
        Object.keys(roleCatalog.roles || {}).map((id) => roleCatalog.roles[id])
      );
      const roles = choices.map((role) =>
        '<label class="mr-3 text-xs"><input type="checkbox" data-role="' + role.id + '" data-uid="' + row.uid + '"' + (row.roles && row.roles.includes(role.id) ? ' checked' : '') + '> ' + role.name + '</label>'
      ).join('');
      return '<div class="rounded-xl border p-3" data-user="' + row.uid + '">' +
        '<div class="text-sm font-medium">' + (row.displayName || row.email || row.uid) + '</div>' +
        '<div class="text-xs text-slate-500">' + (row.email || '') + ' · ' + row.status + '</div>' +
        '<div class="mt-2">' + roles + '</div>' +
        '<div class="mt-2 flex gap-2">' +
          '<button type="button" class="rounded-lg border px-2 py-1 text-xs" data-approve="' + row.uid + '">Approve</button>' +
          '<button type="button" class="rounded-lg border px-2 py-1 text-xs" data-disable="' + row.uid + '">Disable</button>' +
        '</div></div>';
    }).join('');
    host.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', () => updateManagedUser(btn.getAttribute('data-approve'), 'approved')));
    host.querySelectorAll('[data-disable]').forEach((btn) => btn.addEventListener('click', () => updateManagedUser(btn.getAttribute('data-disable'), 'disabled')));
  }

  function selectedRoles(uid) {
    return [...document.querySelectorAll('#cloudUsersList input[data-uid="' + uid + '"]:checked')].map((el) => el.getAttribute('data-role'));
  }

  async function updateManagedUser(uid, statusValue) {
    if (!db || !ChurchModel.isAdmin(user)) return;
    const roles = selectedRoles(uid);
    const people = [...cache.users.values()];
    if (user && !people.some((person) => person.uid === user.uid)) people.push(user);
    const verdict = ChurchModel.reviewAdminChange(people, uid, statusValue, roles);
    if (!verdict.ok) {
      hooks.showToast(verdict.error);
      return;
    }
    try {
      await db.runTransaction(async (tx) => {
        const ref = db.collection('users').doc(uid);
        const snap = await tx.get(ref);
        usage.reads += 1;
        if (!snap.exists) return;
        tx.update(ref, {
          status: statusValue,
          roles,
          revision: Number(snap.data().revision || 0) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: auth.currentUser.uid
        });
        usage.writes += 1;
      });
      hooks.showToast('User access updated');
    } catch (err) {
      lastError = err.message || 'Could not update that user';
      updateHeader();
    }
  }

  function htmlEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function rulesReviewMessage() {
    return 'Role changes stay in this browser until the reviewed security rules are deployed.';
  }

  async function saveRoleCatalog(next, audit, quiet) {
    const people = [...cache.users.values()];
    if (user && ChurchModel.isAdmin(user) && !people.some((person) => person.uid === user.uid)) people.push(user);
    const adminUids = people.filter((person) => person.status === 'approved' && (person.roles || []).includes(ChurchModel.ADMINISTRATOR_ROLE_ID)).map((person) => person.uid);
    const draft = Object.assign({}, next, { administratorUids: adminUids.length ? adminUids : [user.uid] });
    const check = ChurchModel.validateRoleCatalog(draft, { forWrite: true });
    if (!check.ok) {
      hooks.showToast(check.errors[0] || 'Those role settings are not valid');
      return false;
    }
    try {
      const ref = db.collection('roleCatalog').doc('app');
      const snap = await ref.get();
      usage.reads += 1;
      const payload = Object.assign({}, check.catalog, {
        revision: snap.exists ? Number(snap.data().revision || 0) + 1 : 1,
        updatedAt: new Date().toISOString(),
        updatedBy: user.uid
      });
      if (snap.exists) await ref.set(payload);
      else await ref.set(payload);
      usage.writes += 1;
      if (audit && db.collection('auditLogs')) {
        const entry = ChurchModel.roleAuditEntry(user.uid, audit.action, audit, payload.updatedAt);
        await db.collection('auditLogs').doc('roles_' + Date.now().toString(36)).set(entry);
        usage.writes += 1;
      }
      roleCatalog = check.catalog;
      renderRolesPanel();
      applyRoleGuards();
      if (!quiet) hooks.showToast('Role settings saved');
      return true;
    } catch (err) {
      if (permissionFailure(err)) hooks.showToast(rulesReviewMessage());
      else hooks.showToast(err.message || 'Could not save roles');
      return false;
    }
  }

  async function ensureDefaultCatalog() {
    if (!db || !user || !ChurchModel.isAdmin(user)) return;
    try {
      const ref = db.collection('roleCatalog').doc('app');
      const snap = await ref.get();
      usage.reads += 1;
      if (snap.exists && ChurchModel.normalizeRoleCatalog(snap.data())) return;
      if (snap.exists) return;
      await saveRoleCatalog(ChurchModel.defaultRoleCatalog(), { action: 'roles.seed', details: { source: 'initial' } }, true);
    } catch (err) {
      if (!permissionFailure(err)) hooks.showToast(err.message || 'Could not prepare roles');
    }
  }

  function watchRoleCatalog() {
    if (catalogUnsub || !db || !user || !ChurchModel.userIsApproved(user)) return;
    const token = sessionToken;
    catalogUnsub = db.collection('roleCatalog').doc('app').onSnapshot((snap) => {
      if (token !== sessionToken) return;
      usage.reads += 1;
      if (!snap.exists) {
        if (ChurchModel.isAdmin(user)) ensureDefaultCatalog();
        return;
      }
      const parsed = ChurchModel.normalizeRoleCatalog(snap.data());
      if (!parsed) return;
      const before = JSON.stringify(ChurchModel.uiAccess(user, roleCatalog));
      roleCatalog = parsed;
      const after = JSON.stringify(ChurchModel.uiAccess(user, roleCatalog));
      renderRolesPanel();
      if (before === after) {
        applyRoleGuards();
        return;
      }
      const accessNow = ChurchModel.uiAccess(user, roleCatalog);
      if (!accessNow.viewRecords) {
        stopDataListeners();
        clearPrivateState();
        showGate('This account cannot view church records.', 'An administrator assigns access from Settings > Roles & Permissions.');
        updateHeader();
        return;
      }
      stopDataListeners();
      clearPrivateState();
      startDataListeners();
    }, (err) => {
      if (token !== sessionToken || permissionFailure(err)) return;
      reportListenerError(token, dataEpoch, err, 'Could not read roles');
    });
  }

  function LEVELS_MARKUP(roleId, area, current) {
    return ['none', 'view', 'edit'].map((level) =>
      '<option value="' + level + '"' + (level === current ? ' selected' : '') + '>' + level + '</option>'
    ).join('');
  }

  function renderRolesPanel() {
    const host = document.getElementById('rolesPermissionsPanel');
    if (!host) return;
    if (!user || !ChurchModel.isAdmin(user)) {
      host.innerHTML = '';
      return;
    }
    const roles = Object.keys(roleCatalog.roles || {}).map((id) => roleCatalog.roles[id]).sort((a, b) => a.name.localeCompare(b.name));
    const cards = roles.map((role) => {
      const areas = ChurchModel.PERMISSION_AREAS.map((area) =>
        '<label class="text-xs text-slate-600">' + area +
        '<select class="mt-1 w-full rounded-lg border px-2 py-1 text-xs" data-role-level="' + role.id + '" data-area="' + area + '">' +
        LEVELS_MARKUP(role.id, area, role.permissions[area] || 'none') + '</select></label>'
      ).join('');
      const actions = ChurchModel.ACTION_KEYS.map((key) =>
        '<label class="mr-3 text-xs"><input type="checkbox" data-role-action="' + role.id + '" data-action="' + key + '"' + (role.actions[key] ? ' checked' : '') + '> ' + key + '</label>'
      ).join('');
      return '<article class="rounded-xl border p-3" data-role-card="' + role.id + '">' +
        '<div class="flex flex-wrap items-center justify-between gap-2">' +
        '<div><div class="text-sm font-medium">' + htmlEscape(role.name) + '</div>' +
        '<div class="text-xs text-slate-500 mono">' + htmlEscape(role.id) + (role.predefined ? ' · predefined' : ' · custom') + '</div></div>' +
        '<div class="flex flex-wrap gap-2">' +
        '<button type="button" class="rounded-lg border px-2 py-1 text-xs" data-duplicate-role="' + role.id + '">Duplicate</button>' +
        (role.predefined ? '<button type="button" class="rounded-lg border px-2 py-1 text-xs" data-reset-role="' + role.id + '">Reset</button>' : '') +
        '<button type="button" class="rounded-lg border px-2 py-1 text-xs" data-remove-role="' + role.id + '">Remove</button>' +
        '</div></div>' +
        '<label class="mt-3 block text-xs text-slate-600">Display name' +
        '<input class="mt-1 w-full rounded-lg border px-2 py-1 text-sm" data-role-name="' + role.id + '" value="' + htmlEscape(role.name) + '"></label>' +
        '<div class="mt-3 grid gap-2 sm:grid-cols-2">' + areas + '</div>' +
        '<div class="mt-3">' + actions + '</div>' +
        '<button type="button" class="mt-3 rounded-lg border px-2 py-1 text-xs" data-save-role="' + role.id + '">Save role</button>' +
        '</article>';
    }).join('');
    const removal = roleRemovalId && roleCatalog.roles[roleRemovalId] ? roleCatalog.roles[roleRemovalId] : null;
    const affected = removal ? ChurchModel.usersWithRole([...cache.users.values()], removal.id) : [];
    const removalHtml = removal ? (
      '<section class="rounded-xl border border-amber-300 bg-amber-50 p-3">' +
      '<h4 class="text-sm font-semibold">Remove ' + htmlEscape(removal.name) + '</h4>' +
      '<p class="mt-1 text-xs text-slate-700">Choose reassignment or removal for every person who has this role. Saving deletes the role first, so its grants stop immediately.</p>' +
      (affected.length ? affected.map((person) => {
        const options = [{ id: ChurchModel.ADMINISTRATOR_ROLE_ID, name: 'Administrator' }].concat(roles.filter((role) => role.id !== removal.id));
        return '<div class="mt-3 rounded-lg border bg-white p-2">' +
          '<div class="text-sm">' + htmlEscape(person.displayName || person.email || person.uid) + '</div>' +
          '<select class="mt-2 rounded-lg border px-2 py-1 text-xs" data-role-decision="' + person.uid + '">' +
          '<option value="remove">Remove this assignment</option>' +
          '<option value="reassign">Replace with the checked roles</option></select>' +
          '<div class="mt-2">' + options.map((role) =>
            '<label class="mr-3 text-xs"><input type="checkbox" data-reassign-uid="' + person.uid + '" data-role="' + role.id + '"> ' + htmlEscape(role.name) + '</label>'
          ).join('') + '</div></div>';
      }).join('') : '<p class="mt-2 text-xs">No accounts currently use this role.</p>') +
      '<div class="mt-3 flex gap-2">' +
      '<button type="button" class="rounded-lg border px-2 py-1 text-xs" id="btnConfirmRoleRemoval">Remove role</button>' +
      '<button type="button" class="rounded-lg border px-2 py-1 text-xs" id="btnCancelRoleRemoval">Cancel</button>' +
      '</div></section>'
    ) : '';
    host.innerHTML = '<h3 class="font-semibold">Roles &amp; Permissions</h3>' +
      '<p class="mt-1 text-sm text-slate-500">Administrator keeps full access and cannot be removed. New roles start with no permissions. Multiple roles combine. Names can change; the role id stays the same.</p>' +
      '<article class="mt-3 rounded-xl border p-3"><div class="text-sm font-medium">Administrator</div>' +
      '<div class="text-xs text-slate-500 mono">administrator · protected</div>' +
      '<p class="mt-2 text-xs text-slate-600">Full access to records, settings, role management, and legal registers. The last administrator cannot be removed or disabled.</p></article>' +
      '<div class="mt-3 flex flex-wrap items-center gap-2">' +
      '<input id="newRoleName" class="rounded-lg border px-2 py-1 text-sm" placeholder="New role name">' +
      '<button type="button" id="btnCreateRole" class="rounded-lg border px-2 py-1 text-xs">Create role</button></div>' +
      '<div class="mt-3 grid gap-3">' + cards + '</div>' +
      '<div class="mt-3">' + removalHtml + '</div>';
    host.querySelector('#btnCreateRole')?.addEventListener('click', () => {
      const name = host.querySelector('#newRoleName');
      const created = ChurchModel.createCustomRole(roleCatalog, name && name.value);
      if (!created.ok) { hooks.showToast(created.errors[0]); return; }
      saveRoleCatalog(created.catalog, { action: 'roles.create', roleId: Object.keys(created.catalog.roles).filter((id) => !roleCatalog.roles[id])[0] });
    });
    host.querySelectorAll('[data-save-role]').forEach((btn) => btn.addEventListener('click', () => saveConfiguredRole(btn.getAttribute('data-save-role'))));
    host.querySelectorAll('[data-duplicate-role]').forEach((btn) => btn.addEventListener('click', () => {
      const duplicated = ChurchModel.duplicateRole(roleCatalog, btn.getAttribute('data-duplicate-role'));
      if (!duplicated.ok) { hooks.showToast(duplicated.errors[0]); return; }
      saveRoleCatalog(duplicated.catalog, { action: 'roles.duplicate', sourceId: btn.getAttribute('data-duplicate-role') });
    }));
    host.querySelectorAll('[data-reset-role]').forEach((btn) => btn.addEventListener('click', () => {
      const reset = ChurchModel.resetPredefinedRole(roleCatalog, btn.getAttribute('data-reset-role'));
      if (!reset.ok) { hooks.showToast(reset.errors[0]); return; }
      saveRoleCatalog(reset.catalog, { action: 'roles.reset', roleId: btn.getAttribute('data-reset-role') });
    }));
    host.querySelectorAll('[data-remove-role]').forEach((btn) => btn.addEventListener('click', () => {
      roleRemovalId = btn.getAttribute('data-remove-role');
      renderRolesPanel();
    }));
    host.querySelector('#btnCancelRoleRemoval')?.addEventListener('click', () => {
      roleRemovalId = '';
      renderRolesPanel();
    });
    host.querySelector('#btnConfirmRoleRemoval')?.addEventListener('click', () => confirmRoleRemoval());
  }

  function saveConfiguredRole(roleId) {
    const nameInput = document.querySelector('[data-role-name="' + roleId + '"]');
    const renamed = ChurchModel.renameRole(roleCatalog, roleId, nameInput ? nameInput.value : '');
    if (!renamed.ok) { hooks.showToast(renamed.errors[0]); return; }
    const permissions = {};
    document.querySelectorAll('[data-role-level="' + roleId + '"]').forEach((select) => {
      permissions[select.getAttribute('data-area')] = select.value;
    });
    const actions = {};
    ChurchModel.ACTION_KEYS.forEach((key) => {
      const box = document.querySelector('[data-role-action="' + roleId + '"][data-action="' + key + '"]');
      actions[key] = !!(box && box.checked);
    });
    const configured = ChurchModel.configureRole(renamed.catalog, roleId, permissions, actions);
    if (!configured.ok) { hooks.showToast(configured.errors[0]); return; }
    saveRoleCatalog(configured.catalog, { action: 'roles.configure', roleId });
  }

  async function confirmRoleRemoval() {
    const roleId = roleRemovalId;
    const decisions = {};
    document.querySelectorAll('[data-role-decision]').forEach((select) => {
      const uid = select.getAttribute('data-role-decision');
      const roles = [...document.querySelectorAll('[data-reassign-uid="' + uid + '"]:checked')].map((box) => box.getAttribute('data-role'));
      decisions[uid] = { mode: select.value, roles };
    });
    const people = [...cache.users.values()];
    const plan = ChurchModel.planRoleRemoval(roleCatalog, people, roleId, decisions);
    if (!plan.ok) {
      hooks.showToast(plan.errors[0] || 'Choose what happens to each affected account');
      return;
    }
    const saved = await saveRoleCatalog(plan.nextCatalog, plan.audit);
    if (!saved) return;
    for (const write of plan.userWrites) {
      const person = cache.users.get(write.uid);
      if (!person) continue;
      await updateUserRoles(write.uid, person.status, write.roles);
    }
    roleRemovalId = '';
    renderRolesPanel();
    hooks.showToast('Role removed and its grants revoked');
  }

  async function updateUserRoles(uid, statusValue, roles) {
    const ref = db.collection('users').doc(uid);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      usage.reads += 1;
      if (!snap.exists) return;
      tx.update(ref, {
        status: statusValue,
        roles,
        revision: Number(snap.data().revision || 0) + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: user.uid
      });
      usage.writes += 1;
    });
  }

  function serverDocs() {
    const docs = {};
    for (const name of COLLECTION_NAMES) {
      cache[name].forEach((data, id) => { docs[name + '/' + id] = data; });
    }
    cache.settings.forEach((data, id) => { docs['settings/' + id] = data; });
    return docs;
  }

  function serverState() {
    const remote = ChurchModel.stateFromServerDocs(serverDocs(), hooks.freshState());
    for (const service of remote.services || []) {
      if (!loadedAttendanceServices.has(service.id)) continue;
      const rows = [...cache.attendance.values()].filter((row) => row && row.serviceId === service.id && row.kind === 'entry' && row.present);
      const active = new Set((remote.members || []).map((member) => member.id));
      service.attendedBy = rows.map((row) => row.memberId).filter((id) => active.has(id)).sort();
      service.attendance = service.attendedBy.length;
      const marker = [...cache.attendance.values()].find((row) => row && row.kind === 'marker' && row.serviceId === service.id);
      if (marker || rows.length) service.attendanceRecordedAt = (marker && marker.recordedAt) || service.attendanceRecordedAt || '';
    }
    return remote;
  }

  function syncRevisionsFromCache() {
    for (const name of COLLECTION_NAMES.concat(['settings', 'attendance'])) {
      const map = cache[name];
      if (!map) continue;
      map.forEach((data, id) => {
        if (data && data.revision) revisions[name + '/' + id] = Number(data.revision);
      });
    }
  }

  function renderApp(options) {
    keepAttendanceUi = !!(options && options.keepAttendance);
    hooks.render();
    keepAttendanceUi = false;
    applyRoleGuards();
    updateHeader();
    if (pendingVerify) {
      const check = ChurchModel.verifyImport(pendingVerify, hooks.getState());
      pendingVerify = null;
      if (check.ok) hooks.showToast('Import verified. Counts and relationships match the file.');
      else hooks.showToast('Import saved, but verification found differences. Export a backup and review before relying on it.');
      lastError = check.ok ? '' : check.errors.slice(0, 3).join(' ');
    }
  }

  function applyServerSnapshot() {
    const remote = serverState();
    if (!acked) {
      acked = ChurchModel.clone(remote);
      hooks.setState(ChurchModel.clone(remote));
      syncRevisionsFromCache();
      renderApp();
      return;
    }
    const rebased = ChurchModel.rebaseOntoServer(acked, remote, hooks.getState(), revisions);
    acked = rebased.acked;
    hooks.setState(rebased.local);
    syncRevisionsFromCache();
    const editing = hooks.isAttendanceEditorOpen && hooks.isAttendanceEditorOpen();
    renderApp({ keepAttendance: editing });
    if (!saving && rebased.pending.length === 0 && status !== 'error') {
      status = 'saved';
      lastSyncAt = lastSyncAt || new Date().toISOString();
    }
  }

  function onSnapshot(name, snap) {
    const changes = snap.docChanges();
    usage.reads += changes.length;
    changes.forEach((change) => {
      if (change.type === 'removed') cache[name].delete(change.doc.id);
      else cache[name].set(change.doc.id, change.doc.data());
    });
    if (snap.metadata && snap.metadata.fromCache && !navigator.onLine) online = false;
    if (snap.metadata && !snap.metadata.fromCache) online = navigator.onLine;
    if (snapshotPaused) buffered = true;
    else if (ready) applyServerSnapshot();
  }

  function stopListeners() {
    while (unsubs.length) {
      const unsub = unsubs.pop();
      try { unsub(); } catch (err) { /* already stopped */ }
    }
    if (attendanceUnsub) {
      try { attendanceUnsub(); } catch (err) { /* already stopped */ }
      attendanceUnsub = null;
    }
    initialSeen.clear();
  }

  function stopDataListeners() {
    dataEpoch += 1;
    stopListeners();
    started = false;
    ready = false;
  }

  function invalidateSession() {
    sessionToken += 1;
    dataEpoch += 1;
    stopListeners();
    if (catalogUnsub) {
      try { catalogUnsub(); } catch (err) { /* already stopped */ }
      catalogUnsub = null;
    }
    if (userUnsub) {
      try { userUnsub(); } catch (err) { /* already stopped */ }
      userUnsub = null;
    }
    started = false;
    ready = false;
    roleCatalog = ChurchModel.defaultRoleCatalog();
    roleRemovalId = '';
  }

  function listenerIsCurrent(token, epoch) {
    return token === sessionToken && epoch === dataEpoch;
  }

  function permissionFailure(err) {
    const code = String((err && err.code) || '');
    const message = (err && err.message) || '';
    return code === 'permission-denied' || code === 'unauthenticated' || /permission/i.test(message);
  }

  function reportListenerError(token, epoch, err, fallback) {
    if (!listenerIsCurrent(token, epoch)) return;
    if (permissionFailure(err) && (!user || !ChurchModel.userIsApproved(user))) return;
    lastError = (err && err.message) || fallback;
    status = 'error';
    updateHeader();
  }

  function dismissDialogs() {
    conflictOpen = false;
    window.__churchConflicts = [];
    window.__churchImportJson = null;
    ['conflictModal', 'helpModal', 'modal', 'memberEditOverlay'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.add('hidden');
      if (id === 'memberEditOverlay' && typeof el.setAttribute === 'function') el.setAttribute('hidden', '');
    });
  }

  function clearPrivateState() {
    Object.keys(cache).forEach((name) => cache[name].clear());
    revisions = {};
    acked = null;
    pendingVerify = null;
    editSessions.clear();
    loadedAttendanceServices.clear();
    coveredFrom = '';
    coveredTo = '';
    conflictOpen = false;
    lastError = '';
    lastSyncAt = '';
    status = 'saved';
    toastQueue.length = 0;
    toastArmed = false;
    buffered = false;
    snapshotPaused = false;
    saving = false;
    ready = false;
    keepAttendanceUi = false;
    dismissDialogs();
    hooks.setState(hooks.freshState());
    hooks.render();
  }

  function noteInitial(name, token, epoch) {
    if (!listenerIsCurrent(token, epoch)) return;
    if (initialSeen.has(name)) return;
    initialSeen.add(name);
    if (initialSeen.size === initialExpected) finishInitialLoad(token, epoch);
  }

  function startDataListeners() {
    if (started || !user || !ChurchModel.userIsApproved(user)) return;
    started = true;
    const token = sessionToken;
    const epoch = dataEpoch;
    lastError = '';
    showGate('Loading church records…', 'Individual records sync after the first snapshot.');
    const names = COLLECTION_NAMES.filter((name) => ChurchModel.canRead(user, name, roleCatalog));
    const readSettings = ChurchModel.canRead(user, 'settings', roleCatalog);
    initialExpected = names.length + (readSettings ? 1 : 0);
    if (!initialExpected) {
      finishInitialLoad(token, epoch);
      return;
    }
    for (const name of names) {
      unsubs.push(db.collection(name).onSnapshot((snap) => {
        if (!listenerIsCurrent(token, epoch)) return;
        onSnapshot(name, snap);
        noteInitial(name, token, epoch);
      }, (err) => reportListenerError(token, epoch, err, 'Could not listen to ' + name)));
    }
    if (readSettings) unsubs.push(db.collection('settings').doc('app').onSnapshot((snap) => {
      if (!listenerIsCurrent(token, epoch)) return;
      usage.reads += 1;
      if (snap.exists) cache.settings.set('app', snap.data());
      else cache.settings.delete('app');
      const known = initialSeen.has('settings');
      noteInitial('settings', token, epoch);
      if (known && ready && !snapshotPaused) applyServerSnapshot();
    }, (err) => reportListenerError(token, epoch, err, 'Could not listen to settings')));
    if (ChurchModel.isAdmin(user)) {
      unsubs.push(db.collection('users').onSnapshot((snap) => {
        if (!listenerIsCurrent(token, epoch)) return;
        usage.reads += snap.docChanges().length;
        snap.docChanges().forEach((change) => {
          if (change.type === 'removed') cache.users.delete(change.doc.id);
          else cache.users.set(change.doc.id, { uid: change.doc.id, ...change.doc.data() });
        });
        renderUsers();
      }, (err) => reportListenerError(token, epoch, err, 'Could not listen to users')));
    }
  }

  async function finishInitialLoad(token, epoch) {
    if (!listenerIsCurrent(token, epoch)) return;
    try {
      await hydrateAttendance();
      if (!listenerIsCurrent(token, epoch)) return;
      ready = true;
      online = navigator.onLine;
      status = 'saved';
      hideGate();
      applyServerSnapshot();
      lastSyncAt = new Date().toISOString();
      updateHeader();
    } catch (err) {
      ready = false;
      lastError = err.message || 'Could not load attendance';
      showGate('Church records did not finish loading.', lastError);
      updateHeader();
    }
  }

  async function hydrateAttendance() {
    const dates = [...cache.services.values()].map((service) => service && service.date).filter(Boolean).sort();
    if (!dates.length) return;
    await ensureRange(dates[0], dates[dates.length - 1]);
  }

  async function ensureRange(from, to) {
    if (!db || !from || !to) return;
    if (!user || !ChurchModel.userIsApproved(user)) return;
    const token = sessionToken;
    const epoch = dataEpoch;
    if (coveredFrom && from >= coveredFrom && to <= coveredTo) return;
    const snap = await db.collection('attendance').where('serviceDate', '>=', from).where('serviceDate', '<=', to).get();
    if (!listenerIsCurrent(token, epoch)) return;
    usage.reads += snap.size;
    snap.forEach((doc) => cache.attendance.set(doc.id, doc.data()));
    coveredFrom = !coveredFrom || from < coveredFrom ? from : coveredFrom;
    coveredTo = !coveredTo || to > coveredTo ? to : coveredTo;
    cache.services.forEach((service, id) => {
      if (service && service.date && service.date >= coveredFrom && service.date <= coveredTo) loadedAttendanceServices.add(id);
    });
    if (ready && !snapshotPaused) applyServerSnapshot();
  }

  function watchAttendance(serviceId) {
    if (!db || !serviceId || !official) return;
    if (!user || !ChurchModel.userIsApproved(user)) return;
    const token = sessionToken;
    const epoch = dataEpoch;
    loadedAttendanceServices.add(serviceId);
    if (attendanceUnsub) {
      try { attendanceUnsub(); } catch (err) { /* replace */ }
    }
    attendanceUnsub = db.collection('attendance').where('serviceId', '==', serviceId).onSnapshot((snap) => {
      if (!listenerIsCurrent(token, epoch)) return;
      onSnapshot('attendance', snap);
    }, (err) => reportListenerError(token, epoch, err, 'Attendance sync failed'));
  }

  function serverAttendanceIds(serviceId) {
    return [...cache.attendance.values()]
      .filter((row) => row && row.serviceId === serviceId && row.kind === 'entry' && row.present)
      .map((row) => row.memberId)
      .sort();
  }

  async function commitGroup(ops, grants) {
    return db.runTransaction(async (tx) => {
      const serverMap = {};
      const refs = {};
      for (const op of ops) {
        const key = op.collection + '/' + op.id;
        if (refs[key]) continue;
        const ref = db.collection(op.collection).doc(String(op.id));
        refs[key] = ref;
        const snap = await tx.get(ref);
        usage.reads += 1;
        serverMap[key] = snap.exists ? snap.data() : null;
      }
      const result = ChurchModel.evaluateGroup(serverMap, ops, {
        now: new Date().toISOString(),
        actorUid: auth.currentUser ? auth.currentUser.uid : '',
        grants: Array.isArray(grants) ? grants : []
      });
      if (!result.ok) {
        const err = new Error('Another person saved the same field.');
        err.code = 'conflict';
        err.conflicts = result.conflicts;
        throw err;
      }
      let auditRef = null;
      let auditExists = false;
      if (result.audit && result.writes.length && ChurchModel.canAppendAudit(user)) {
        auditRef = db.collection('auditLogs').doc(result.audit.id);
        const auditSnap = await tx.get(auditRef);
        usage.reads += 1;
        auditExists = auditSnap.exists;
      }
      for (const write of result.writes) {
        const ref = refs[write.collection + '/' + write.id] || db.collection(write.collection).doc(String(write.id));
        if (write.type === 'set') tx.set(ref, write.data);
        else if (write.type === 'delete') tx.delete(ref);
        else tx.update(ref, write.data);
        usage.writes += 1;
        if (write.data && write.data.revision) revisions[write.collection + '/' + write.id] = write.data.revision;
      }
      if (auditRef && !auditExists) {
        tx.set(auditRef, result.audit);
        usage.writes += 1;
      }
      return result;
    });
  }

  function showConflict(conflicts) {
    conflictOpen = true;
    status = 'error';
    lastError = 'A field you edited was also changed by someone else.';
    const body = document.getElementById('conflictBody');
    const modal = document.getElementById('conflictModal');
    if (body) {
      body.innerHTML = (conflicts || []).map((item) =>
        '<div class="rounded-xl border p-3 text-sm">' +
          '<div class="font-medium">' + ChurchModel.fieldLabel(item.field) + '</div>' +
          '<div class="mt-1 text-slate-600">Original: ' + displayValue(item.original) + '</div>' +
          '<div class="text-slate-600">Current: ' + displayValue(item.current) + '</div>' +
          '<div class="text-slate-900">Yours: ' + displayValue(item.proposed) + '</div>' +
        '</div>'
      ).join('');
    }
    if (modal) {
      modal.classList.remove('hidden');
      delete modal.dataset.force;
    }
    window.__churchConflicts = conflicts || [];
    updateHeader();
  }

  function conflictGrants(conflicts) {
    return (conflicts || []).filter((item) => item && item.field && item.field !== '*').map((item) => ({
      collection: item.collection,
      id: item.id,
      field: item.field,
      observed: item.current,
      proposed: item.proposed
    }));
  }

  function hideConflictModal() {
    document.getElementById('conflictModal')?.classList.add('hidden');
  }

  function applyConflictCurrent(local, item) {
    const field = String(item.field || '');
    const dot = field.indexOf('.');
    const write = (record) => {
      if (!record || field === '*') return;
      if (dot === -1) record[field] = item.current;
      else {
        const parent = field.slice(0, dot);
        const child = field.slice(dot + 1);
        record[parent] = { ...(record[parent] || {}), [child]: item.current };
      }
    };
    if (item.collection === 'members') write((local.members || []).find((row) => row.id === item.id));
    else if (item.collection === 'services') write((local.services || []).find((row) => row.id === item.id));
    else if (item.collection === 'families') write((local.families || []).find((row) => row.id === item.id));
    else if (item.collection === 'boardMinutes') write((local.boardMinutes || []).find((row) => row.id === item.id));
    else if (item.collection === 'attendance' && field === 'present') {
      const parts = String(item.id).split('__');
      const service = (local.services || []).find((row) => row.id === parts[1]);
      if (!service) return;
      const present = new Set(service.attendedBy || []);
      if (item.current) present.add(parts[2]);
      else present.delete(parts[2]);
      service.attendedBy = [...present];
      service.attendance = service.attendedBy.length;
    }
  }

  function displayValue(value) {
    if (value == null || value === '') return '—';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  async function persist(grants) {
    if (!official || !ready || !user || !ChurchModel.userIsApproved(user)) return;
    if (!navigator.onLine) {
      online = false;
      status = 'error';
      lastError = 'You are offline. Official saves need a connection. Your edits are still in this browser.';
      updateHeader();
      return;
    }
    const authorized = Array.isArray(grants) ? grants.slice() : [];
    const savingState = ChurchModel.clone(hooks.getState());
    const pinnedAtStart = pinnedSessionObjects();
    const ops = ChurchModel.planWrites(acked || ChurchModel.emptyShell(), savingState, revisions, editSessionList()).ops;
    if (!ops.length) {
      releaseSessions(pinnedAtStart);
      status = 'saved';
      lastError = '';
      toastArmed = false;
      toastQueue.length = 0;
      updateHeader();
      return;
    }
    const denied = ChurchModel.deniedOps(user, ops);
    if (denied.length) {
      hooks.setState(ChurchModel.clone(acked || hooks.freshState()));
      hooks.showToast('Your role cannot save that change. The edit was not kept.');
      renderApp();
      return;
    }
    snapshotPaused = true;
    saving = true;
    status = 'saving';
    updateHeader();
    try {
      for (const group of ChurchModel.partitionOps(ops)) {
        await commitGroup(group, authorized);
      }
      acked = savingState;
      releaseSessions(pinnedAtStart);
      status = 'saved';
      lastError = '';
      lastSyncAt = new Date().toISOString();
      conflictOpen = false;
      document.getElementById('conflictModal')?.classList.add('hidden');
      flushToast();
    } catch (err) {
      toastQueue.length = 0;
      toastArmed = false;
      if (err && err.code === 'conflict') showConflict(err.conflicts || []);
      else {
        status = 'error';
        lastError = (err && err.message) || 'Save failed';
        hooks.showToast('Save failed. Your edits are still here. Retry save when you are ready.');
      }
    } finally {
      saving = false;
      snapshotPaused = false;
      updateHeader();
      if (buffered) {
        buffered = false;
        applyServerSnapshot();
      }
      if (!conflictOpen && status !== 'error' && hasPending()) persist(false);
    }
  }

  function afterLocalSave() {
    if (!official) return;
    toastArmed = true;
    status = navigator.onLine ? 'saving' : 'error';
    if (!navigator.onLine) {
      lastError = 'You are offline. Official saves need a connection. Your edits are still in this browser.';
      updateHeader();
      return;
    }
    saveChain = saveChain.then(() => persist(false)).catch((err) => {
      lastError = err.message || 'Save failed';
      status = 'error';
      updateHeader();
    });
  }

  function queueToast(msg) {
    if (!official || !toastArmed) return false;
    toastQueue.push(msg);
    return true;
  }

  function armDeferral() { toastArmed = true; }

  function flushToast() {
    toastArmed = false;
    const msg = toastQueue.pop();
    toastQueue.length = 0;
    if (msg) hooks.showToast(msg);
  }

  async function ensureProfile(firebaseUser) {
    const ref = db.collection('users').doc(firebaseUser.uid);
    const snap = await ref.get();
    usage.reads += 1;
    if (!snap.exists) {
      const profile = ChurchModel.pendingProfile({
        uid: firebaseUser.uid,
        email: firebaseUser.email || '',
        displayName: firebaseUser.displayName || ''
      }, new Date().toISOString());
      await ref.set(profile);
      usage.writes += 1;
    }
  }

  async function signIn() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await auth.signInWithPopup(provider);
  }

  async function signOut() {
    invalidateSession();
    user = null;
    clearPrivateState();
    showGate('Sign in with an authorized Google account.', signedOutDetail());
    updateHeader();
    if (auth) {
      try { await auth.signOut(); } catch (err) { /* the signed-out screen is already in place */ }
    }
  }

  function activeTabName() {
    const selected = document.querySelector('.tab-btn[aria-selected="true"]');
    return (selected && selected.getAttribute('data-tab')) || 'services';
  }

  function hideControl(id, hidden) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('hidden', !!hidden);
  }

  function applyRoleGuards() {
    const body = document.body;
    if (!official) {
      if (body && body.dataset) {
        ['editServices', 'editMembers', 'recordAttendance', 'showSettings', 'legalRecords', 'backupExport', 'quickAdd'].forEach((key) => {
          delete body.dataset[key];
        });
      }
      return;
    }
    const access = ChurchModel.uiAccess(user, roleCatalog);
    const tab = activeTabName();
    const quick = (tab === 'services' && access.editServices) || (tab === 'members' && access.editMembers);
    if (body && body.dataset) {
      body.dataset.editServices = access.editServices ? '1' : '0';
      body.dataset.editMembers = access.editMembers ? '1' : '0';
      body.dataset.recordAttendance = access.recordAttendance ? '1' : '0';
      body.dataset.showSettings = access.showSettings ? '1' : '0';
      body.dataset.legalRecords = access.legalRecords ? '1' : '0';
      body.dataset.backupExport = access.backupExport ? '1' : '0';
      body.dataset.quickAdd = quick ? '1' : '0';
    }
    hideControl('btnQuickAdd', !quick);
    hideControl('tabServices', !access.viewServices);
    hideControl('tabMembers', !access.viewMembers);
    hideControl('tabAttendance', !access.viewAttendance);
    hideControl('tabReports', !access.viewReports);
    hideControl('tabSettings', !access.showSettings);
    hideControl('rolesPermissionsPanel', !access.showSettings);
    if (!access.editServices) hideControl('sidePanel', true);
    hideControl('btnDeleteService', !access.editServices);
    hideControl('btnAddServiceType', !access.showSettings);
    hideControl('btnDeleteMember', !access.editMembers);
    hideControl('btnCreateFamily', !access.editFamilies);
    hideControl('btnReviewDuplicates', !access.editMembers);
    hideControl('btnExportMembersExcel', !access.memberExport);
    hideControl('memberImportUpdates', !access.memberImport);
    hideControl('btnCollectMemberInfo', !access.editMembers);
    hideControl('btnBulkFamily', !access.editFamilies);
    hideControl('memberBulkBar', !access.editFamilies);
    hideControl('btnSaveAttendance', !access.recordAttendance);
    hideControl('btnAttMarkAll', !access.recordAttendance);
    hideControl('btnAttClearAll', !access.recordAttendance);
    document.querySelectorAll('#attendanceList input[type="checkbox"]').forEach((el) => {
      el.disabled = !access.recordAttendance;
    });
    hideControl('memberCorporateVotingPanel', !access.legalRecords);
    hideControl('btnExportEligibleExcel', !access.eligibleExport);
    hideControl('btnLegalRegisterTools', !access.legalEdit);
    hideControl('btnPrintReport', !access.legalRecords);
    hideControl('eligibleVoterKpi', !access.legalRecords);
    document.querySelectorAll('#voterFilterStatus option[value="eligible"], #memberFilterStatus option[value="__eligible_voter"], #memberFilterStatus option[value="__ineligible_voter"], #memberFilterStatus option[value="__needs_review_voter"]').forEach((el) => {
      el.hidden = !access.legalRecords;
      el.disabled = !access.legalRecords;
    });
    hideControl('btnCloudExport', !access.backupExport);
    hideControl('btnExportDatedBackup', !access.backupExport);
    hideControl('btnExportUnsavedChanges', !access.backupExport);
    hideControl('btnIpadExportJson', !access.backupExport);
    hideControl('cloudImportPanel', !access.showSettings);
    hideControl('cloudUsersPanel', !access.showSettings);
    const settingsTab = document.getElementById('tabSettings');
    if (!roleGuardSwitching && settingsTab && !access.showSettings && typeof settingsTab.getAttribute === 'function' && settingsTab.getAttribute('aria-selected') === 'true') {
      const servicesBtn = document.querySelector('.tab-btn[data-tab="services"]');
      if (servicesBtn && typeof servicesBtn.click === 'function') {
        roleGuardSwitching = true;
        try { servicesBtn.click(); } finally { roleGuardSwitching = false; }
      }
    }
    if (access.editServices) setFormEnabled('serviceForm', true);
    if (access.editMembers) setFormEnabled('memberForm', true);
  }

  function setEnabled(id, enabled) {
    const el = document.getElementById(id);
    if (el) el.disabled = !enabled;
  }

  function setFormEnabled(id, enabled) {
    const form = document.getElementById(id);
    if (!form) return;
    form.querySelectorAll('input, select, textarea, button').forEach((el) => {
      if (el.id === 'btnCancelEdit') return;
      el.disabled = !enabled;
    });
  }

  function openMigrationPreview(json, filename) {
    const report = ChurchModel.analyzeImport(json);
    const plan = report.state ? ChurchModel.planImport(acked || hooks.freshState(), report.state, revisions) : { ops: [] };
    const host = document.getElementById('cloudImportPreview');
    if (host) {
      const counts = report.counts || {};
      host.innerHTML = '<div class="text-sm"><strong>' + (filename || 'JSON') + '</strong></div>' +
        '<div class="mt-2 text-sm">Members ' + (counts.members || 0) +
        ' · Families ' + (counts.families || 0) +
        ' · Services ' + (counts.services || 0) +
        ' · Attendance marks ' + (counts.attendance || 0) +
        ' · Board minutes ' + (counts.boardMinutes || 0) + '</div>' +
        '<div class="mt-2 text-sm">Writes if imported: ' + plan.ops.length + '. A second import of the same file does not create duplicates.</div>' +
        (report.errors.length ? '<div class="mt-2 text-sm text-rose-700">' + report.errors.join('<br>') + '</div>' : '') +
        (report.warnings.length ? '<div class="mt-2 text-sm text-amber-800">' + report.warnings.slice(0, 8).join('<br>') + '</div>' : '');
    }
    window.__churchImportJson = report.ok ? report.state : null;
    return report;
  }

  async function commitImport(dryRun) {
    if (!ChurchModel.canWrite(user, 'migration')) {
      hooks.showToast('Only an administrator can import official JSON.');
      return;
    }
    const json = window.__churchImportJson;
    if (!json) {
      hooks.showToast('Choose a valid JSON file first.');
      return;
    }
    const report = openMigrationPreview(json, 'selected file');
    if (!report.ok) return;
    if (dryRun) {
      hooks.showToast('Dry run only. Nothing was written.');
      return;
    }
    const plan = ChurchModel.planImport(acked || hooks.freshState(), report.state, revisions);
    snapshotPaused = true;
    try {
      for (const group of ChurchModel.partitionOps(plan.ops)) {
        await commitGroup(group, true);
      }
      pendingVerify = report.state;
      lastSyncAt = new Date().toISOString();
      status = 'saved';
      hooks.showToast('Import saved. Waiting for verification from the live records.');
    } catch (err) {
      lastError = err.message || 'Import failed';
      status = 'error';
      hooks.showToast('Import failed. No partial duplicate was kept for records that did not save. You can retry.');
    } finally {
      snapshotPaused = false;
      if (buffered || ready) applyServerSnapshot();
      updateHeader();
    }
  }

  async function loadSyntheticSeed() {
    const response = await fetch('synthetic/seed-church.json');
    const json = await response.json();
    openMigrationPreview(json, 'synthetic/seed-church.json');
    await commitImport(false);
  }

  function bindUi() {
    document.getElementById('btnGoogleSignIn')?.addEventListener('click', () => {
      signIn().catch((err) => {
        lastError = err.message || 'Google sign-in failed';
        showGate('Google sign-in did not finish.', lastError);
      });
    });
    document.getElementById('btnCloudSignOut')?.addEventListener('click', () => signOut());
    document.getElementById('btnCloudRetry')?.addEventListener('click', () => {
      status = 'saving';
      lastError = '';
      persist(false);
    });
    document.getElementById('btnUseLocalSandbox')?.addEventListener('click', () => {
      sessionStorage.setItem('church.cloud.sandbox', '1');
      location.href = location.pathname + '?sandbox=1';
    });
    document.getElementById('btnConflictKeepMine')?.addEventListener('click', () => {
      const grants = conflictGrants(window.__churchConflicts);
      window.__churchConflicts = [];
      hideConflictModal();
      renderApp();
      persist(grants);
    });
    document.getElementById('btnConflictKeepTheirs')?.addEventListener('click', () => {
      const items = (window.__churchConflicts || []).slice();
      const local = hooks.getState();
      for (const item of items) {
        applyConflictCurrent(local, item);
        if (acked) applyConflictCurrent(acked, item);
      }
      hooks.setState(local);
      window.__churchConflicts = [];
      conflictOpen = false;
      hideConflictModal();
      if (!hasPending()) {
        status = 'saved';
        lastError = '';
      }
      renderApp();
      hooks.showToast('Kept the saved value for the conflicting field. Your other edits are still here.');
      persist();
    });
    document.getElementById('btnConflictClose')?.addEventListener('click', () => {
      document.getElementById('conflictModal')?.classList.add('hidden');
    });
    document.getElementById('fileCloudImport')?.addEventListener('change', async (event) => {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (!file) return;
      try {
        const json = JSON.parse(await file.text());
        openMigrationPreview(json, file.name);
      } catch (err) {
        hooks.showToast('That file is not valid JSON.');
      }
    });
    document.getElementById('btnCloudDryRun')?.addEventListener('click', () => commitImport(true));
    document.getElementById('btnCloudImport')?.addEventListener('click', () => {
      const checked = document.getElementById('chkCloudDryRun');
      commitImport(!!(checked && checked.checked));
    });
    document.getElementById('btnCloudSeed')?.addEventListener('click', () => {
      loadSyntheticSeed().catch((err) => hooks.showToast(err.message || 'Could not load synthetic data'));
    });
    document.getElementById('btnCloudExport')?.addEventListener('click', () => {
      if (hooks.exportBackup) hooks.exportBackup();
    });
    window.addEventListener('online', () => { online = true; updateHeader(); });
    window.addEventListener('offline', () => {
      online = false;
      if (hasPending()) {
        status = 'error';
        lastError = 'Connection lost. Official saves need a connection. Your edits are still in this browser.';
      }
      updateHeader();
    });
  }

  async function boot(clientHooks) {
    Object.assign(hooks, clientHooks || {});
    bindUi();
    official = wantsOfficial();
    if (official && !window.ChurchModel) {
      showGate('church-model.js failed to load.', 'Keep church-model.js in the same folder as index.html, then refresh.');
      return;
    }
    const bar = document.getElementById('cloudStatusBar');
    if (bar) bar.classList.toggle('hidden', !official);
    document.body.classList.toggle('cloud-official', official);
    if (!official) {
      hooks.render();
      return;
    }
    emulator = useEmulatorNow();
    hooks.setState(hooks.freshState());
    hooks.render();
    showGate('Sign in with an authorized Google account.', emulator
      ? 'This browser is using the local Firebase emulators. Church records are not loaded until an approved account signs in.'
      : 'Church records stay in Cloud Firestore. A new Google account cannot read them until an administrator approves it.');
    const seedBtn = document.getElementById('btnCloudSeed');
    if (seedBtn) seedBtn.classList.toggle('hidden', !emulator);
    try {
      await loadScript('https://www.gstatic.com/firebasejs/' + SDK + '/firebase-app-compat.js');
      await loadScript('https://www.gstatic.com/firebasejs/' + SDK + '/firebase-auth-compat.js');
      await loadScript('https://www.gstatic.com/firebasejs/' + SDK + '/firebase-firestore-compat.js');
      const config = emulator ? DEMO_CONFIG : window.FIREBASE_WEB_CONFIG;
      if (!config || !config.projectId) {
        showGate('Firebase is not configured yet.', 'Add firebase-config.js from the church project, or open this app on localhost to use the emulators.');
        return;
      }
      if (!firebase.apps.length) firebase.initializeApp(config);
      auth = firebase.auth();
      db = firebase.firestore();
      if (emulator) {
        auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
        db.useEmulator('127.0.0.1', 8080);
      }
      auth.onAuthStateChanged(async (firebaseUser) => {
        invalidateSession();
        const token = sessionToken;
        user = null;
        clearPrivateState();
        lastError = '';
        if (!firebaseUser) {
          showGate('Sign in with an authorized Google account.', signedOutDetail());
          updateHeader();
          return;
        }
        showGate('Loading church records…', 'Checking this account.');
        try {
          await ensureProfile(firebaseUser);
        } catch (err) {
          if (token !== sessionToken) return;
          showGate('This account could not be registered.', err.message || '');
          return;
        }
        if (token !== sessionToken) return;
        userUnsub = db.collection('users').doc(firebaseUser.uid).onSnapshot((snap) => {
          if (token !== sessionToken) return;
          usage.reads += 1;
          user = ChurchModel.normalizeUser(snap.exists ? { uid: snap.id, ...snap.data() } : { status: 'pending' }, {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || ''
          });
          updateHeader();
          if (!ChurchModel.userIsApproved(user)) {
            if (catalogUnsub) {
              try { catalogUnsub(); } catch (err) { /* already stopped */ }
              catalogUnsub = null;
            }
            stopDataListeners();
            clearPrivateState();
            showGate(user.status === 'disabled'
              ? 'This account is disabled.'
              : 'Signed in, but this account is not approved.',
              'An administrator grants access from Settings after the first sign-in. Unapproved accounts cannot read church records.');
            updateHeader();
            return;
          }
          lastError = '';
          const extra = document.getElementById('authGateDetail');
          if (extra) extra.textContent = '';
          watchRoleCatalog();
          if (!started) startDataListeners();
          else applyRoleGuards();
        }, (err) => {
          if (token !== sessionToken) return;
          if (permissionFailure(err) && (!user || !ChurchModel.userIsApproved(user))) return;
          showGate('Could not read your access profile.', (err && err.message) || '');
        });
      });
    } catch (err) {
      showGate('Firebase did not start.', (err && err.message) || 'Check the emulator or the Firebase web config.');
    }
    updateHeader();
  }

  window.ChurchCloud = {
    boot,
    isOfficialMode,
    isReady,
    getUser,
    uiAccess: () => ChurchModel.uiAccess(user, roleCatalog),
    getAckedState,
    afterLocalSave,
    beginEditSession,
    pinEditSession,
    endEditSession,
    recordRevision,
    queueToast,
    armDeferral,
    hasPending,
    pendingOps,
    retry: () => persist(false),
    signOut,
    openMigrationPreview,
    ensureRange,
    watchAttendance,
    serverAttendanceIds,
    shouldKeepAttendanceUi,
    applyRoleGuards,
    usage: () => ({ ...usage }),
    backupFilename: (date) => ChurchModel.backupFilename(date)
  };
})();
