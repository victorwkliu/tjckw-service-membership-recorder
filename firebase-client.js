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

  const COLLECTION_NAMES = ['members', 'memberVoting', 'families', 'familyMembers', 'services', 'boardMinutes'];

  const hooks = {
    getState: () => ({}),
    setState: () => {},
    freshState: () => ({}),
    render: () => {},
    showToast: () => {},
    isAttendanceEditorOpen: () => false,
    attendanceStatus: () => {},
    exportBackup: () => {}
  };

  const cache = {
    members: new Map(),
    memberVoting: new Map(),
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
  let authFailure = '';
  // idle → loading → ready | failed. Sign-in stays disabled until ready.
  let firebaseInit = 'idle';
  let firebaseInitError = '';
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
  // Attendance is kept live for every service dated on or after coveredFrom. One listener
  // with an open upper bound covers services added later, so a browser that stays open sees
  // attendance recorded or imported by anyone else without a refresh.
  let coveredFrom = '';
  let coveredTo = '';
  let rangeSynced = false;
  let rangeStarting = null;
  let rangePending = null;
  let rangeFailedFrom = '';
  let attendanceRangeUnsub = null;
  let usage = { reads: 0, writes: 0, deletes: 0 };
  let userUnsub = null;
  let attendanceUnsub = null;
  let sessionToken = 0;
  let dataEpoch = 0;
  let roleGuardSwitching = false;
  let roleCatalog = ChurchModel.defaultRoleCatalog();
  let adminRegistry = null;
  let catalogUnsub = null;
  let roleRemovalId = '';
  let selectedRoleId = '';
  let roleDraft = null;
  let roleNameMode = '';
  let initialExpected = 0;
  const initialSeen = new Set();

  // The database stamps audit entries with its own clock. Security rules
  // require serverAt to equal the commit time, so a client cannot choose it.
  function serverStamp() {
    const field = typeof firebase !== 'undefined' && firebase.firestore && firebase.firestore.FieldValue;
    return field && typeof field.serverTimestamp === 'function' ? field.serverTimestamp() : new Date().toISOString();
  }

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
      return ChurchModel.dropBlankVotingOps(user, ChurchModel.planWrites(acked, hooks.getState(), revisions, editSessionList()).ops, roleCatalog);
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
    if (params.get('cloud') === '1') {
      try { sessionStorage.removeItem('church.cloud.emulator'); } catch (err) { /* keep going */ }
      return false;
    }
    if (params.get('emulator') === '1') {
      try { sessionStorage.setItem('church.cloud.emulator', '1'); } catch (err) { /* keep going */ }
      return true;
    }
    try {
      if (sessionStorage.getItem('church.cloud.emulator') === '1') return true;
    } catch (err) { /* keep going */ }
    const host = location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1';
    if (!local) return false;
    return !hasChurchProject();
  }

  // This PC reaches the emulators on the loopback address. An iPad opens the
  // page through this PC's LAN address, so it must use that same address.
  function emulatorHostname() {
    const host = String(location.hostname || '');
    if (!host || host === 'localhost' || host === '::1') return '127.0.0.1';
    return host;
  }

  function emulatorAuthUrl() {
    const host = emulatorHostname();
    const bare = host.indexOf(':') >= 0 ? '[' + host + ']' : host;
    return 'http://' + bare + ':9099';
  }

  function showGate(message, detail) {
    const gate = document.getElementById('authGate');
    const msg = document.getElementById('authGateMessage');
    const extra = document.getElementById('authGateDetail');
    if (msg) msg.textContent = message || '';
    if (extra) extra.textContent = detail || '';
    if (gate) gate.classList.remove('hidden');
    syncSignInChoices();
    const sandbox = document.getElementById('btnUseLocalSandbox');
    if (sandbox) sandbox.classList.toggle('hidden', location.protocol === 'https:' && location.hostname.endsWith('github.io'));
  }

  function hideGate() {
    const extra = document.getElementById('authGateDetail');
    if (extra) extra.textContent = '';
    document.getElementById('authGate')?.classList.add('hidden');
  }

  function signedOutDetail() {
    if (emulatorSignInOnPage()) return 'Enter a test email below. The same email opens the same emulator account. A new account stays pending until an administrator approves it in the emulator.';
    return emulator
      ? 'This browser is using the local Firebase emulators. Church records are not loaded until an approved account signs in.'
      : 'Church records stay in Cloud Firestore. A new Google account cannot read them until an administrator approves it.';
  }

  function emulatorSignInOnPage() {
    return !!(emulator && emulatorHostname() !== '127.0.0.1');
  }

  function firebaseReady() {
    return firebaseInit === 'ready' && !!auth;
  }

  function setFirebaseInit(state, detail) {
    firebaseInit = state;
    firebaseInitError = detail ? String(detail) : '';
    syncSignInChoices();
    updateHeader();
  }

  function syncSignInChoices() {
    const onPage = emulatorSignInOnPage();
    const ready = firebaseReady();
    const failed = firebaseInit === 'failed';
    const form = document.getElementById('emulatorSignIn');
    const google = document.getElementById('btnGoogleSignIn');
    const retry = document.getElementById('btnFirebaseRetry');
    // Hide sign-in until Firebase finishes starting. On failure, show Retry instead.
    if (form) form.classList.toggle('hidden', !onPage || !!user || !ready);
    if (google) {
      google.classList.toggle('hidden', onPage || !!user || !ready);
      google.disabled = !ready;
    }
    if (retry) retry.classList.toggle('hidden', !failed || !!user);
    // This notice covers the header, so a signed-in account that is not approved needs its own way out.
    const gateSignOut = document.getElementById('btnGateSignOut');
    if (gateSignOut) gateSignOut.classList.toggle('hidden', !user);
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

  function initialsOf(name) {
    const words = String(name || '').replace(/@.*$/, '').split(/[\s._-]+/).filter(Boolean);
    if (!words.length) return '?';
    const first = Array.from(words[0])[0] || '';
    const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] || '') : '';
    return (first + last).toUpperCase();
  }

  function roleDisplayName(id) {
    if (id === ChurchModel.ADMINISTRATOR_ROLE_ID) return 'Administrator';
    const role = roleCatalog && roleCatalog.roles ? roleCatalog.roles[id] : null;
    return role && role.name ? role.name : id;
  }

  function setAttr(el, name, value) {
    if (el && typeof el.setAttribute === 'function') el.setAttribute(name, value);
  }

  // Account menu: opens from the initials button, closes on Escape, on a tap or click outside,
  // and when focus leaves it. Escape returns focus to the button.
  function accountMenuParts() {
    return { button: document.getElementById('cloudAvatar'), menu: document.getElementById('cloudAccountMenu') };
  }

  function setAccountMenu(open, returnFocus) {
    const parts = accountMenuParts();
    if (!parts.button || !parts.menu) return;
    parts.menu.classList.toggle('hidden', !open);
    setAttr(parts.button, 'aria-expanded', open ? 'true' : 'false');
    if (!open && returnFocus && typeof parts.button.focus === 'function') parts.button.focus();
  }

  function closeAccountMenu(returnFocus) {
    setAccountMenu(false, returnFocus);
  }

  function bindAccountMenu() {
    const parts = accountMenuParts();
    if (!parts.button || !parts.menu || typeof parts.button.setAttribute !== 'function') return;
    const isOpen = () => !parts.menu.classList.contains('hidden');
    const inside = (target) => !!target && ((typeof parts.button.contains === 'function' && parts.button.contains(target)) || (typeof parts.menu.contains === 'function' && parts.menu.contains(target)));
    parts.button.addEventListener('click', () => setAccountMenu(!isOpen(), false));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen()) {
        event.preventDefault();
        closeAccountMenu(true);
      }
    });
    // pointerdown also fires for a tap on a non-interactive area in iPad Safari, where a click would not.
    document.addEventListener('pointerdown', (event) => {
      if (isOpen() && !inside(event.target)) closeAccountMenu(false);
    });
    parts.menu.addEventListener('focusout', (event) => {
      if (isOpen() && event.relatedTarget && !inside(event.relatedTarget)) closeAccountMenu(false);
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
    const displayName = user ? (user.displayName || user.email || 'Signed in') : 'Not signed in';
    if (userLine) userLine.textContent = displayName;
    // The header shows initials only. The button's name carries the full name for screen readers.
    const avatar = document.getElementById('cloudAvatar');
    if (avatar) {
      const initials = user ? initialsOf(displayName) : '?';
      avatar.textContent = initials;
      avatar.disabled = !user;
      setAttr(avatar, 'aria-label', user ? initials + ', account menu for ' + displayName : 'Not signed in');
      if (!user) closeAccountMenu(false);
    }
    const roleLine = document.getElementById('cloudRoleLine');
    const roleIds = user && user.roles ? user.roles : [];
    if (roleLine) {
      roleLine.innerHTML = roleIds.length
        ? roleIds.map((id) => '<span class="badge" data-tone="' + (id === ChurchModel.ADMINISTRATOR_ROLE_ID ? 'primary' : 'neutral') + '">' + htmlEscape(roleDisplayName(id)) + '</span>').join('')
        : (user ? '<span class="badge" data-tone="neutral">No role assigned</span>' : '');
    }
    const roleLabel = document.getElementById('cloudRoleLabel');
    if (roleLabel) roleLabel.textContent = roleIds.length > 1 ? 'Roles' : 'Role';
    let connTone = 'neutral';
    if (connLine) {
      if (firebaseInit === 'loading' || firebaseInit === 'idle') {
        connLine.textContent = 'Starting…';
        connTone = 'accent';
      } else if (firebaseInit === 'failed') {
        connLine.textContent = 'Unavailable';
        connTone = 'danger';
      } else if (!user) connLine.textContent = 'Sign-in required';
      else if (!ChurchModel.userIsApproved(user)) {
        connLine.textContent = user.status === 'disabled' ? 'Disabled' : 'Not approved';
        connTone = user.status === 'disabled' ? 'danger' : 'warning';
      } else {
        connLine.textContent = !online ? 'Offline' : (ready ? 'Connected' : 'Connecting');
        connTone = !online ? 'warning' : (ready ? 'success' : 'accent');
      }
    }
    const connBadge = document.getElementById('cloudConnBadge');
    if (connBadge) connBadge.dataset.tone = connTone;
    const pending = hasPending() || status === 'saving' || status === 'error';
    let saveTone = 'success';
    if (saveLine) {
      if (status === 'saving') { saveLine.textContent = 'Saving…'; saveTone = 'accent'; }
      else if (status === 'error') { saveLine.textContent = 'Unsaved changes'; saveTone = 'warning'; }
      else if (hasPending()) { saveLine.textContent = 'Unsaved changes'; saveTone = 'warning'; }
      else saveLine.textContent = 'No unsaved changes';
    }
    const saveBadge = document.getElementById('cloudSaveBadge');
    if (saveBadge) saveBadge.dataset.tone = user ? saveTone : 'neutral';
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
    if (typeof hooks.attendanceStatus === 'function') hooks.attendanceStatus(statusSummary());
  }

  // Connection and save state in plain words, for the Attendance tab indicators.
  function statusSummary() {
    if (!official) return null;
    let connection = { label: 'Connecting', tone: 'accent' };
    if (!user) connection = { label: 'Sign-in required', tone: 'neutral' };
    else if (!ChurchModel.userIsApproved(user)) connection = { label: user.status === 'disabled' ? 'Disabled' : 'Not approved', tone: user.status === 'disabled' ? 'danger' : 'warning' };
    else if (!online) connection = { label: 'Offline', tone: 'warning' };
    else if (ready) connection = { label: 'Connected', tone: 'success' };
    let save = { label: 'No unsaved changes', tone: 'success' };
    if (status === 'saving') save = { label: 'Saving…', tone: 'accent' };
    else if (status === 'error' || hasPending()) save = { label: 'Unsaved changes', tone: 'warning' };
    return { connection, save };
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
    host.innerHTML = adminRegistryNotice() + rows.map((row) => {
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
        '<div class="mt-2 flex flex-wrap gap-2">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-approve="' + row.uid + '">Approve</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-disable="' + row.uid + '">Disable</button>' +
          (user && row.uid === user.uid
            ? '<button type="button" class="btn btn-danger btn-sm" disabled title="Ask another administrator to remove your account.">Remove user</button>'
            : '<button type="button" class="btn btn-danger btn-sm" data-remove="' + row.uid + '">Remove user</button>') +
        '</div></div>';
    }).join('');
    host.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', () => updateManagedUser(btn.getAttribute('data-approve'), 'approved')));
    host.querySelectorAll('[data-disable]').forEach((btn) => btn.addEventListener('click', () => updateManagedUser(btn.getAttribute('data-disable'), 'disabled')));
    host.querySelectorAll('[data-remove]').forEach((btn) => btn.addEventListener('click', () => removeManagedUser(btn.getAttribute('data-remove'))));
    host.querySelector('#btnSyncAdminRegistry')?.addEventListener('click', () => syncAdminRegistry());
  }

  function registryUids() {
    return adminRegistry && Array.isArray(adminRegistry.uids) ? adminRegistry.uids.slice() : null;
  }

  function usersForAdminCheck() {
    const people = [...cache.users.values()];
    if (user && !people.some((person) => person.uid === user.uid)) people.push(user);
    return people;
  }

  // The administrator list (adminRegistry/app) is what stops two administrators
  // from removing each other at the same moment. Until it exists and matches
  // the approved administrators, changes that add or remove one are refused.
  function adminRegistryNotice() {
    const listed = registryUids();
    let message = '';
    let action = '';
    if (!listed) {
      message = 'The administrator list is not set up. Adding or removing an administrator is blocked until it is.';
      action = 'Set up administrator list';
    } else {
      const drift = ChurchModel.adminRegistryDrift(listed, usersForAdminCheck());
      if (drift.missing.length || drift.extra.length) {
        message = 'The administrator list does not match the approved administrators.';
        action = 'Repair administrator list';
      }
    }
    if (!message) return '';
    return '<div class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm" data-admin-registry-notice="1">' +
      '<p class="text-xs text-slate-700">' + htmlEscape(message) + '</p>' +
      '<button type="button" id="btnSyncAdminRegistry" class="btn btn-secondary btn-sm mt-2">' + htmlEscape(action) + '</button></div>';
  }

  function selectedRoles(uid) {
    return [...document.querySelectorAll('#cloudUsersList input[data-uid="' + uid + '"]:checked')].map((el) => el.getAttribute('data-role'));
  }

  function auditDoc(entry) {
    return Object.assign({}, entry, { serverAt: serverStamp() });
  }

  /**
   * One commit changes an account, writes its audit entry, and, when the
   * change adds or removes an approved administrator, changes the
   * administrator list by exactly that account. The transaction reads the
   * list, so a concurrent administrator change makes this retry against the
   * new list. Rules refuse any commit that skips one of these writes.
   */
  async function changeUserAccess(uid, statusValue, roles) {
    const ref = db.collection('users').doc(uid);
    const registryRef = db.collection('adminRegistry').doc('app');
    const actorUid = auth && auth.currentUser ? auth.currentUser.uid : user.uid;
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      usage.reads += 1;
      if (!snap.exists) return { skipped: true };
      const before = ChurchModel.normalizeUser(Object.assign({ uid }, snap.data()));
      const after = Object.assign({}, before, { status: statusValue, roles: roles.slice() });
      const adminChange = ChurchModel.isApprovedAdminPerson(before) !== ChurchModel.isApprovedAdminPerson(after);
      let registryDoc = null;
      let registryRevision = 0;
      if (adminChange) {
        const registrySnap = await tx.get(registryRef);
        usage.reads += 1;
        if (!registrySnap.exists || !Array.isArray(registrySnap.data().uids)) {
          const err = new Error('The administrator list is not set up. Use "Set up administrator list" in Authorized users first.');
          err.code = 'admin-registry-missing';
          throw err;
        }
        const plan = ChurchModel.planAdminRegistryChange(registrySnap.data().uids, uid, before, after);
        if (!plan.ok) {
          const err = new Error(plan.error);
          err.code = 'admin-registry-refused';
          throw err;
        }
        registryRevision = Number(registrySnap.data().revision || 0) + 1;
        registryDoc = {
          uids: plan.uids,
          change: plan.change,
          revision: registryRevision,
          updatedAt: new Date().toISOString(),
          updatedBy: actorUid
        };
      }
      const now = new Date().toISOString();
      const revision = Number(snap.data().revision || 0) + 1;
      tx.update(ref, { status: statusValue, roles: roles.slice(), revision, updatedAt: now, updatedBy: actorUid });
      usage.writes += 1;
      const entry = ChurchModel.userAuditEntry(actorUid, uid, before, after, revision, now);
      tx.set(db.collection('auditLogs').doc(entry.id), auditDoc(entry));
      usage.writes += 1;
      if (registryDoc) {
        tx.set(registryRef, registryDoc);
        usage.writes += 1;
        const registryEntry = ChurchModel.registryAuditEntry(actorUid, registryDoc, registryRevision, now);
        tx.set(db.collection('auditLogs').doc(registryEntry.id), auditDoc(registryEntry));
        usage.writes += 1;
      }
      return { skipped: false, registryChanged: !!registryDoc };
    });
  }

  async function updateManagedUser(uid, statusValue) {
    if (!db || !ChurchModel.isAdmin(user)) return;
    const roles = selectedRoles(uid);
    if (user && uid === user.uid && (statusValue !== 'approved' || !roles.includes(ChurchModel.ADMINISTRATOR_ROLE_ID))) {
      hooks.showToast('You cannot remove your own administrator access. Ask another administrator.');
      return;
    }
    const verdict = ChurchModel.reviewAdminChange(usersForAdminCheck(), uid, statusValue, roles);
    if (!verdict.ok) {
      hooks.showToast(verdict.error);
      return;
    }
    try {
      await changeUserAccess(uid, statusValue, roles);
      hooks.showToast('User access updated');
    } catch (err) {
      lastError = err.message || 'Could not update that user';
      if (err && (err.code === 'admin-registry-missing' || err.code === 'admin-registry-refused')) hooks.showToast(err.message);
      updateHeader();
    }
  }

  /**
   * Delete users/{uid} from Authorized users. Does not call Firebase Auth delete.
   * Requires published rules that allow audited profile delete (see firestore.rules).
   */
  async function removeManagedUser(uid) {
    if (!db || !auth || !ChurchModel.isAdmin(user)) return;
    const actorUid = auth.currentUser ? auth.currentUser.uid : user.uid;
    const verdict = ChurchModel.reviewUserRemoval(usersForAdminCheck(), uid, actorUid);
    if (!verdict.ok) {
      hooks.showToast(verdict.error);
      return;
    }
    const message = ChurchModel.userRemovalConfirmMessage(verdict.person);
    let confirmed = false;
    try { confirmed = window.confirm(message); } catch (err) { confirmed = false; }
    if (!confirmed) return;

    const ref = db.collection('users').doc(uid);
    const registryRef = db.collection('adminRegistry').doc('app');
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        usage.reads += 1;
        if (!snap.exists) {
          const err = new Error('That account profile is already gone.');
          err.code = 'user-missing';
          throw err;
        }
        const before = ChurchModel.normalizeUser(Object.assign({ uid }, snap.data()));
        if (actorUid === uid) {
          const err = new Error('You cannot remove your own account. Ask another administrator.');
          err.code = 'self-remove';
          throw err;
        }
        const afterRemoval = usersForAdminCheck().filter((person) => person.uid !== uid);
        if (ChurchModel.approvedAdministrators(afterRemoval).length < 1) {
          const err = new Error('The last administrator cannot be removed.');
          err.code = 'last-admin';
          throw err;
        }

        let registryDoc = null;
        let registryRevision = 0;
        if (ChurchModel.isApprovedAdminPerson(before)) {
          const registrySnap = await tx.get(registryRef);
          usage.reads += 1;
          if (!registrySnap.exists || !Array.isArray(registrySnap.data().uids)) {
            const err = new Error('The administrator list is not set up. Use "Set up administrator list" in Authorized users first.');
            err.code = 'admin-registry-missing';
            throw err;
          }
          const demoted = Object.assign({}, before, { status: 'pending', roles: [] });
          const plan = ChurchModel.planAdminRegistryChange(registrySnap.data().uids, uid, before, demoted);
          if (!plan.ok) {
            const err = new Error(plan.error);
            err.code = 'admin-registry-refused';
            throw err;
          }
          registryRevision = Number(registrySnap.data().revision || 0) + 1;
          registryDoc = {
            uids: plan.uids,
            change: plan.change,
            revision: registryRevision,
            updatedAt: new Date().toISOString(),
            updatedBy: actorUid
          };
        }

        const now = new Date().toISOString();
        const revision = Number(snap.data().revision || 0) + 1;
        const entry = ChurchModel.userRemovalAuditEntry(actorUid, before, revision, now);
        tx.set(db.collection('auditLogs').doc(entry.id), auditDoc(entry));
        usage.writes += 1;
        if (registryDoc) {
          tx.set(registryRef, registryDoc);
          usage.writes += 1;
          const registryEntry = ChurchModel.registryAuditEntry(actorUid, registryDoc, registryRevision, now);
          tx.set(db.collection('auditLogs').doc(registryEntry.id), auditDoc(registryEntry));
          usage.writes += 1;
        }
        // Profile only — never Auth.currentUser.delete() or Admin SDK deleteUser.
        tx.delete(ref);
        usage.writes += 1;
      });
      cache.users.delete(uid);
      hooks.showToast('User removed from Authorized users');
      updateHeader();
      renderUsers();
    } catch (err) {
      lastError = err.message || 'Could not remove that user';
      if (err && (err.code === 'admin-registry-missing' || err.code === 'admin-registry-refused' || err.code === 'last-admin' || err.code === 'self-remove' || err.code === 'user-missing')) {
        hooks.showToast(err.message);
      } else {
        hooks.showToast(lastError);
      }
      updateHeader();
    }
  }

  // Create the administrator list, or bring it back in line with the approved
  // administrators. Each registry change names one account and is checked by
  // the rules against that account's own record.
  async function syncAdminRegistry() {
    if (!db || !user || !ChurchModel.isAdmin(user)) return;
    const registryRef = db.collection('adminRegistry').doc('app');
    const actorUid = auth && auth.currentUser ? auth.currentUser.uid : user.uid;
    const approvedAdmin = { status: 'approved', roles: [ChurchModel.ADMINISTRATOR_ROLE_ID] };
    const notAdmin = { status: 'pending', roles: [] };
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(registryRef);
        usage.reads += 1;
        if (snap.exists && Array.isArray(snap.data().uids)) return;
        const now = new Date().toISOString();
        const doc = { uids: [actorUid], revision: 1, updatedAt: now, updatedBy: actorUid };
        tx.set(registryRef, doc);
        const entry = ChurchModel.registryAuditEntry(actorUid, doc, 1, now);
        tx.set(db.collection('auditLogs').doc(entry.id), auditDoc(entry));
        usage.writes += 2;
      });
      for (let guard = 0; guard < ChurchModel.MAX_ADMINISTRATORS * 2; guard += 1) {
        let more = false;
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(registryRef);
          usage.reads += 1;
          const uids = snap.data().uids;
          const drift = ChurchModel.adminRegistryDrift(uids, usersForAdminCheck());
          const uid = drift.missing[0] || drift.extra[0];
          more = false;
          if (!uid) return;
          const adding = drift.missing.length > 0;
          const plan = ChurchModel.planAdminRegistryChange(uids, uid, adding ? notAdmin : approvedAdmin, adding ? approvedAdmin : notAdmin);
          if (!plan.ok) throw new Error(plan.error);
          const revision = Number(snap.data().revision || 0) + 1;
          const now = new Date().toISOString();
          const doc = { uids: plan.uids, change: plan.change, revision, updatedAt: now, updatedBy: actorUid };
          tx.set(registryRef, doc);
          const entry = ChurchModel.registryAuditEntry(actorUid, doc, revision, now);
          tx.set(db.collection('auditLogs').doc(entry.id), auditDoc(entry));
          usage.writes += 2;
          more = true;
        });
        if (!more) break;
      }
      hooks.showToast('Administrator list is up to date');
    } catch (err) {
      lastError = err.message || 'Could not update the administrator list';
      hooks.showToast(err.message || 'Could not update the administrator list');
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

  // The catalog and its audit entry are one commit. The stored document keeps
  // only names and actions per role. Permissions are stored once, in the index
  // that rules enforce, and every screen derives them from that index.
  async function saveRoleCatalog(next, audit, quiet) {
    const check = ChurchModel.validateRoleCatalog(next, { forWrite: true });
    if (!check.ok) {
      hooks.showToast(check.errors[0] || 'Those role settings are not valid');
      return false;
    }
    try {
      const ref = db.collection('roleCatalog').doc('app');
      const stored = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        usage.reads += 1;
        const now = new Date().toISOString();
        const revision = snap.exists ? Number(snap.data().revision || 0) + 1 : 1;
        const payload = Object.assign(ChurchModel.serializeRoleCatalog(check.catalog), {
          revision,
          updatedAt: now,
          updatedBy: user.uid
        });
        tx.set(ref, payload);
        usage.writes += 1;
        const details = audit || {};
        const entry = ChurchModel.roleAuditEntry(user.uid, details.action || 'roles.update', details, now, ChurchModel.catalogAuditId(revision));
        tx.set(db.collection('auditLogs').doc(entry.id), auditDoc(entry));
        usage.writes += 1;
        return payload;
      });
      roleCatalog = ChurchModel.normalizeRoleCatalog(stored) || check.catalog;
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
      applyAccessChange();
    }, (err) => {
      if (token !== sessionToken) return;
      reportListenerError(token, dataEpoch, err, 'Could not read roles');
    });
  }

  let roleNameBuffer = '';

  const AREA_LABELS = {
    members: 'Members',
    families: 'Families',
    services: 'Services',
    attendance: 'Attendance',
    boardMinutes: 'Board minutes',
    legalRecords: 'Legal records',
    reports: 'Reports'
  };
  const ACTION_LABELS = {
    memberImport: 'Member import',
    memberExport: 'Member export (Excel)',
    backupExport: 'Restricted JSON export (not a backup)',
    eligibleExport: 'Eligible voter export',
    officialImport: 'Official JSON import'
  };

  function catalogRoles() {
    return Object.keys(roleCatalog.roles || {}).map((id) => roleCatalog.roles[id]).sort((a, b) => a.name.localeCompare(b.name));
  }

  function selectedCatalogRole() {
    return roleCatalog.roles && selectedRoleId ? roleCatalog.roles[selectedRoleId] : null;
  }

  function rolePermissionSnapshot(permissions, actions) {
    const levels = {};
    const flags = {};
    ChurchModel.PERMISSION_AREAS.forEach((key) => { levels[key] = (permissions && permissions[key]) || 'none'; });
    ChurchModel.ACTION_KEYS.forEach((key) => { flags[key] = !!(actions && actions[key]); });
    return JSON.stringify({ levels, flags });
  }

  function ensureRoleDraft() {
    const role = selectedCatalogRole();
    if (!role) return null;
    if (!roleDraft || roleDraft.id !== role.id) {
      roleDraft = {
        id: role.id,
        permissions: Object.assign({}, role.permissions),
        actions: Object.assign({}, role.actions)
      };
    }
    return roleDraft;
  }

  function roleEditorDirty() {
    const role = selectedCatalogRole();
    if (!role || !roleDraft || roleDraft.id !== role.id) return false;
    return rolePermissionSnapshot(roleDraft.permissions, roleDraft.actions) !== rolePermissionSnapshot(role.permissions, role.actions);
  }

  function discardUnsavedRoleEdits() {
    if (!roleEditorDirty()) return true;
    if (typeof confirm === 'function' && !confirm('This role has unsaved permission changes. Discard them?')) return false;
    roleDraft = null;
    return true;
  }

  function rememberRoleName(host) {
    const input = host && host.querySelector ? host.querySelector('#roleNameInput') : null;
    if (input) roleNameBuffer = input.value;
  }

  function addedRoleId(before, after) {
    return Object.keys((after && after.roles) || {}).find((id) => !before.roles || !before.roles[id]) || '';
  }

  // One outline icon family (24 px grid, 1.75 stroke, round caps). Colour comes from the text.
  const ICON_PATHS = {
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
    pencil: '<path d="m15 5 4 4M5 19l.8-3.6L16.4 4.8a2.1 2.1 0 0 1 3 3L8.8 18.4z"/>',
    trash: '<path d="M4.5 7h15M10 7V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2M6.5 7l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/>',
    alert: '<path d="M12 4 3 19.5h18z"/><path d="M12 10v4.5M12 17.5h.01"/>',
    reset: '<path d="M4 12a8 8 0 1 1 2.3 5.6"/><path d="M4 19.5V15h4.5"/>',
    save: '<path d="M5 4.5h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M8 4.5v5h7v-5M8 20.5v-6h8v6"/>'
  };

  function icon(name) {
    return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + (ICON_PATHS[name] || '') + '</svg>';
  }

  function segmentButtons(roleId, area, current) {
    return '<div class="role-segment segmented" role="group" aria-label="' + htmlEscape(AREA_LABELS[area] || area) + '">' +
      ['none', 'view', 'edit'].map((level) => {
        const on = level === (current || 'none');
        const label = level === 'none' ? 'None' : level === 'view' ? 'View' : 'Edit';
        return '<button type="button" data-role-level="' + roleId + '" data-area="' + area + '" data-level="' + level + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
      }).join('') + '</div>';
  }

  function renderRolesPanel() {
    const host = document.getElementById('rolesPermissionsPanel');
    if (!host) return;
    rememberRoleName(host);
    if (!user || !ChurchModel.isAdmin(user)) {
      host.innerHTML = '';
      return;
    }
    const roles = catalogRoles();
    if (!roles.some((role) => role.id === selectedRoleId)) {
      selectedRoleId = roles.length ? roles[0].id : '';
      roleDraft = null;
    }
    const role = selectedCatalogRole();
    const shown = role && roleDraft && roleDraft.id === role.id ? roleDraft : role;
    const removal = roleRemovalId && roleCatalog.roles[roleRemovalId] ? roleCatalog.roles[roleRemovalId] : null;
    const affected = removal ? ChurchModel.usersWithRole([...cache.users.values()], removal.id) : [];
    const removalHtml = removal ? (
      '<section class="tjc-section" data-tone="danger">' +
      '<h4 class="tjc-section-title">Remove ' + htmlEscape(removal.name) + '</h4>' +
      '<p class="tjc-subtle">Choose reassignment or removal for every person who has this role. Saving deletes the role first, so its grants stop immediately.</p>' +
      (affected.length ? affected.map((person) => {
        const options = [{ id: ChurchModel.ADMINISTRATOR_ROLE_ID, name: 'Administrator' }].concat(roles.filter((role) => role.id !== removal.id));
        return '<div class="role-removal-person">' +
          '<div class="field"><label class="field-label" for="roleDecision_' + person.uid + '">' + htmlEscape(person.displayName || person.email || person.uid) + '</label>' +
          '<select id="roleDecision_' + person.uid + '" class="select" data-role-decision="' + person.uid + '">' +
          '<option value="remove">Remove this assignment</option>' +
          '<option value="reassign">Replace with the checked roles</option></select></div>' +
          '<div class="role-actions-grid">' + options.map((role) =>
            '<label class="check"><input type="checkbox" data-reassign-uid="' + person.uid + '" data-role="' + role.id + '"><span>' + htmlEscape(role.name) + '</span></label>'
          ).join('') + '</div></div>';
      }).join('') : '<p class="tjc-subtle">No accounts currently use this role.</p>') +
      '<div class="role-footer">' +
      '<p class="tjc-subtle">This cannot be undone from here.</p>' +
      '<div class="role-footer-actions">' +
      '<button type="button" class="btn btn-secondary" id="btnCancelRoleRemoval">Cancel</button>' +
      '<button type="button" class="btn btn-danger-solid" id="btnConfirmRoleRemoval">' + icon('trash') + 'Remove role</button>' +
      '</div></div></section>'
    ) : '';
    const dirty = !!(role && roleEditorDirty() && !removal);
    const editorHtml = role && shown && !removal ? (
      '<section class="tjc-section" data-role-editor="' + role.id + '">' +
      '<div class="role-summary">' +
      '<h4 class="tjc-section-title">Function permissions</h4>' +
      '<span class="badge" data-tone="' + (role.predefined ? 'primary' : 'accent') + '">' + (role.predefined ? 'Predefined' : 'Custom') + '</span>' +
      (dirty ? '<span class="badge" data-tone="warning" data-role-dirty="1">' + icon('alert') + 'Unsaved permission changes</span>' : '') +
      '<span class="role-id">' + htmlEscape(role.id) + '</span></div>' +
      '<p class="tjc-subtle">Set None, View, or Edit for each area. When a person has several roles, the higher level applies.</p>' +
      '<div class="role-grid">' + ChurchModel.PERMISSION_AREAS.map((area) =>
        '<div class="role-row"><span class="role-row-label">' + (AREA_LABELS[area] || area) + '</span>' +
        segmentButtons(role.id, area, shown.permissions[area]) + '</div>'
      ).join('') + '</div>' +
      '<div class="tjc-section"><h5 class="tjc-section-title">Imports and exports</h5>' +
      '<p class="tjc-subtle" data-export-note="1">Only an Administrator can take a complete backup. A restricted JSON export holds just the records this role can read, is named and marked as restricted, and cannot be imported as official data.</p>' +
      '<div class="role-actions-grid">' + ChurchModel.ACTION_KEYS.map((key) =>
        '<label class="check"><input type="checkbox" data-role-action="' + role.id + '" data-action="' + key + '"' + (shown.actions[key] ? ' checked' : '') + '><span>' + (ACTION_LABELS[key] || key) + '</span></label>'
      ).join('') + '</div></div>' +
      '<div class="role-actions role-footer">' +
      '<p class="tjc-subtle">' + (dirty ? 'Changes are not saved until you choose Save permissions.' : 'Permissions apply on each person&#39;s next request.') + '</p>' +
      '<div class="role-footer-actions">' +
      '<button type="button" id="btnResetRoleDefaults" class="btn btn-secondary"' + (role.predefined ? '' : ' disabled') + '>' + icon('reset') + 'Reset defaults</button>' +
      '<button type="button" id="btnSaveRolePermissions" class="btn btn-primary">' + icon('save') + 'Save permissions</button>' +
      '</div></div></section>'
    ) : '';
    const nameHtml = roleNameMode && !removal ? (
      '<div class="tjc-section">' +
      '<div class="field"><label class="field-label" for="roleNameInput">' + (roleNameMode === 'rename' ? 'New display name' : 'Name for the new role') + '</label>' +
      '<input id="roleNameInput" class="input" value="' + htmlEscape(roleNameBuffer) + '"></div>' +
      '<div class="role-footer-actions role-name-actions">' +
      '<button type="button" id="btnCancelRoleName" class="btn btn-secondary btn-sm">Cancel</button>' +
      '<button type="button" id="btnApplyRoleName" class="btn btn-primary btn-sm">' + (roleNameMode === 'rename' ? 'Save name' : 'Add role') + '</button>' +
      '</div></div>'
    ) : '';
    const indexNoticeHtml = roleCatalog.indexInitialized === false ? (
      '<section class="alert alert-spaced" data-index-notice="1">' + icon('alert') +
      '<div><p>The enforced permission index is not initialized. Until it is, only administrators can open church records, even though the roles below show permissions. Initializing stores exactly the permissions shown here.</p>' +
      '<button type="button" id="btnInitPermissionIndex" class="btn btn-secondary btn-sm alert-action">Initialize permission index</button></div></section>'
    ) : '';
    host.innerHTML = '<div class="role-head">' +
      '<h3>Roles &amp; Permissions</h3>' +
      '<p class="tjc-subtle">Names can change. The role id stays the same. Multiple roles combine.</p></div>' +
      '<div class="role-protected">' + icon('lock') + '<strong>Administrator</strong>' +
      '<span class="badge" data-tone="primary">Protected</span>' +
      '<span>Full access. The last administrator cannot be removed or disabled.</span></div>' +
      indexNoticeHtml +
      '<div class="field role-picker">' +
      '<label for="roleSelect" class="field-label role-select-label">Select role to manage</label>' +
      '<div class="role-toolbar">' +
      '<select id="roleSelect" class="select role-select">' + roles.map((item) =>
        '<option value="' + item.id + '"' + (item.id === selectedRoleId ? ' selected' : '') + '>' + htmlEscape(item.name) + '</option>'
      ).join('') + '</select>' +
      '<button type="button" id="btnCreateRole" class="btn btn-secondary btn-sm">' + icon('plus') + 'Create</button>' +
      '<button type="button" id="btnDuplicateRole" class="btn btn-secondary btn-sm">' + icon('copy') + 'Duplicate</button>' +
      '<button type="button" id="btnRenameRole" class="btn btn-secondary btn-sm">' + icon('pencil') + 'Rename</button>' +
      '<button type="button" id="btnRemoveRole" class="role-remove-btn btn btn-danger btn-sm">' + icon('trash') + 'Remove</button></div></div>' +
      nameHtml +
      editorHtml +
      removalHtml;
    host.querySelector('#btnInitPermissionIndex')?.addEventListener('click', () => {
      saveRoleCatalog(roleCatalog, { action: 'roles.index.init' });
    });
    host.querySelector('#roleSelect')?.addEventListener('change', () => switchSelectedRole(host.querySelector('#roleSelect').value));
    host.querySelector('#btnCreateRole')?.addEventListener('click', () => beginRoleName('create'));
    host.querySelector('#btnDuplicateRole')?.addEventListener('click', () => duplicateSelectedRole());
    host.querySelector('#btnRenameRole')?.addEventListener('click', () => beginRoleName('rename'));
    host.querySelector('#btnRemoveRole')?.addEventListener('click', () => beginRoleRemoval());
    host.querySelector('#btnApplyRoleName')?.addEventListener('click', () => applyRoleName(host));
    host.querySelector('#btnCancelRoleName')?.addEventListener('click', () => {
      roleNameMode = '';
      renderRolesPanel();
    });
    host.querySelectorAll('[data-role-level]').forEach((btn) => btn.addEventListener('click', () => {
      const draft = ensureRoleDraft();
      if (!draft) return;
      draft.permissions[btn.getAttribute('data-area')] = btn.getAttribute('data-level');
      renderRolesPanel();
    }));
    host.querySelectorAll('[data-role-action]').forEach((box) => box.addEventListener('change', () => {
      const draft = ensureRoleDraft();
      if (!draft) return;
      draft.actions[box.getAttribute('data-action')] = !!box.checked;
      renderRolesPanel();
    }));
    host.querySelector('#btnSaveRolePermissions')?.addEventListener('click', () => saveConfiguredRole());
    host.querySelector('#btnResetRoleDefaults')?.addEventListener('click', () => resetSelectedRole());
    host.querySelector('#btnCancelRoleRemoval')?.addEventListener('click', () => {
      roleRemovalId = '';
      renderRolesPanel();
    });
    host.querySelector('#btnConfirmRoleRemoval')?.addEventListener('click', () => confirmRoleRemoval());
  }

  function switchSelectedRole(nextId) {
    if (!nextId || nextId === selectedRoleId) return;
    if (!discardUnsavedRoleEdits()) {
      renderRolesPanel();
      return;
    }
    selectedRoleId = nextId;
    roleRemovalId = '';
    roleNameMode = '';
    renderRolesPanel();
  }

  function beginRoleName(mode) {
    if (!discardUnsavedRoleEdits()) return;
    if (mode === 'rename' && !selectedCatalogRole()) {
      hooks.showToast('Choose a role to rename');
      return;
    }
    roleRemovalId = '';
    roleNameMode = mode;
    roleNameBuffer = mode === 'rename' ? selectedCatalogRole().name : '';
    renderRolesPanel();
  }

  async function applyRoleName(host) {
    const input = host.querySelector('#roleNameInput');
    const name = input ? input.value : roleNameBuffer;
    if (roleNameMode === 'rename') {
      const renamed = ChurchModel.renameRole(roleCatalog, selectedRoleId, name);
      if (!renamed.ok) { hooks.showToast(renamed.errors[0]); return; }
      const saved = await saveRoleCatalog(renamed.catalog, { action: 'roles.rename', roleId: selectedRoleId });
      if (!saved) return;
      roleNameMode = '';
      roleDraft = null;
      renderRolesPanel();
      return;
    }
    const before = roleCatalog;
    const created = ChurchModel.createCustomRole(before, name);
    if (!created.ok) { hooks.showToast(created.errors[0]); return; }
    const newId = addedRoleId(before, created.catalog);
    const saved = await saveRoleCatalog(created.catalog, { action: 'roles.create', roleId: newId });
    if (!saved) return;
    selectedRoleId = newId;
    roleNameMode = '';
    roleDraft = null;
    renderRolesPanel();
  }

  async function duplicateSelectedRole() {
    if (!selectedCatalogRole()) { hooks.showToast('Choose a role to duplicate'); return; }
    if (!discardUnsavedRoleEdits()) return;
    const sourceId = selectedRoleId;
    const duplicated = ChurchModel.duplicateRole(roleCatalog, sourceId);
    if (!duplicated.ok) { hooks.showToast(duplicated.errors[0]); return; }
    const newId = addedRoleId(roleCatalog, duplicated.catalog);
    const saved = await saveRoleCatalog(duplicated.catalog, { action: 'roles.duplicate', sourceId, roleId: newId });
    if (!saved) return;
    selectedRoleId = newId;
    roleNameMode = '';
    roleRemovalId = '';
    roleDraft = null;
    renderRolesPanel();
  }

  function beginRoleRemoval() {
    if (!selectedCatalogRole()) { hooks.showToast('Choose a role to remove'); return; }
    if (!discardUnsavedRoleEdits()) return;
    roleNameMode = '';
    roleRemovalId = selectedRoleId;
    renderRolesPanel();
  }

  async function resetSelectedRole() {
    const role = selectedCatalogRole();
    if (!role || !role.predefined) {
      hooks.showToast('Only a predefined role can be reset');
      return;
    }
    if (!discardUnsavedRoleEdits()) return;
    const reset = ChurchModel.resetPredefinedRole(roleCatalog, role.id);
    if (!reset.ok) { hooks.showToast(reset.errors[0]); return; }
    const saved = await saveRoleCatalog(reset.catalog, { action: 'roles.reset', roleId: role.id });
    if (!saved) return;
    roleDraft = null;
    renderRolesPanel();
  }

  async function saveConfiguredRole() {
    const draft = ensureRoleDraft();
    if (!draft) { hooks.showToast('Choose a role to save'); return; }
    const configured = ChurchModel.configureRole(roleCatalog, draft.id, draft.permissions, draft.actions);
    if (!configured.ok) { hooks.showToast(configured.errors[0]); return; }
    const saved = await saveRoleCatalog(configured.catalog, { action: 'roles.configure', roleId: draft.id });
    if (!saved) return;
    roleDraft = null;
    renderRolesPanel();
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
      try {
        await updateUserRoles(write.uid, person.status, write.roles);
      } catch (err) {
        hooks.showToast(err.message || 'Could not update that account after the role was removed.');
      }
    }
    roleRemovalId = '';
    renderRolesPanel();
    hooks.showToast('Role removed and its grants revoked');
  }

  async function updateUserRoles(uid, statusValue, roles) {
    return changeUserAccess(uid, statusValue, roles);
  }

  function serverDocs() {
    const docs = {};
    for (const name of COLLECTION_NAMES) {
      cache[name].forEach((data, id) => { docs[name + '/' + id] = data; });
    }
    cache.settings.forEach((data, id) => { docs['settings/' + id] = data; });
    return docs;
  }

  // A service's attendance is known once the live attendance range has delivered its first
  // snapshot and the service falls inside that range, or its own listener has started.
  // Until then the service is left unmarked rather than shown with zero people present.
  function attendanceKnownFor(service) {
    if (!service) return false;
    if (loadedAttendanceServices.has(service.id)) return true;
    return !!(rangeSynced && coveredFrom && service.date && service.date >= coveredFrom);
  }

  function serverState() {
    const remote = ChurchModel.stateFromServerDocs(serverDocs(), hooks.freshState());
    for (const service of remote.services || []) {
      if (!attendanceKnownFor(service)) continue;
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

  // Verification compares the file with the records the database sends back. The
  // comparison only means something once those records have arrived, so it waits
  // for every imported document to be present in the live data. If they never
  // arrive within the time limit, verification runs anyway and reports the gaps.
  const VERIFY_WAIT_MS = 20000;

  function verifyStillWaiting(pending) {
    if (Date.now() - pending.since >= VERIFY_WAIT_MS) return false;
    const source = pending.source || {};
    for (const name of ['members', 'families', 'services', 'boardMinutes']) {
      if (!cache[name]) continue;
      for (const item of (source[name] || [])) {
        if (item && item.id && !cache[name].has(item.id)) return true;
      }
    }
    const wantsSettings = (source.serviceTypes && source.serviceTypes.length) || (source.membershipCategories && source.membershipCategories.length);
    if (wantsSettings && ChurchModel.canRead(user, 'settings', roleCatalog) && !cache.settings.has('app')) return true;
    return false;
  }

  function renderApp(options) {
    keepAttendanceUi = !!(options && options.keepAttendance);
    hooks.render();
    keepAttendanceUi = false;
    applyRoleGuards();
    updateHeader();
    if (pendingVerify && !verifyStillWaiting(pendingVerify)) {
      const check = ChurchModel.verifyImport(pendingVerify.source, hooks.getState());
      pendingVerify = null;
      if (check.ok) hooks.showToast('Import verified. Counts and relationships match the file.');
      else hooks.showToast('Import saved, but verification found differences. Export a backup and review before relying on it.');
      lastError = check.ok ? '' : check.errors.slice(0, 3).join(' ');
      updateHeader();
    }
  }

  // The earliest service date that the live attendance range does not cover yet, or ''.
  function attendanceRangeNeeded() {
    if (!db || !user || !ChurchModel.userIsApproved(user)) return '';
    if (!ChurchModel.canRead(user, 'attendance', roleCatalog)) return '';
    let earliest = '';
    cache.services.forEach((service) => {
      if (service && service.date && (!earliest || service.date < earliest)) earliest = service.date;
    });
    if (!earliest) return '';
    if (rangeSynced && coveredFrom && earliest >= coveredFrom) return '';
    if (rangeFailedFrom && earliest >= rangeFailedFrom) return '';
    return earliest;
  }

  // Services that arrive after the first load (another browser added or imported them) may be
  // earlier than anything covered so far. Start or widen the live range, then apply the
  // snapshot once the attendance for those services has arrived.
  function requestAttendanceRange(from) {
    if (rangePending) return;
    rangePending = ensureAttendanceLive(from).then(
      () => { rangeFailedFrom = ''; },
      () => { rangeFailedFrom = from; }
    ).then(() => {
      rangePending = null;
      if (ready && !snapshotPaused) applyServerSnapshot();
      else buffered = true;
    });
  }

  function applyServerSnapshot() {
    const needed = attendanceRangeNeeded();
    if (needed) {
      requestAttendanceRange(needed);
      return;
    }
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
    if (attendanceRangeUnsub) {
      try { attendanceRangeUnsub(); } catch (err) { /* already stopped */ }
      attendanceRangeUnsub = null;
    }
    rangeSynced = false;
    rangeStarting = null;
    rangePending = null;
    rangeFailedFrom = '';
    coveredFrom = '';
    coveredTo = '';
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
    selectedRoleId = '';
    roleDraft = null;
    roleNameMode = '';
    roleNameBuffer = '';
  }

  function listenerIsCurrent(token, epoch) {
    return token === sessionToken && epoch === dataEpoch;
  }

  function permissionFailure(err) {
    const code = String((err && err.code) || '');
    const message = (err && err.message) || '';
    return code === 'permission-denied' || code === 'unauthenticated' || /permission/i.test(message);
  }

  function surfaceListenerError(err, fallback) {
    lastError = (err && err.message) || fallback;
    status = 'error';
    updateHeader();
  }

  // What this account may read and do. Two profiles with the same signature need
  // exactly the same listeners.
  function accessSignature(profile, catalog) {
    if (!profile || !ChurchModel.userIsApproved(profile)) return 'none';
    return JSON.stringify({
      admin: ChurchModel.isAdmin(profile),
      reads: COLLECTION_NAMES.concat(['settings', 'users', 'roleCatalog']).map((name) => ChurchModel.canRead(profile, name, catalog)),
      ui: ChurchModel.uiAccess(profile, catalog)
    });
  }

  function showUnapproved() {
    if (catalogUnsub) {
      try { catalogUnsub(); } catch (err) { /* already stopped */ }
      catalogUnsub = null;
    }
    stopDataListeners();
    clearPrivateState();
    showGate(user && user.status === 'disabled'
      ? 'This account is disabled.'
      : 'Signed in, but this account is not approved.',
      'An administrator grants access from Settings after the first sign-in. Unapproved accounts cannot read church records.');
    updateHeader();
  }

  // This account's own access changed while the app is open (a role was removed,
  // a role was edited, or the account was demoted). Listeners that need the old
  // access are dropped with the records they delivered, then rebuilt for the new access.
  function applyAccessChange() {
    const accessNow = ChurchModel.uiAccess(user, roleCatalog);
    stopDataListeners();
    clearPrivateState();
    if (!accessNow.viewRecords) {
      showGate('This account cannot view church records.', 'An administrator assigns access from Settings > Roles & Permissions.');
      updateHeader();
      return;
    }
    startDataListeners();
  }

  // A refusal can reach a listener a moment before this account's own profile or
  // role snapshot does. The server copy decides: if this account's access really
  // changed, rebuild for the new access. Otherwise the refusal is unexpected and
  // is shown, never hidden.
  async function confirmPermissionFailure(token, epoch, err, fallback) {
    try {
      const uid = user.uid;
      const [profileSnap, catalogSnap] = await Promise.all([
        db.collection('users').doc(uid).get({ source: 'server' }),
        db.collection('roleCatalog').doc('app').get({ source: 'server' })
      ]);
      if (!listenerIsCurrent(token, epoch) || !user) return;
      usage.reads += 2;
      const fresh = ChurchModel.normalizeUser(profileSnap.exists ? { uid: profileSnap.id, ...profileSnap.data() } : { status: 'pending' }, {
        uid,
        email: user.email,
        displayName: user.displayName
      });
      const parsed = catalogSnap.exists ? ChurchModel.normalizeRoleCatalog(catalogSnap.data()) : null;
      const freshCatalog = parsed || roleCatalog;
      if (accessSignature(fresh, freshCatalog) !== accessSignature(user, roleCatalog)) {
        user = fresh;
        roleCatalog = freshCatalog;
        updateHeader();
        if (ChurchModel.userIsApproved(user)) applyAccessChange();
        else showUnapproved();
        return;
      }
    } catch (checkErr) {
      // The server copy could not be read. The original refusal is reported below.
    }
    if (!listenerIsCurrent(token, epoch)) return;
    surfaceListenerError(err, fallback);
  }

  function reportListenerError(token, epoch, err, fallback) {
    if (!listenerIsCurrent(token, epoch)) return;
    if (permissionFailure(err)) {
      // Signed out or not approved: records are already cleared, so this is expected.
      if (!user || !ChurchModel.userIsApproved(user)) return;
      confirmPermissionFailure(token, epoch, err, fallback);
      return;
    }
    surfaceListenerError(err, fallback);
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
    adminRegistry = null;
    revisions = {};
    acked = null;
    pendingVerify = null;
    editSessions.clear();
    loadedAttendanceServices.clear();
    coveredFrom = '';
    coveredTo = '';
    rangeSynced = false;
    rangeStarting = null;
    rangePending = null;
    rangeFailedFrom = '';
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
      unsubs.push(db.collection('adminRegistry').doc('app').onSnapshot((snap) => {
        if (!listenerIsCurrent(token, epoch)) return;
        usage.reads += 1;
        adminRegistry = snap.exists ? snap.data() : null;
        renderUsers();
      }, (err) => reportListenerError(token, epoch, err, 'Could not read the administrator list')));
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

  // Starts one live attendance listener for every service dated on or after `from`. The first
  // snapshot is the full set; later snapshots carry only what changed, so recording or
  // importing attendance in another browser reaches this one without a refresh.
  function startAttendanceRange(from) {
    const token = sessionToken;
    const epoch = dataEpoch;
    return new Promise((resolve, reject) => {
      let unsub = null;
      let first = true;
      let adopted = false;
      const adopt = () => {
        if (adopted || !unsub) return;
        adopted = true;
        const previous = attendanceRangeUnsub;
        attendanceRangeUnsub = unsub;
        if (previous) { try { previous(); } catch (err) { /* already stopped */ } }
      };
      unsub = db.collection('attendance').where('serviceDate', '>=', from).onSnapshot((snap) => {
        if (!listenerIsCurrent(token, epoch)) {
          if (unsub) { try { unsub(); } catch (err) { /* already stopped */ } }
          if (first) { first = false; resolve(); }
          return;
        }
        if (!first) {
          onSnapshot('attendance', snap);
          return;
        }
        first = false;
        usage.reads += snap.size;
        // Rows that disappeared while no listener covered them are dropped before the new set is read in.
        const seen = new Set();
        snap.forEach((doc) => seen.add(doc.id));
        cache.attendance.forEach((row, id) => {
          if (row && row.serviceDate && row.serviceDate >= from && !seen.has(id)) cache.attendance.delete(id);
        });
        snap.forEach((doc) => cache.attendance.set(doc.id, doc.data()));
        coveredFrom = from;
        coveredTo = '9999-12-31';
        rangeSynced = true;
        adopt();
        resolve();
      }, (err) => {
        if (first) {
          first = false;
          reject(err);
          return;
        }
        reportListenerError(token, epoch, err, 'Attendance sync failed');
      });
      adopt();
    });
  }

  async function ensureAttendanceLive(from) {
    if (rangeSynced && coveredFrom && from >= coveredFrom) return;
    if (rangeStarting) {
      try { await rangeStarting; } catch (err) { /* the new attempt below reports its own failure */ }
      if (rangeSynced && coveredFrom && from >= coveredFrom) return;
    }
    const start = coveredFrom && coveredFrom < from ? coveredFrom : from;
    const attempt = startAttendanceRange(start);
    rangeStarting = attempt;
    try {
      await attempt;
    } finally {
      if (rangeStarting === attempt) rangeStarting = null;
    }
  }

  // `from` is the earliest service date to cover. The upper bound is always open, so services
  // dated later are covered as they are added. `force` also re-reads the range once, which an
  // import uses so verification compares the saved attendance rather than a placeholder.
  async function ensureRange(from, to, options) {
    if (!db || !from) return;
    if (!user || !ChurchModel.userIsApproved(user)) return;
    // Attendance is only requested for accounts allowed to read it. A role that can
    // view services but not attendance simply has no attendance to load.
    if (!ChurchModel.canRead(user, 'attendance', roleCatalog)) return;
    const token = sessionToken;
    const epoch = dataEpoch;
    await ensureAttendanceLive(from);
    if (!listenerIsCurrent(token, epoch)) return;
    if (options && options.force) {
      const upper = to || '9999-12-31';
      const snap = await db.collection('attendance').where('serviceDate', '>=', from).where('serviceDate', '<=', upper).get();
      if (!listenerIsCurrent(token, epoch)) return;
      usage.reads += snap.size;
      snap.forEach((doc) => cache.attendance.set(doc.id, doc.data()));
      if (ready && !snapshotPaused) applyServerSnapshot();
    }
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
      const auditRef = result.audit && result.writes.length && ChurchModel.canAppendAudit(user)
        ? db.collection('auditLogs').doc(result.audit.id)
        : null;
      for (const write of result.writes) {
        const ref = refs[write.collection + '/' + write.id] || db.collection(write.collection).doc(String(write.id));
        if (write.type === 'set') tx.set(ref, write.data);
        else if (write.type === 'delete') tx.delete(ref);
        else tx.update(ref, write.data);
        usage.writes += 1;
        if (write.data && write.data.revision) revisions[write.collection + '/' + write.id] = write.data.revision;
      }
      if (auditRef) {
        tx.set(auditRef, Object.assign({}, result.audit, { serverAt: serverStamp() }));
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
    if (item.collection === 'members' || item.collection === 'memberVoting') write((local.members || []).find((row) => row.id === item.id));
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
    const ops = ChurchModel.dropBlankVotingOps(user,
      ChurchModel.planWrites(acked || ChurchModel.emptyShell(), savingState, revisions, editSessionList()).ops,
      roleCatalog);
    if (!ops.length) {
      releaseSessions(pinnedAtStart);
      status = 'saved';
      lastError = '';
      toastArmed = false;
      toastQueue.length = 0;
      updateHeader();
      return;
    }
    const denied = ChurchModel.deniedOps(user, ops, roleCatalog);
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
    if (!firebaseReady()) {
      throw new Error(firebaseInitError || 'Firebase is still starting. Wait for Sign in with Google, or press Retry connection.');
    }
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await auth.signInWithPopup(provider);
  }

  // Auth emulator review accounts created through the on-page test email form.
  const EMULATOR_REVIEW_PASSWORD = 'emulator-test';

  function usingAuthEmulator() {
    return !!(emulator || (auth && auth.emulatorConfig));
  }

  function providerIdsOf(firebaseUser) {
    return (firebaseUser && Array.isArray(firebaseUser.providerData) ? firebaseUser.providerData : [])
      .map((p) => (p && p.providerId) || '')
      .filter(Boolean);
  }

  // Emulator step-up must keep the same UID/roles. Never open the Auth Emulator
  // Google account picker here — it often reports "No Google.com accounts exist"
  // even when the signed-in administrator is a password (or Google) emulator user.
  async function reauthenticateEmulatorAdministrator(current) {
    const beforeUid = current.uid;
    const email = String(current.email || '').trim();
    const providers = providerIdsOf(current);
    const hasPassword = providers.indexOf('password') >= 0;
    const googleProvider = (current.providerData || []).find((p) => p && p.providerId === 'google.com');

    if (hasPassword || !googleProvider) {
      if (!email) {
        throw new Error('Emulator administrator re-authentication needs an email on the signed-in account.');
      }
      if (!firebase.auth.EmailAuthProvider || typeof firebase.auth.EmailAuthProvider.credential !== 'function') {
        throw new Error('Email re-authentication is unavailable in this browser.');
      }
      const emailCred = firebase.auth.EmailAuthProvider.credential(email, EMULATOR_REVIEW_PASSWORD);
      if (typeof current.reauthenticateWithCredential === 'function') {
        await current.reauthenticateWithCredential(emailCred);
      } else {
        await auth.signInWithEmailAndPassword(email, EMULATOR_REVIEW_PASSWORD);
      }
    } else {
      // Same Google.com emulator identity via credential JSON (no account-picker popup).
      const providerUid = String((googleProvider && googleProvider.uid) || beforeUid);
      const payload = JSON.stringify({
        sub: providerUid,
        email: email || String((googleProvider && googleProvider.email) || ''),
        email_verified: true
      });
      const googleCred = firebase.auth.GoogleAuthProvider.credential(payload);
      if (typeof current.reauthenticateWithCredential === 'function') {
        await current.reauthenticateWithCredential(googleCred);
      } else if (typeof auth.signInWithCredential === 'function') {
        await auth.signInWithCredential(googleCred);
      } else {
        throw new Error('Emulator Google re-authentication is unavailable in this browser.');
      }
    }

    const after = auth.currentUser;
    if (!after) throw new Error('Emulator re-authentication did not finish.');
    if (after.uid !== beforeUid) {
      throw new Error('Emulator re-authentication must keep the same administrator UID. Save cancelled.');
    }
    return after;
  }

  // Step-up check before confirming on-device member-info saves.
  // Production: Google reauth for the signed-in administrator. Emulator: same UID via credential.
  // Never a shared administrator password in production.
  async function reauthenticateAdministrator(expectedUid) {
    if (!firebaseReady()) {
      throw new Error(firebaseInitError || 'Firebase is still starting. Wait a moment, then try again.');
    }
    const current = auth && auth.currentUser;
    if (!current) throw new Error('Sign in as an administrator before confirming this save.');
    const expected = String(expectedUid || '').trim();
    if (expected && current.uid !== expected) {
      throw new Error('Re-authenticate with the same administrator account that started collection mode.');
    }
    if (!user || !ChurchModel.isAdmin(user)) {
      throw new Error('Only an approved administrator can confirm this save.');
    }

    if (usingAuthEmulator()) {
      await reauthenticateEmulatorAdministrator(current);
    } else {
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      if (typeof current.reauthenticateWithPopup === 'function') {
        await current.reauthenticateWithPopup(provider);
      } else {
        await auth.signInWithPopup(provider);
      }
    }

    const after = auth.currentUser;
    if (!after) throw new Error('Re-authentication did not finish.');
    if (expected && after.uid !== expected) {
      throw new Error('Re-authentication used a different Google account. Use the same administrator account.');
    }
    if (after.uid !== current.uid) {
      throw new Error('Re-authentication switched accounts. Use the same administrator account.');
    }
    if (!user || !ChurchModel.isAdmin(user) || user.uid !== after.uid) {
      throw new Error('Only an approved administrator can confirm this save.');
    }
    return after;
  }

  // The Auth emulator stores the finished Google sign-in in the emulator
  // page's own storage, then asks this page to read it through an iframe.
  // iPad Safari blocks that iframe, so the app comes back with no account.
  // A test email talks to the emulator directly from this page.
  async function signInEmulatorAccount(email, displayName) {
    if (!firebaseReady()) {
      throw new Error(firebaseInitError || 'Firebase is still starting. Wait a moment, or press Retry connection.');
    }
    const address = String(email || '').trim();
    const name = String(displayName || '').trim();
    if (!address || address.indexOf('@') < 1) throw new Error('Enter a test email that includes @.');
    const password = EMULATOR_REVIEW_PASSWORD;
    let signed;
    try {
      signed = await auth.signInWithEmailAndPassword(address, password);
    } catch (err) {
      const code = err && err.code;
      if (code !== 'auth/user-not-found' && code !== 'auth/invalid-credential' && code !== 'auth/wrong-password') throw err;
      try {
        signed = await auth.createUserWithEmailAndPassword(address, password);
      } catch (createErr) {
        if (createErr && createErr.code === 'auth/email-already-in-use') {
          throw new Error('That email is already in the emulator from the Google sign-in page. Use a different test email.');
        }
        throw createErr;
      }
    }
    if (name && signed && signed.user && signed.user.updateProfile) {
      try { await signed.user.updateProfile({ displayName: name }); } catch (err) { /* the email account is already signed in */ }
    }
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
    hideControl('tabOverview', !access.viewRecords);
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
    hideControl('btnAddMember', !access.editMembers);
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
    // Only administrators take complete backups. Anyone else with the export
    // action gets a restricted export, and the buttons say so.
    if (access.backupExport) {
      setLabel('btnCloudExport', access.completeBackup ? 'Download complete backup JSON' : 'Download restricted export JSON (not a backup)');
      setLabel('btnExportDatedBackup', access.completeBackup ? 'Export dated backup' : 'Export restricted data (not a backup)');
      setLabel('btnExportUnsavedChanges', access.completeBackup ? 'Export unsaved changes' : 'Export unsaved changes (restricted)');
      setLabel('btnIpadExportJson', access.completeBackup ? 'Export JSON' : 'Export restricted JSON (not a backup)');
    }
    hideControl('cloudImportPanel', !access.showSettings);
    hideControl('cloudInviteUsersPanel', !access.showSettings);
    hideControl('memberInfoIntakePanel', !access.showSettings);
    hideControl('cloudUsersPanel', !access.showSettings);
    const settingsTab = document.getElementById('tabSettings');
    if (!roleGuardSwitching && settingsTab && !access.showSettings && typeof settingsTab.getAttribute === 'function' && settingsTab.getAttribute('aria-selected') === 'true') {
      const servicesBtn = document.querySelector('.tab-btn[data-tab="overview"]') || document.querySelector('.tab-btn[data-tab="services"]');
      if (servicesBtn && typeof servicesBtn.click === 'function') {
        roleGuardSwitching = true;
        try { servicesBtn.click(); } finally { roleGuardSwitching = false; }
      }
    }
    if (access.editServices) setFormEnabled('serviceForm', true);
    if (access.editMembers) setFormEnabled('memberForm', true);
  }

  function setLabel(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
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

  // Attendance is not part of the live service listeners. After an import it is read
  // from the database for the imported services, so verification compares the
  // saved attendance rather than an empty placeholder.
  async function loadImportedAttendance(source) {
    const services = (source && source.services) || [];
    const dates = services.map((service) => service && service.date).filter(Boolean).sort();
    if (!dates.length) return;
    await ensureRange(dates[0], dates[dates.length - 1], { force: true });
    services.forEach((service) => { if (service && service.id) loadedAttendanceServices.add(service.id); });
  }

  async function commitImport(dryRun) {
    if (!ChurchModel.canWrite(user, 'migration', roleCatalog)) {
      hooks.showToast('Your role cannot import official JSON.');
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
    if (ChurchModel.deniedOps(user, plan.ops, roleCatalog).length) {
      hooks.showToast('Your role cannot write every record in this file. Nothing was imported.');
      return;
    }
    snapshotPaused = true;
    try {
      for (const group of ChurchModel.partitionOps(plan.ops)) {
        await commitGroup(group, true);
      }
      await loadImportedAttendance(report.state);
      const waiting = { source: report.state, since: Date.now() };
      pendingVerify = waiting;
      // If the records never arrive, run the check at the time limit so the gap is reported.
      if (typeof setTimeout === 'function') {
        setTimeout(() => { if (pendingVerify === waiting && ready && !snapshotPaused) applyServerSnapshot(); }, VERIFY_WAIT_MS + 250);
      }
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
      if (!firebaseReady()) {
        showGate('Firebase is not ready yet.', firebaseInitError || 'Wait for the connection to finish, or press Retry connection.');
        return;
      }
      signIn().catch((err) => {
        lastError = (err && (err.message || err.code)) || 'Google sign-in failed';
        showGate('Google sign-in did not finish.', lastError);
      });
    });
    document.getElementById('emulatorSignIn')?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!firebaseReady()) {
        showGate('Firebase is not ready yet.', firebaseInitError || 'Wait for the connection to finish, or press Retry connection.');
        return;
      }
      const email = document.getElementById('emulatorEmail');
      const name = document.getElementById('emulatorName');
      showGate('Signing in to the local emulator…', 'Checking this test email.');
      signInEmulatorAccount(email && email.value, name && name.value).catch((err) => {
        lastError = (err && (err.message || err.code)) || 'Emulator sign-in failed';
        showGate('Emulator sign-in did not finish.', lastError);
      });
    });
    document.getElementById('btnFirebaseRetry')?.addEventListener('click', () => {
      startFirebase().catch((err) => {
        setFirebaseInit('failed', (err && err.message) || 'Firebase did not start.');
        showGate('Firebase did not start.', firebaseInitError);
      });
    });
    bindAccountMenu();
    document.getElementById('btnCloudSignOut')?.addEventListener('click', () => {
      closeAccountMenu(false);
      signOut();
    });
    document.getElementById('btnGateSignOut')?.addEventListener('click', () => signOut());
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

  let authListenerBound = false;

  async function startFirebase() {
    setFirebaseInit('loading');
    showGate('Starting Firebase…', emulator
      ? 'Loading the local emulator connection.'
      : 'Loading the church cloud connection.');
    await loadScript('https://www.gstatic.com/firebasejs/' + SDK + '/firebase-app-compat.js');
    await loadScript('https://www.gstatic.com/firebasejs/' + SDK + '/firebase-auth-compat.js');
    await loadScript('https://www.gstatic.com/firebasejs/' + SDK + '/firebase-firestore-compat.js');
    if (typeof firebase === 'undefined' || !firebase.auth || !firebase.firestore) {
      throw new Error('The Firebase SDK loaded incompletely. Check the network connection to gstatic.com, then press Retry connection.');
    }
    const config = emulator ? DEMO_CONFIG : window.FIREBASE_WEB_CONFIG;
    if (!config || !config.projectId) {
      const detail = 'Add firebase-config.js from the church project (projectId tjckw-service-membership), or open with ?emulator=1 for local testing.';
      setFirebaseInit('failed', detail);
      showGate('Firebase is not configured yet.', detail);
      return false;
    }
    if (!firebase.apps.length) firebase.initializeApp(config);
    auth = firebase.auth();
    db = firebase.firestore();
    if (!auth || typeof auth.signInWithPopup !== 'function') {
      throw new Error('Firebase Auth did not initialize. Press Retry connection.');
    }
    if (emulator) {
      auth.useEmulator(emulatorAuthUrl(), { disableWarnings: true });
      db.useEmulator(emulatorHostname(), 8080);
      if (auth.getRedirectResult) {
        auth.getRedirectResult().catch((err) => {
          authFailure = (err && (err.message || err.code)) || 'The emulator rejected the sign-in.';
          showGate('Sign-in did not finish.', authFailure);
        });
      }
    }
    if (!authListenerBound) {
      authListenerBound = true;
      auth.onAuthStateChanged(async (firebaseUser) => {
        invalidateSession();
        const token = sessionToken;
        user = null;
        clearPrivateState();
        lastError = '';
        if (!firebaseUser) {
          showGate(authFailure ? 'Sign-in did not finish.' : 'Sign in with an authorized Google account.', authFailure || signedOutDetail());
          updateHeader();
          return;
        }
        authFailure = '';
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
          const previous = user;
          user = ChurchModel.normalizeUser(snap.exists ? { uid: snap.id, ...snap.data() } : { status: 'pending' }, {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || ''
          });
          updateHeader();
          if (!ChurchModel.userIsApproved(user)) {
            showUnapproved();
            return;
          }
          lastError = '';
          const extra = document.getElementById('authGateDetail');
          if (extra) extra.textContent = '';
          watchRoleCatalog();
          if (!started) startDataListeners();
          else if (accessSignature(previous, roleCatalog) !== accessSignature(user, roleCatalog)) applyAccessChange();
          else applyRoleGuards();
        }, (err) => {
          if (token !== sessionToken) return;
          if (permissionFailure(err) && (!user || !ChurchModel.userIsApproved(user))) return;
          showGate('Could not read your access profile.', (err && err.message) || '');
        });
      });
    }
    setFirebaseInit('ready');
    if (!user) showGate('Sign in with an authorized Google account.', signedOutDetail());
    return true;
  }

  async function boot(clientHooks) {
    Object.assign(hooks, clientHooks || {});
    bindUi();
    official = wantsOfficial();
    if (official && !window.ChurchModel) {
      setFirebaseInit('failed', 'church-model.js failed to load.');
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
    setFirebaseInit('loading');
    showGate('Starting Firebase…', signedOutDetail());
    const seedBtn = document.getElementById('btnCloudSeed');
    if (seedBtn) seedBtn.classList.toggle('hidden', !emulator);
    try {
      await startFirebase();
    } catch (err) {
      auth = null;
      db = null;
      authListenerBound = false;
      setFirebaseInit('failed', (err && err.message) || 'Check the emulator or the Firebase web config.');
      showGate('Firebase did not start.', firebaseInitError);
    }
    updateHeader();
  }

  window.ChurchCloud = {
    boot,
    isOfficialMode,
    isReady,
    getUser,
    // Display names of the signed-in account's roles, for the Overview header.
    roleNames: () => (user && Array.isArray(user.roles) ? user.roles.map(roleDisplayName) : []),
    uiAccess: () => ChurchModel.uiAccess(user, roleCatalog),
    // 'complete' for administrators, 'restricted' for everyone else.
    exportScope: () => (user ? ChurchModel.exportScopeFor(user) : 'restricted'),
    // Labels an export file with its scope, exporter, build, and omitted data.
    stampExport: (state, build) => ChurchModel.stampExport(state, ChurchModel.exportDescriptor(user, roleCatalog, build, new Date().toISOString())),
    syncAdminRegistry,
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
    reauthenticateAdministrator,
    openMigrationPreview,
    ensureRange,
    attendanceRange: () => ({ from: coveredFrom, live: rangeSynced }),
    watchAttendance,
    serverAttendanceIds,
    shouldKeepAttendanceUi,
    statusSummary,
    applyRoleGuards,
    usage: () => ({ ...usage }),
    backupFilename: (date) => ChurchModel.backupFilename(date)
  };
})();
