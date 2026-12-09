/**
 * Regression: cloud startup with no import must not touch pendingVerify.
 * Run: node firebase-client.test.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ChurchModel = require('./church-model.js');

function classListFor(names) {
  const list = {
    names: new Set(names || []),
    toggle(name, on) {
      if (on) this.names.add(name);
      else this.names.delete(name);
    },
    add(name) { this.names.add(name); },
    remove(name) { this.names.delete(name); },
    contains(name) { return this.names.has(name); }
  };
  return list;
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([:@\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
  let match;
  while ((match = re.exec(raw))) attrs[match[1]] = match[2] ?? match[3] ?? match[4] ?? '';
  return attrs;
}

function matchSimple(node, token) {
  if (!node || !token) return false;
  let sel = token;
  let wantChecked = false;
  if (sel.endsWith(':checked')) {
    wantChecked = true;
    sel = sel.slice(0, -8);
  }
  if (wantChecked && !node.checked) return false;
  if (!sel) return true;
  if (sel.charAt(0) === '#' && sel.indexOf('[') < 0) return node.id === sel.slice(1);
  let index = 0;
  let tag = '';
  if (/^[a-zA-Z]/.test(sel)) {
    const found = /^[a-zA-Z][\w-]*/.exec(sel);
    tag = found[0].toLowerCase();
    index = found[0].length;
  }
  if (tag && node.tag !== tag) return false;
  while (index < sel.length) {
    if (sel.charAt(index) !== '[') return false;
    const end = sel.indexOf(']', index);
    if (end < 0) return false;
    const body = sel.slice(index + 1, end);
    const eq = body.indexOf('=');
    const name = (eq < 0 ? body : body.slice(0, eq)).trim();
    let expected = eq < 0 ? null : body.slice(eq + 1).trim();
    if (expected && ((expected.startsWith('"') && expected.endsWith('"')) || (expected.startsWith("'") && expected.endsWith("'")))) {
      expected = expected.slice(1, -1);
    }
    const actual = node.attrs ? node.attrs[name] : undefined;
    if (expected == null) {
      if (actual == null) return false;
    } else if (actual !== expected) return false;
    index = end + 1;
  }
  return true;
}

function matchesChain(node, parts) {
  if (!matchSimple(node, parts[parts.length - 1])) return false;
  let rest = parts.slice(0, -1);
  let parent = node.parent;
  while (rest.length && parent) {
    if (matchSimple(parent, rest[rest.length - 1])) rest = rest.slice(0, -1);
    parent = parent.parent;
  }
  return rest.length === 0;
}

function queryAll(root, selector, includeSelf) {
  const parts = String(selector || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  if (!parts.length) return out;
  function consider(node) {
    if (matchesChain(node, parts)) out.push(node);
    for (const child of node.children || []) consider(child);
  }
  if (includeSelf) consider(root);
  else for (const child of root.children || []) consider(child);
  return out;
}

function syncSelectValue(select) {
  const options = select.children || [];
  const chosen = options.find((child) => child.tag === 'option' && child.selected) || options.find((child) => child.tag === 'option');
  if (chosen) select.value = chosen.value || (chosen.attrs && chosen.attrs.value) || '';
}

function element() {
  const node = {
    tag: '',
    id: '',
    attrs: {},
    parent: null,
    children: [],
    textContent: '',
    className: '',
    disabled: false,
    checked: false,
    selected: false,
    value: '',
    dataset: {},
    classList: classListFor(),
    listeners: [],
    addEventListener(type, fn) {
      this.listeners.push({ type, fn });
    },
    emit(type) {
      for (const item of this.listeners) {
        if (item.type === type) item.fn({ target: this });
      }
    },
    click() {
      if (this.disabled) return;
      const type = (this.attrs && this.attrs.type) || '';
      if (this.tag === 'input' && type === 'checkbox') this.checked = !this.checked;
      for (const item of this.listeners) {
        if (item.type === 'click') item.fn({ target: this });
        if (item.type === 'change' && this.tag === 'input' && type === 'checkbox') item.fn({ target: this });
      }
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    querySelector(selector) {
      return queryAll(this, selector, false)[0] || null;
    },
    querySelectorAll(selector) {
      return queryAll(this, selector, false);
    },
    appendChild(child) {
      if (child && typeof child.onload === 'function') child.onload();
      return child;
    }
  };
  let html = '';
  Object.defineProperty(node, 'innerHTML', {
    get() { return html; },
    set(value) {
      html = value == null ? '' : String(value);
      node.children = parseHtml(html);
      node.children.forEach((child) => { child.parent = node; });
    }
  });
  return node;
}

function domNode(tag, attrText) {
  const node = element();
  node.tag = tag;
  node.attrs = parseAttrs(String(attrText || '').replace(/\/\s*$/, ''));
  node.id = node.attrs.id || '';
  if (node.attrs.value != null) node.value = node.attrs.value;
  if (Object.prototype.hasOwnProperty.call(node.attrs, 'checked')) node.checked = true;
  if (Object.prototype.hasOwnProperty.call(node.attrs, 'disabled')) node.disabled = true;
  if (Object.prototype.hasOwnProperty.call(node.attrs, 'selected')) node.selected = true;
  String(node.attrs.class || '').split(/\s+/).filter(Boolean).forEach((name) => node.classList.add(name));
  return node;
}

function parseHtml(html) {
  const root = { tag: 'root', children: [] };
  const stack = [root];
  const voidTags = { input: 1, br: 1, hr: 1, img: 1, meta: 1, link: 1, source: 1 };
  const re = /<\/([a-zA-Z0-9]+)>|<([a-zA-Z0-9]+)([^>]*)>/g;
  let last = 0;
  let match;
  while ((match = re.exec(html))) {
    const parent = stack[stack.length - 1];
    const text = html.slice(last, match.index);
    if (text && parent.tag !== 'root') parent.textContent += text;
    last = re.lastIndex;
    if (match[1]) {
      const tag = match[1].toLowerCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tag === tag) {
          if (tag === 'select') syncSelectValue(stack[i]);
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const tag = match[2].toLowerCase();
    const node = domNode(tag, match[3] || '');
    parent.children.push(node);
    node.parent = parent.tag === 'root' ? null : parent;
    if (!(/\/\s*$/.test(match[3] || '') || voidTags[tag])) stack.push(node);
  }
  return root.children;
}

function queryAllIn(elements, selector) {
  const out = [];
  for (const el of elements.values()) out.push(...queryAll(el, selector, true));
  return out;
}

function emptySnap() {
  return {
    exists: false,
    id: '',
    data() { return {}; },
    docChanges() { return []; },
    forEach() {},
    size: 0,
    metadata: { fromCache: false }
  };
}

function docsSnap(docs, changeType) {
  return {
    exists: false,
    id: '',
    data() { return {}; },
    metadata: { fromCache: false },
    size: docs.length,
    forEach(fn) {
      docs.forEach((doc) => fn({ id: doc.id, data() { return doc; } }));
    },
    docChanges() {
      return docs.map((doc) => ({
        type: changeType || 'added',
        doc: {
          id: doc.id,
          data() {
            const copy = Object.assign({}, doc);
            delete copy.id;
            return copy;
          }
        }
      }));
    }
  };
}

function installClient(options) {
  options = options || {};
  const elements = new Map();
  const toasts = [];
  let state = ChurchModel.emptyShell();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    querySelector(selector) { return queryAllIn(elements, selector)[0] || null; },
    querySelectorAll(selector) { return queryAllIn(elements, selector); },
    createElement() { return element(); },
    addEventListener() {},
    head: element(),
    body: element()
  };
  const listeners = [];
  const userDocListeners = [];
  const authCallbacks = [];
  let signedIn = options.currentUser || { uid: 'user-1', email: 'recorder@example.test', displayName: 'Recorder' };
  options.currentUser = signedIn;
  function profileSnap() {
    const current = options.currentUser || signedIn || { uid: 'user-1' };
    const profile = options.profile || {
      email: current.email || 'recorder@example.test',
      displayName: current.displayName || 'Recorder',
      status: 'approved',
      roles: ['administrator'],
      revision: 1
    };
    const uid = current.uid || profile.uid || 'user-1';
    return {
      exists: !options.profileMissing,
      id: uid,
      data() { return Object.assign({ uid }, profile); }
    };
  }
  const approved = profileSnap();
  const db = {
    app: { options: { projectId: 'demo-tjckw-recorder' } },
    useEmulator() {},
    collection(name) {
      const filters = [];
      const query = {
        where(field, op, value) { filters.push({ field, op, value }); return query; },
        async get() {
          if (name === 'attendance' && options.store) {
            const rows = [];
            for (const [key, value] of options.store.entries()) {
              if (key.startsWith('attendance/')) rows.push(Object.assign({ id: key.slice('attendance/'.length) }, value));
            }
            return docsSnap(rows);
          }
          return emptySnap();
        },
        onSnapshot(success, error) {
          const listener = { name, success, error };
          listeners.push(listener);
          options.attendanceQueries = options.attendanceQueries || [];
          const seeded = options.seed && options.seed[name];
          const rangeFilter = filters.find((f) => f.field === 'serviceDate' && f.op === '>=');
          if (name === 'attendance') options.attendanceQueries.push({ filters: filters.slice(), listener });
          if (name === 'attendance' && rangeFilter && options.store) {
            // A range query starts with every stored row in range, as the database does.
            const rows = [];
            for (const [key, value] of options.store.entries()) {
              if (key.startsWith('attendance/') && String(value.serviceDate || '') >= rangeFilter.value) rows.push(Object.assign({ id: key.slice('attendance/'.length) }, value));
            }
            success(docsSnap(rows));
          } else {
            success(Array.isArray(seeded) ? docsSnap(seeded) : emptySnap());
          }
          return function unsubscribe() {
            if (name !== 'attendance') return;
            options.attendanceUnsubscribed = (options.attendanceUnsubscribed || 0) + 1;
            const index = listeners.indexOf(listener);
            if (index >= 0) listeners.splice(index, 1);
          };
        },
        doc(id) {
          const path = name + '/' + id;
          return {
            path,
            id,
            onSnapshot(success, error) {
              if (name === 'users') {
                const item = { success, error };
                userDocListeners.push(item);
                success(profileSnap());
                return function unsubscribe() {
                  const index = userDocListeners.indexOf(item);
                  if (index >= 0) userDocListeners.splice(index, 1);
                };
              }
              const listener = { name, success, error, doc: true };
              listeners.push(listener);
              success(options.seed ? emptySnap() : approved);
              return function unsubscribe() {};
            },
            async get() {
              if (options.profileMissing && name === 'users') return emptySnap();
              if (options.store && options.store.has(path)) {
                const data = options.store.get(path);
                return { exists: true, data() { return data; } };
              }
              if (options.seed && name !== 'users') return emptySnap();
              if (name === 'users') return profileSnap();
              return approved;
            },
            async set(data) {
              options.createdProfiles = options.createdProfiles || [];
              options.createdProfiles.push({ path, data });
              if (name === 'users') {
                options.profile = data;
                options.profileMissing = false;
              }
              if (options.store) options.store.set(path, data);
            }
          };
        }
      };
      return query;
    }
  };
  if (options && options.store) {
    db.runTransaction = async function runTransaction(fn) {
      const writes = [];
      const tx = {
        async get(ref) {
          options.txReads = options.txReads || [];
          options.txReads.push(ref.path);
          const data = options.store.get(ref.path);
          return { exists: data != null, data() { return data || null; } };
        },
        set(ref, data) { writes.push(['set', ref.path, data]); },
        update(ref, data) { writes.push(['update', ref.path, data]); },
        delete(ref) { writes.push(['delete', ref.path]); }
      };
      const result = await fn(tx);
      for (const [type, path, data] of writes) {
        if (type === 'delete') options.store.delete(path);
        else if (type === 'update') options.store.set(path, Object.assign({}, options.store.get(path) || {}, data));
        else options.store.set(path, data);
      }
      return result;
    };
  }
  function authApi() {
    return {
      get currentUser() { return signedIn; },
      useEmulator() {},
      onAuthStateChanged(callback) {
        authCallbacks.push(callback);
        callback(signedIn);
      },
      // Presence is required by the Build .12 init gate before sign-in is offered.
      async signInWithPopup() {
        return { user: signedIn };
      },
      async signInWithEmailAndPassword() {
        return { user: signedIn };
      },
      async signOut() {
        signedIn = null;
        options.currentUser = null;
        for (const callback of authCallbacks) await callback(null);
      }
    };
  }
  authApi.GoogleAuthProvider = function GoogleAuthProvider() {};
  function firestoreApi() { return db; }
  firestoreApi.FieldValue = { serverTimestamp() { return { __serverTimestamp: true }; } };
  const firebase = {
    apps: [{}],
    initializeApp() {},
    auth: authApi,
    firestore: firestoreApi
  };
  const context = {
    console,
    URLSearchParams,
    Map,
    Set,
    Date,
    Promise,
    ChurchModel,
    firebase,
    document,
    navigator: { onLine: true },
    location: {
      search: '',
      hostname: 'localhost',
      protocol: 'http:',
      href: 'http://localhost/',
      pathname: '/'
    },
    sessionStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {}
    },
    confirm(...args) {
      if (typeof options.confirm === 'function') return options.confirm(...args);
      return true;
    },
    addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'firebase-client.js'), 'utf8'), context, { filename: 'firebase-client.js' });
  return {
    context,
    elements,
    toasts,
    listeners,
    getState: () => state,
    setState(next) { state = next; },
    emit(name, docs) {
      if (options && options.store) {
        for (const doc of docs) {
          const data = Object.assign({}, doc);
          const id = data.id;
          delete data.id;
          options.store.set(name + '/' + id, data);
        }
      }
      for (const listener of listeners) {
        if (listener.name === name && !listener.doc) listener.success(docsSnap(docs, 'modified'));
      }
    },
    emitDoc(name, data) {
      const snap = {
        exists: data != null,
        id: 'app',
        data() { return data || {}; }
      };
      for (const listener of listeners) {
        if (listener.name === name && listener.doc) listener.success(snap);
      }
    },
    emitProfile(profile) {
      options.profile = profile;
      options.profileMissing = false;
      const snap = profileSnap();
      for (const item of userDocListeners) item.success(snap);
    },
    setProfile(profile) {
      options.profile = profile;
      options.profileMissing = false;
    },
    failListeners(name, err) {
      for (const listener of listeners) {
        if (listener.name === name && listener.error) listener.error(err);
      }
    },
    async signInAs(firebaseUser, profile) {
      signedIn = firebaseUser;
      options.currentUser = firebaseUser;
      if (profile === null) {
        options.profileMissing = true;
        options.profile = null;
      } else if (profile) {
        options.profile = profile;
        options.profileMissing = false;
      }
      for (const callback of authCallbacks) await callback(firebaseUser);
    },
    createdProfiles: () => options.createdProfiles || [],
    txReads: () => options.txReads || []
  };
}

async function flush() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function main() {
  const harness = installClient();
  let rendered = 0;
  await harness.context.ChurchCloud.boot({
    getState: harness.getState,
    setState: harness.setState,
    freshState() {
      const shell = ChurchModel.emptyShell();
      shell.meta = {
        driveFolderLabel: 'Google Drive → My Drive → Service&Membership Record',
        driveFolderUrl: '',
        expectedOfficialFilename: 'church-recorder-data.json',
        liveAppUrl: 'https://tjckw-service-membership-recorder.web.app/',
        appSourceFolderLabel: '',
        appSourceFolderUrl: '',
        sourceRepoUrl: 'https://github.com/victorwkliu/tjckw-service-membership-recorder',
        driveLocationHint: 'Google Drive → My Drive → Service&Membership Record'
      };
      return shell;
    },
    render() { rendered += 1; },
    showToast(message) { harness.toasts.push(message); },
    isAttendanceEditorOpen: () => false,
    attendanceStatus(summary) { (harness.attendanceStatuses = harness.attendanceStatuses || []).push(summary); },
    exportBackup() {}
  });
  await flush();

  const gate = harness.elements.get('authGateMessage');
  const error = harness.elements.get('cloudErrorLine');
  const conn = harness.elements.get('cloudConnLine');
  assert.ok(rendered > 0, 'initial render ran');
  assert.strictEqual(harness.context.ChurchCloud.isReady(), true);
  assert.notStrictEqual(gate && gate.textContent, 'Church records did not finish loading.');
  assert.strictEqual(error.textContent, '');
  assert.strictEqual(conn.textContent, 'Connected');
  assert.deepStrictEqual(harness.toasts, []);
  assert.strictEqual(harness.elements.get('authGate').classList.contains('hidden'), true);
  assert.deepStrictEqual(harness.context.ChurchCloud.pendingOps(), []);
  assert.strictEqual(harness.context.ChurchCloud.hasPending(), false);
  assert.strictEqual(harness.elements.get('cloudSaveLine').textContent, 'No unsaved changes');
  assert.strictEqual(harness.elements.get('btnCloudRetry').classList.contains('hidden'), true);
  console.log('ok - cloud initialization without an import');
  assert.ok((harness.attendanceStatuses || []).length > 0, 'the Attendance tab is told about connection and save state');
  const readyStatus = harness.context.ChurchCloud.statusSummary();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(readyStatus)), {
    connection: { label: 'Connected', tone: 'success' },
    save: { label: 'No unsaved changes', tone: 'success' }
  });
  console.log('ok - attendance status reports connected and saved');

  const local = harness.getState();
  local.members.push({ id: 'm-new', firstName: 'Ada', lastName: 'Lovelace', status: 'Active', membershipCategory: 'Member' });
  assert.strictEqual(harness.context.ChurchCloud.pendingOps().length, 1);
  assert.strictEqual(harness.context.ChurchCloud.pendingOps()[0].collection, 'members');
  harness.context.ChurchCloud.afterLocalSave();
  await flush();
  assert.strictEqual(harness.context.ChurchCloud.hasPending(), true);
  assert.strictEqual(harness.elements.get('cloudSaveLine').textContent, 'Unsaved changes');
  assert.strictEqual(harness.elements.get('btnCloudRetry').classList.contains('hidden'), false);
  assert.strictEqual(harness.getState().members.some((member) => member.id === 'm-new'), true);
  console.log('ok - failed save keeps the edit and retry');
  assert.strictEqual(harness.context.ChurchCloud.statusSummary().save.label, 'Unsaved changes');
  assert.strictEqual(harness.context.ChurchCloud.statusSummary().save.tone, 'warning');
  console.log('ok - attendance status reports unsaved changes');

  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const uiStart = html.indexOf('async function updateDriveLocationSettingsUI');
  const uiEnd = html.indexOf('function updateDriveFreshnessBanner');
  assert.ok(uiStart > 0 && uiEnd > uiStart);
  assert.strictEqual(html.slice(uiStart, uiEnd).includes('ensureSharedLocationsMeta'), false);
  assert.ok(html.includes('body.cloud-official #driveStatus'));
  console.log('ok - cloud render does not copy Drive display defaults into records');
  assert.ok(html.includes('ChurchModel.applyAttendanceEdit(state, service.id'));
  assert.ok(html.includes("openEditSession('members'"));
  assert.ok(html.includes("openEditSession('services'"));
  assert.ok(html.includes("pinEditSession('members', merged.id, memberEditBaseline)"));
  assert.ok(html.includes("pinEditSession('services', merged.id, serviceEditBaseline)"));
  assert.ok(html.includes('syncOpenAttendanceEditor()'));
  assert.ok(html.includes('ChurchModel.syncAttendanceEditor'));
  assert.ok(html.includes('data-edit-services="0"'));
  assert.ok(html.includes('id="tabSettings"'));
  assert.ok(html.includes('id="memberImportUpdates"'));
  assert.ok(html.includes('ChurchCloud.uiAccess'));
  assert.ok(html.includes('id="rolesPermissionsPanel"'));
  assert.ok(html.includes('id="tabServices"'));
  assert.ok(html.includes('function canSeeLegalRecords()'));
  assert.ok(html.includes('Build 2026-12-08.27'));
  assert.ok(html.includes("const APP_BUILD = '2026-12-08.27'"));
  assert.ok(!html.includes('member-info-form.html'));
  assert.ok(html.includes('class="mic-brand-bar"'));
  assert.ok(html.includes('id="micPhaseLabel"') && html.includes('mic-brand-subtitle'));
  assert.ok(html.includes('Remove user deletes their app access profile'));
  assert.ok(html.includes('id="cloudInviteUsersPanel"'));
  assert.ok(!html.includes('id="memberInfoIntakePanel"'));
  assert.ok(html.includes('id="memberInfoCollectionRoot"'));
  assert.ok(html.includes('Fill in on this device'));
  assert.ok(html.includes('Print information form'));
  assert.ok(html.includes('Open print preview'));
  assert.ok(html.includes('src="member-info-print.js"'));
  assert.ok(html.includes('src="member-info-fillable-pdf.js"'));
  assert.ok(html.includes('src="vendor/pdf-lib.min.js"'));
  assert.ok(!html.includes('Email information form'));
  assert.ok(!html.includes('Submission unavailable'));
  assert.ok(!html.includes('Information form inbox'));
  assert.ok(html.includes('Hand over to administrator'));
  assert.ok(html.includes('Re-authenticate and Save'));
  assert.ok(html.includes('body.collection-mode'));
  assert.ok(html.includes('src="member-info-collection.js"'));
  assert.ok(!html.includes('Download Family Collection Excel'));
  assert.ok(!html.includes('Open Form</a>'));
  assert.ok(html.includes('id="btnInviteGmail"') && html.includes('id="btnInviteMailto"') && html.includes('id="btnInviteCopyMessage"') && html.includes('id="btnInviteCopyLink"'));
  assert.ok(html.includes('Sharing the live app link does') && html.includes('not</strong> grant access'));
  assert.ok(html.includes('does not send or deliver email') || html.includes('never sends email by itself'));
  assert.ok(html.includes('id="appearanceSelect"'));
  assert.ok(html.includes('src="app-config.js"') && html.includes('src="invite-users.js"'));
  assert.ok(html.includes('https://tjckw-service-membership-recorder.web.app/'));
  assert.ok(fs.readFileSync(path.join(__dirname, 'app-config.js'), 'utf8').includes("CANONICAL_LIVE_APP_URL: 'https://tjckw-service-membership-recorder.web.app/'"));
  assert.ok(html.includes('id="helpDatabaseBody"') && html.includes('id="helpDriveBody"'), 'database and Drive help are both kept');
  assert.ok(html.includes('records save to the shared database') || html.includes('live membership records save to the shared database'));
  assert.ok(html.includes('JSON exports are backups') || html.includes('JSON export is a separate backup'));
  assert.ok(html.includes('Import from Drive') && html.includes('Save to Drive'), 'standalone V1 Drive help remains');
  assert.ok(html.includes('id="emulatorSignIn"'));
  const clientSource = fs.readFileSync(path.join(__dirname, 'firebase-client.js'), 'utf8');
  assert.ok(clientSource.includes("hideControl('cloudInviteUsersPanel'"), 'Invite users stays administrator-only');
  assert.ok(!clientSource.includes("hideControl('memberInfoIntakePanel'"));
  assert.ok(clientSource.includes('reauthenticateAdministrator'));
  assert.ok(clientSource.includes('reauthenticateEmulatorAdministrator'));
  assert.ok(clientSource.includes('usingAuthEmulator'));
  assert.ok(clientSource.includes('reauthenticateWithCredential'));
  assert.ok(clientSource.includes('EmailAuthProvider'));
  assert.ok(clientSource.includes('Never open the Auth Emulator'));
  assert.ok(/if \(usingAuthEmulator\(\)\) \{\s*await reauthenticateEmulatorAdministrator\(current\);/.test(clientSource));
  assert.ok(clientSource.includes('signInWithEmailAndPassword'));
  assert.ok(!clientSource.includes('signInWithRedirect'));
  // Shared design-system rules (v2-design.css) replace the per-panel styling.
  const designCss = fs.readFileSync(path.join(__dirname, 'v2-design.css'), 'utf8');
  assert.ok(html.includes('href="v2-design.css'));
  assert.ok(/\.select\s*\{[^}]*appearance:\s*none[^}]*background-image:\s*var\(--tjc-select-chevron\)/.test(designCss));
  assert.ok(designCss.includes('--tjc-select-chevron: url('));
  assert.ok(/\.role-grid\s*\{[^}]*display:\s*grid/.test(designCss));
  assert.ok(/\.segmented\s*>\s*button/.test(designCss));
  assert.strictEqual(html.includes('#rolesPermissionsPanel #roleSelect'), false);
  // iPad layout: date and time fields get an explicit width and wider breakpoints.
  assert.ok(/input\[type="date"\],\s*input\[type="time"\]\s*\{[^}]*appearance:\s*none[^}]*min-width:\s*0[^}]*max-width:\s*100%/.test(designCss));
  assert.ok(designCss.includes('::-webkit-date-and-time-value'));
  // Vertical centring: one-line content box with equal padding, and every inner box shares that height.
  assert.ok(designCss.includes('--tjc-date-line: 1.5rem'));
  assert.ok(/input\[type="date"\],\s*input\[type="time"\]\s*\{[^}]*padding-top:\s*calc\(\(var\(--tjc-touch\)\s*-\s*var\(--tjc-date-line\)\)\s*\/\s*2\s*-\s*1px\)[^}]*padding-bottom:\s*calc\(\(var\(--tjc-touch\)\s*-\s*var\(--tjc-date-line\)\)\s*\/\s*2\s*-\s*1px\)[^}]*text-align:\s*left/.test(designCss));
  ['::-webkit-date-and-time-value', '::-webkit-datetime-edit', '::-webkit-datetime-edit-fields-wrapper'].forEach((part) => {
    const re = new RegExp('input\\[type="date"\\]' + part.replace(/[-:]/g, '\\$&') + ',\\s*input\\[type="time"\\]' + part.replace(/[-:]/g, '\\$&') + '\\s*\\{[^}]*align-items:\\s*center[^}]*height:\\s*var\\(--tjc-date-line\\)');
    assert.ok(re.test(designCss), part);
  });
  // Summary cards: label left, count right, both centred; Overview tiles share one label-row height.
  assert.ok(/\.membership-summary-grid \.kpi-card\{[^}]*align-items:center[^}]*justify-content:space-between/.test(html));
  assert.ok(/\.membership-summary-grid \.kpi-label\{[^}]*text-align:left/.test(html));
  assert.ok(/\.membership-summary-grid \.kpi-value\{[^}]*text-align:right[^}]*tabular-nums/.test(html));
  assert.ok(/\.kpi-top\s*\{[^}]*min-height:\s*2\.25rem/.test(designCss));
  assert.ok(/\.att-cal-count\{\s*position:absolute[^}]*bottom:/.test(html));
  assert.strictEqual(designCss.includes('@container svcform (min-width: 19rem)'), false);
  assert.strictEqual(designCss.includes('@container svcrec (min-width: 34rem)'), false);
  assert.ok(designCss.includes('@container svcform (min-width: 27rem)'));
  assert.ok(designCss.includes('@container svcrec (min-width: 27rem)'));
  // Database mode shows one database, backup, import and recovery section and hides the linked-file card.
  assert.ok(designCss.includes('body.cloud-official .data-files-card { display: none; }'));
  assert.ok(html.includes('id="cloudDatabasePanel"'));
  assert.strictEqual((html.match(/id="cloudImportPanel"/g) || []).length, 1);
  ['cloudProjectLine', 'cloudRegionLine', 'cloudUsageLine', 'btnCloudExport', 'fileCloudImport', 'btnCloudDryRun', 'btnCloudImport', 'btnCloudSeed', 'chkCloudDryRun', 'cloudImportPreview']
    .forEach((id) => assert.strictEqual((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id));
  assert.ok(html.includes('Database, backup, import and recovery'));
  assert.ok(html.includes('<h4 class="set-block-title">Recovery</h4>'));
  // Standalone V1 keeps its linked-file controls.
  ['btnLinkOfficialFile', 'btnLoadOfficialFile', 'btnSaveLinkedFile', 'btnClearLinkedDriveFile', 'btnSaveDataLocations', 'btnOpenDriveFolder', 'btnSaveToDrive', 'btnOpenFromDrive']
    .forEach((id) => assert.ok(html.includes('id="' + id + '"'), id));
  assert.ok(/body:not\(\.cloud-official\)\s+#btnRestoreServiceTypes/.test(designCss));
  // Settings uses the shared V2 buttons and fields.
  const settingsHtml = html.slice(html.indexOf('id="tab-settings"'), html.indexOf('<aside id="sidePanel"'));
  assert.strictEqual(/rounded-xl border px-3 py-2|rounded-xl bg-emerald-600/.test(settingsHtml), false);
  assert.strictEqual(/<button(?![^>]*class="[^"]*\bbtn\b)[^>]*>/.test(settingsHtml), false, 'every Settings button uses .btn');
  assert.ok(clientSource.includes('class="btn btn-secondary btn-sm" data-approve='));
  // Header: initials only. Name, role(s) and Sign out live in an accessible account menu.
  const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.ok(/<button type="button" id="cloudAvatar" class="tjc-avatar" aria-expanded="false" aria-controls="cloudAccountMenu"/.test(headerHtml));
  assert.ok(/id="cloudAccountMenu"[^>]*role="group"[^>]*aria-label="Account"/.test(headerHtml));
  const menuHtml = headerHtml.slice(headerHtml.indexOf('id="cloudAccountMenu"'), headerHtml.indexOf('id="cloudErrorLine"'));
  ['cloudUserLine', 'cloudRoleLine', 'btnCloudSignOut'].forEach((id) => assert.ok(menuHtml.includes('id="' + id + '"'), id + ' is inside the menu'));
  const visibleHeader = headerHtml.slice(0, headerHtml.indexOf('id="cloudAccountMenu"'));
  ['cloudUserLine', 'cloudRoleLine', 'btnCloudSignOut', 'tjc-identity-text'].forEach((id) => assert.strictEqual(visibleHeader.includes(id), false, id + ' is not shown in the header'));
  ['cloudConnBadge', 'cloudSaveBadge', 'cloudSyncLine', 'btnCloudRetry', 'cloudErrorLine'].forEach((id) => assert.ok(headerHtml.includes('id="' + id + '"'), id + ' status control kept'));
  assert.ok(clientSource.includes("event.key === 'Escape'") && clientSource.includes("'pointerdown'") && clientSource.includes("'aria-expanded'"));
  assert.ok(designCss.includes('.tjc-account-menu'));
  // A blank Service Type menu becomes a labelled placeholder, and standard types are only ever added.
  assert.ok(html.includes('No service types yet'));
  assert.ok(html.includes('id="btnRestoreServiceTypes"') && html.includes('id="svcTypeEmptyNotice"'));
  assert.ok(html.includes("const STANDARD_SERVICE_TYPES = ['Sabbath Morning', 'Sabbath Afternoon', 'ESSC']"));
  assert.ok(html.includes('state.serviceTypes.includes(t)'));
  await attendanceBrowserTest();
  await concurrentEditBrowserTest();
  await repeatedConflictBrowserTest();
  await liveAttendanceEditorTest();
  await attendanceStaysLiveTest();
  await roleVisibilityBrowserTest();
  await roleEditorUiTest();
  await recorderSaveSecurityTest();
  await adminRegistryBrowserTest();
  await permissionIndexBrowserTest();
  await exportScopeBrowserTest();
  await membersFamiliesBrowserTest();
  await accessRevocationListenerTest();
  await importVerificationTest();
}

async function attendanceBrowserTest() {
  const store = new Map();
  const harness = installClient({
    seed: {
      members: [{
        id: 'member-a',
        firstName: 'Test',
        lastName: 'Member A',
        status: 'Active',
        membershipCategory: 'Member',
        revision: 1
      }],
      services: [{
        id: 'svc-test',
        date: '2026-12-06',
        type: 'Sabbath Service',
        title: 'TEST – Sabbath Service',
        revision: 1
      }]
    },
    store,
    currentUser: { uid: 'user-1' }
  });
  await harness.context.ChurchCloud.boot({
    getState: harness.getState,
    setState: harness.setState,
    freshState: () => ChurchModel.emptyShell(),
    render() {},
    showToast(message) { harness.toasts.push(message); },
    isAttendanceEditorOpen: () => true,
    exportBackup() {}
  });
  await flush();

  const detached = harness.getState().services.find((service) => service.id === 'svc-test');
  harness.setState(ChurchModel.clone(harness.getState()));
  const saved = ChurchModel.applyAttendanceEdit(harness.getState(), 'svc-test', {
    official: true,
    baselineIds: [],
    checkedIds: ['member-a'],
    latestIds: [],
    recordedAt: '2026-12-06T15:00:00.000Z'
  });
  assert.ok(saved);
  assert.deepStrictEqual(detached.attendedBy, []);
  assert.deepStrictEqual(harness.getState().services.find((service) => service.id === 'svc-test').attendedBy, ['member-a']);
  const cloud = harness.context.ChurchCloud;
  const ops = cloud.pendingOps().filter((op) => op.collection === 'attendance');
  assert.strictEqual(ops.length, 2);
  cloud.afterLocalSave();
  assert.strictEqual(cloud.queueToast('Attendance saved'), true);
  assert.deepStrictEqual(harness.toasts, []);
  await flush();
  assert.deepStrictEqual(harness.toasts, ['Attendance saved']);

  const entryId = ChurchModel.attendanceDocId('svc-test', 'member-a');
  const markerId = ChurchModel.attendanceMarkerId('svc-test');
  assert.strictEqual(store.get('attendance/' + entryId).present, true);
  assert.strictEqual(store.get('attendance/' + entryId).revision, 1);
  assert.strictEqual(store.get('attendance/' + markerId).kind, 'marker');
  assert.strictEqual([...store.keys()].filter((key) => key.startsWith('attendance/')).length, 2);

  harness.toasts.length = 0;
  cloud.afterLocalSave();
  assert.strictEqual(cloud.queueToast('Attendance saved'), true);
  await flush();
  assert.deepStrictEqual(harness.toasts, []);
  assert.strictEqual(store.get('attendance/' + entryId).revision, 1);
  assert.strictEqual([...store.keys()].filter((key) => key.startsWith('attendance/')).length, 2);
  console.log('ok - attendance save waits for acknowledgement and retry does not duplicate');
}

function memberDoc(phone, email, revision) {
  return {
    id: 'member-a',
    firstName: 'Test',
    lastName: 'Member A',
    name: 'Test Member A',
    phone,
    email: email || 'member-a@example.test',
    status: 'Active',
    membershipCategory: 'Member',
    revision
  };
}

function putMember(store, doc) {
  const data = Object.assign({}, doc);
  delete data.id;
  store.set('members/' + doc.id, data);
}

async function bootCloud(harness) {
  await harness.context.ChurchCloud.boot({
    getState: harness.getState,
    setState: harness.setState,
    freshState: () => ChurchModel.emptyShell(),
    render() { harness.renders = (harness.renders || 0) + 1; },
    showToast(message) { harness.toasts.push(message); },
    isAttendanceEditorOpen: () => false,
    exportBackup() {}
  });
  await flush();
}

async function concurrentEditBrowserTest() {
  const store = new Map();
  const original = memberDoc('519-555-0102', 'member-a@example.test', 1);
  putMember(store, original);
  const chrome = installClient({
    seed: { members: [original] },
    store,
    currentUser: { uid: 'chrome-user' }
  });
  const edge = installClient({
    seed: { members: [original] },
    store,
    currentUser: { uid: 'edge-user' }
  });
  await bootCloud(chrome);
  await bootCloud(edge);

  const chromeMember = chrome.getState().members.find((member) => member.id === 'member-a');
  const edgeMember = edge.getState().members.find((member) => member.id === 'member-a');
  assert.strictEqual(chromeMember.phone, '519-555-0102');
  assert.strictEqual(edgeMember.phone, '519-555-0102');
  chrome.context.ChurchCloud.beginEditSession('members', 'member-a', chromeMember);
  edge.context.ChurchCloud.beginEditSession('members', 'member-a', edgeMember);

  const chromeSubmitted = ChurchModel.clone(chromeMember);
  chromeSubmitted.phone = '519-555-0103';
  const chromeIndex = chrome.getState().members.findIndex((member) => member.id === 'member-a');
  chrome.getState().members[chromeIndex] = ChurchModel.overlayChanges(chrome.getState().members[chromeIndex], chromeMember, chromeSubmitted);
  chrome.context.ChurchCloud.pinEditSession('members', 'member-a');
  chrome.context.ChurchCloud.afterLocalSave();
  assert.strictEqual(chrome.context.ChurchCloud.queueToast('Member saved'), true);
  await flush();
  assert.deepStrictEqual(chrome.toasts, ['Member saved']);
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0103');
  assert.strictEqual(store.get('members/member-a').revision, 2);

  const savedByChrome = Object.assign({ id: 'member-a' }, store.get('members/member-a'));
  edge.emit('members', [savedByChrome]);
  const edgeAfterSnapshot = edge.getState().members.find((member) => member.id === 'member-a');
  assert.strictEqual(edgeAfterSnapshot.phone, '519-555-0103');
  assert.strictEqual(edge.context.ChurchCloud.recordRevision('members', 'member-a'), 2);

  const edgeEmail = ChurchModel.clone(edgeMember);
  edgeEmail.email = 'edge@example.test';
  const emailIndex = edge.getState().members.findIndex((member) => member.id === 'member-a');
  edge.getState().members[emailIndex] = ChurchModel.overlayChanges(edge.getState().members[emailIndex], edgeMember, edgeEmail);
  edge.context.ChurchCloud.pinEditSession('members', 'member-a');
  edge.context.document.getElementById('conflictModal').classList.add('hidden');
  edge.context.ChurchCloud.afterLocalSave();
  assert.strictEqual(edge.context.ChurchCloud.queueToast('Member saved'), true);
  assert.deepStrictEqual(edge.toasts, []);
  await flush();
  assert.deepStrictEqual(edge.toasts, ['Member saved']);
  assert.strictEqual(edge.elements.get('conflictModal').classList.contains('hidden'), true);
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0103');
  assert.strictEqual(store.get('members/member-a').email, 'edge@example.test');
  console.log('ok - different-field edits merge after the other browser saves');

  const again = new Map();
  putMember(again, original);
  const first = installClient({
    seed: { members: [original] },
    store: again,
    currentUser: { uid: 'chrome-user' }
  });
  const second = installClient({
    seed: { members: [original] },
    store: again,
    currentUser: { uid: 'edge-user' }
  });
  await bootCloud(first);
  await bootCloud(second);
  const firstOpened = ChurchModel.clone(first.getState().members.find((member) => member.id === 'member-a'));
  const secondOpened = ChurchModel.clone(second.getState().members.find((member) => member.id === 'member-a'));
  first.context.ChurchCloud.beginEditSession('members', 'member-a', firstOpened);
  second.context.ChurchCloud.beginEditSession('members', 'member-a', secondOpened);

  const firstSubmitted = ChurchModel.clone(firstOpened);
  firstSubmitted.phone = '519-555-0103';
  const firstIndex = first.getState().members.findIndex((member) => member.id === 'member-a');
  first.getState().members[firstIndex] = ChurchModel.overlayChanges(first.getState().members[firstIndex], firstOpened, firstSubmitted);
  first.context.ChurchCloud.pinEditSession('members', 'member-a');
  first.context.ChurchCloud.afterLocalSave();
  await flush();
  second.emit('members', [Object.assign({ id: 'member-a' }, again.get('members/member-a'))]);

  const secondSubmitted = ChurchModel.clone(secondOpened);
  secondSubmitted.phone = '519-555-0104';
  const secondIndex = second.getState().members.findIndex((member) => member.id === 'member-a');
  second.getState().members[secondIndex] = ChurchModel.overlayChanges(second.getState().members[secondIndex], secondOpened, secondSubmitted);
  assert.strictEqual(second.getState().members[secondIndex].phone, '519-555-0104');
  second.context.ChurchCloud.pinEditSession('members', 'member-a');
  second.context.document.getElementById('conflictModal').classList.add('hidden');
  second.toasts.length = 0;
  second.context.ChurchCloud.afterLocalSave();
  assert.strictEqual(second.context.ChurchCloud.queueToast('Member saved'), true);
  await flush();
  assert.deepStrictEqual(second.toasts, []);
  assert.strictEqual(second.elements.get('conflictModal').classList.contains('hidden'), false);
  assert.ok(second.elements.get('conflictBody').innerHTML.includes('519-555-0102'));
  assert.ok(second.elements.get('conflictBody').innerHTML.includes('519-555-0103'));
  assert.ok(second.elements.get('conflictBody').innerHTML.includes('519-555-0104'));
  assert.strictEqual(again.get('members/member-a').phone, '519-555-0103');
  assert.strictEqual(second.getState().members.find((member) => member.id === 'member-a').phone, '519-555-0104');

  second.elements.get('btnConflictKeepMine').click();
  await flush();
  assert.strictEqual(again.get('members/member-a').phone, '519-555-0104');
  assert.strictEqual(again.get('members/member-a').revision, 3);
  assert.strictEqual(second.getState().members.find((member) => member.id === 'member-a').phone, '519-555-0104');
  console.log('ok - same-field conflict is detected after a snapshot and an explicit choice is saved once');
}

function putDoc(store, collection, doc) {
  const data = Object.assign({}, doc);
  delete data.id;
  store.set(collection + '/' + doc.id, data);
}

function liveDoc(store, collection, id) {
  return Object.assign({ id }, store.get(collection + '/' + id));
}

function openRecord(harness, collection, id) {
  const record = ChurchModel.clone(harness.getState()[collection].find((row) => row.id === id));
  harness.context.ChurchCloud.beginEditSession(collection, id, record);
  return record;
}

function submitChange(harness, collection, id, opened, patch) {
  const bucket = harness.getState()[collection];
  const submitted = Object.assign(ChurchModel.clone(opened), patch);
  const index = bucket.findIndex((row) => row.id === id);
  bucket[index] = ChurchModel.overlayChanges(bucket[index], opened, submitted);
  harness.context.ChurchCloud.pinEditSession(collection, id, opened);
  harness.context.ChurchCloud.afterLocalSave();
}

function recordPhone(harness) {
  return harness.getState().members.find((member) => member.id === 'member-a').phone;
}

async function memberConflictCycle(store, chrome, edge, chromePhone, edgePhone, keepMine) {
  const chromeOpened = openRecord(chrome, 'members', 'member-a');
  const edgeOpened = openRecord(edge, 'members', 'member-a');
  assert.strictEqual(chromeOpened.phone, edgeOpened.phone);
  submitChange(chrome, 'members', 'member-a', chromeOpened, { phone: chromePhone });
  await flush();
  assert.strictEqual(store.get('members/member-a').phone, chromePhone, 'first save of ' + chromePhone);
  edge.emit('members', [liveDoc(store, 'members', 'member-a')]);
  edge.context.document.getElementById('conflictModal').classList.add('hidden');
  submitChange(edge, 'members', 'member-a', edgeOpened, { phone: edgePhone });
  await flush();
  const modal = edge.elements.get('conflictModal');
  const body = edge.elements.get('conflictBody').innerHTML;
  assert.strictEqual(modal.classList.contains('hidden'), false, 'expected a conflict before ' + edgePhone);
  assert.ok(body.includes(edgeOpened.phone), 'original ' + edgeOpened.phone);
  assert.ok(body.includes(chromePhone), 'current ' + chromePhone);
  assert.ok(body.includes(edgePhone), 'proposed ' + edgePhone);
  assert.strictEqual(store.get('members/member-a').phone, chromePhone);
  const rendersBefore = edge.renders || 0;
  if (keepMine) {
    edge.elements.get('btnConflictKeepMine').click();
    assert.ok((edge.renders || 0) > rendersBefore, 'Keep mine refreshes the local view immediately');
    await flush();
    assert.strictEqual(store.get('members/member-a').phone, edgePhone);
  } else {
    edge.elements.get('btnConflictKeepTheirs').click();
    assert.ok((edge.renders || 0) > rendersBefore, 'Keep the saved value refreshes the local view immediately');
    assert.strictEqual(recordPhone(edge), chromePhone);
    await flush();
    assert.strictEqual(store.get('members/member-a').phone, chromePhone);
    assert.strictEqual(recordPhone(edge), chromePhone);
  }
  const saved = liveDoc(store, 'members', 'member-a');
  chrome.emit('members', [saved]);
  edge.emit('members', [saved]);
  await flush();
  assert.strictEqual(recordPhone(chrome), saved.phone);
  assert.strictEqual(recordPhone(edge), saved.phone);
  assert.strictEqual(modal.classList.contains('hidden'), true);
}

async function repeatedConflictBrowserTest() {
  const store = new Map();
  const original = memberDoc('519-555-0102', 'member-a@example.test', 1);
  putDoc(store, 'members', original);
  const chrome = installClient({
    seed: { members: [original] },
    store,
    currentUser: { uid: 'chrome-user' }
  });
  const edge = installClient({
    seed: { members: [original] },
    store,
    currentUser: { uid: 'edge-user' }
  });
  await bootCloud(chrome);
  await bootCloud(edge);

  await memberConflictCycle(store, chrome, edge, '519-555-0103', '519-555-0104', true);
  await memberConflictCycle(store, chrome, edge, '519-555-0105', '519-555-0106', false);
  await memberConflictCycle(store, chrome, edge, '519-555-0107', '519-555-0108', true);
  console.log('ok - three conflict cycles alternate choices and both browsers converge');

  const chromeEmail = openRecord(chrome, 'members', 'member-a');
  const edgeDraft = openRecord(edge, 'members', 'member-a');
  submitChange(chrome, 'members', 'member-a', chromeEmail, { phone: '519-555-0120' });
  await flush();
  edge.emit('members', [liveDoc(store, 'members', 'member-a')]);
  edge.context.document.getElementById('conflictModal').classList.add('hidden');
  submitChange(edge, 'members', 'member-a', edgeDraft, {
    phone: '519-555-0121',
    email: 'kept@example.test'
  });
  await flush();
  assert.strictEqual(edge.elements.get('conflictModal').classList.contains('hidden'), false);
  assert.strictEqual(edge.getState().members.find((member) => member.id === 'member-a').email, 'kept@example.test');
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0120');
  edge.elements.get('btnConflictKeepTheirs').click();
  assert.strictEqual(recordPhone(edge), '519-555-0120');
  assert.strictEqual(edge.getState().members.find((member) => member.id === 'member-a').email, 'kept@example.test');
  await flush();
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0120');
  assert.strictEqual(store.get('members/member-a').email, 'kept@example.test');
  const merged = liveDoc(store, 'members', 'member-a');
  chrome.emit('members', [merged]);
  edge.emit('members', [merged]);
  await flush();
  assert.strictEqual(chrome.getState().members.find((member) => member.id === 'member-a').email, 'kept@example.test');
  assert.strictEqual(recordPhone(chrome), '519-555-0120');
  console.log('ok - keeping the saved phone still saves the other unsaved field');

  const chromeCity = openRecord(chrome, 'members', 'member-a');
  const edgeCity = openRecord(edge, 'members', 'member-a');
  submitChange(chrome, 'members', 'member-a', chromeCity, { email: 'chrome@example.test' });
  await flush();
  edge.emit('members', [liveDoc(store, 'members', 'member-a')]);
  edge.context.document.getElementById('conflictModal').classList.add('hidden');
  submitChange(edge, 'members', 'member-a', edgeCity, { group: 'Choir' });
  await flush();
  assert.strictEqual(edge.elements.get('conflictModal').classList.contains('hidden'), true);
  assert.strictEqual(store.get('members/member-a').email, 'chrome@example.test');
  assert.strictEqual(store.get('members/member-a').group, 'Choir');
  console.log('ok - different-field edits still merge after repeated conflicts');

  const chromeMoved = openRecord(chrome, 'members', 'member-a');
  const edgeMoved = openRecord(edge, 'members', 'member-a');
  submitChange(chrome, 'members', 'member-a', chromeMoved, { phone: '519-555-0130' });
  await flush();
  edge.emit('members', [liveDoc(store, 'members', 'member-a')]);
  edge.context.document.getElementById('conflictModal').classList.add('hidden');
  submitChange(edge, 'members', 'member-a', edgeMoved, { phone: '519-555-0131' });
  await flush();
  assert.strictEqual(edge.elements.get('conflictModal').classList.contains('hidden'), false);
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0130');
  const chromeLater = openRecord(chrome, 'members', 'member-a');
  submitChange(chrome, 'members', 'member-a', chromeLater, { phone: '519-555-0132' });
  await flush();
  edge.emit('members', [liveDoc(store, 'members', 'member-a')]);
  edge.elements.get('btnConflictKeepMine').click();
  await flush();
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0132');
  assert.strictEqual(edge.elements.get('conflictModal').classList.contains('hidden'), false);
  assert.strictEqual(recordPhone(edge), '519-555-0131');
  edge.context.ChurchCloud.afterLocalSave();
  await flush();
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0132');
  assert.ok(edge.elements.get('conflictBody').innerHTML.includes('519-555-0132'));
  console.log('ok - an old conflict choice cannot overwrite a newer database value');

  const restored = openRecord(edge, 'members', 'member-a');
  edge.context.ChurchCloud.endEditSession('members', 'member-a');
  const chromeAfterDrop = openRecord(chrome, 'members', 'member-a');
  submitChange(chrome, 'members', 'member-a', chromeAfterDrop, { phone: '519-555-0140' });
  await flush();
  edge.emit('members', [liveDoc(store, 'members', 'member-a')]);
  edge.context.document.getElementById('conflictModal').classList.add('hidden');
  submitChange(edge, 'members', 'member-a', restored, { phone: '519-555-0141' });
  await flush();
  assert.strictEqual(edge.elements.get('conflictModal').classList.contains('hidden'), false);
  assert.ok(edge.elements.get('conflictBody').innerHTML.includes(restored.phone));
  assert.strictEqual(store.get('members/member-a').phone, '519-555-0140');
  console.log('ok - saving restores a missing edit baseline instead of overwriting');

  const service = {
    id: 'svc-test',
    date: '2026-12-06',
    startTime: '10:00',
    type: 'Sabbath Service',
    title: 'Faith',
    revision: 1
  };
  const serviceStore = new Map();
  putDoc(serviceStore, 'services', service);
  const serviceChrome = installClient({
    seed: { services: [service] },
    store: serviceStore,
    currentUser: { uid: 'chrome-user' }
  });
  const serviceEdge = installClient({
    seed: { services: [service] },
    store: serviceStore,
    currentUser: { uid: 'edge-user' }
  });
  await bootCloud(serviceChrome);
  await bootCloud(serviceEdge);
  async function serviceCycle(chromeTitle, edgeTitle, keepMine) {
    const chromeOpened = openRecord(serviceChrome, 'services', 'svc-test');
    const edgeOpened = openRecord(serviceEdge, 'services', 'svc-test');
    submitChange(serviceChrome, 'services', 'svc-test', chromeOpened, { title: chromeTitle });
    await flush();
    serviceEdge.emit('services', [liveDoc(serviceStore, 'services', 'svc-test')]);
    serviceEdge.context.document.getElementById('conflictModal').classList.add('hidden');
    const rendersBefore = serviceEdge.renders || 0;
    submitChange(serviceEdge, 'services', 'svc-test', edgeOpened, { title: edgeTitle });
    await flush();
    assert.strictEqual(serviceEdge.elements.get('conflictModal').classList.contains('hidden'), false, edgeTitle);
    assert.strictEqual(serviceStore.get('services/svc-test').title, chromeTitle);
    if (keepMine) {
      serviceEdge.elements.get('btnConflictKeepMine').click();
      assert.ok((serviceEdge.renders || 0) > rendersBefore);
      await flush();
      assert.strictEqual(serviceStore.get('services/svc-test').title, edgeTitle);
    } else {
      serviceEdge.elements.get('btnConflictKeepTheirs').click();
      assert.ok((serviceEdge.renders || 0) > rendersBefore);
      assert.strictEqual(serviceEdge.getState().services.find((row) => row.id === 'svc-test').title, chromeTitle);
      await flush();
      assert.strictEqual(serviceStore.get('services/svc-test').title, chromeTitle);
    }
    const saved = liveDoc(serviceStore, 'services', 'svc-test');
    serviceChrome.emit('services', [saved]);
    serviceEdge.emit('services', [saved]);
    await flush();
    assert.strictEqual(serviceChrome.getState().services.find((row) => row.id === 'svc-test').title, saved.title);
    assert.strictEqual(serviceEdge.getState().services.find((row) => row.id === 'svc-test').title, saved.title);
  }
  await serviceCycle('Hope', 'Peace', false);
  await serviceCycle('Love', 'Grace', true);
  console.log('ok - service edits follow the same conflict lifecycle');
}

function attendancePerson(id, lastName) {
  return {
    id,
    firstName: 'Test',
    lastName,
    name: 'Test ' + lastName,
    status: 'Active',
    membershipCategory: 'Member',
    revision: 1
  };
}

function attendanceSnapshot(store) {
  const docs = [];
  for (const [key, data] of store) {
    if (!key.startsWith('attendance/')) continue;
    docs.push(Object.assign({ id: key.slice('attendance/'.length) }, data));
  }
  return docs;
}

function presentMemberIds(store) {
  const ids = [];
  for (const [key, data] of store) {
    if (!key.startsWith('attendance/')) continue;
    if (data && data.kind === 'entry' && data.present && data.serviceId === 'svc-test') ids.push(data.memberId);
  }
  return ids.sort();
}

async function bootAttendancePair(store, seed) {
  const chrome = installClient({ seed, store, currentUser: { uid: 'chrome-user' } });
  const edge = installClient({ seed, store, currentUser: { uid: 'edge-user' } });
  async function boot(harness) {
    await harness.context.ChurchCloud.boot({
      getState: harness.getState,
      setState: harness.setState,
      freshState: () => ChurchModel.emptyShell(),
      render() {
        const editor = harness.attendanceEditor;
        if (!editor || !harness.context.ChurchCloud.shouldKeepAttendanceUi()) return;
        const service = harness.getState().services.find((row) => row.id === editor.serviceId);
        const synced = ChurchModel.syncAttendanceEditor({
          baselineIds: editor.baseline,
          checkedIds: [...editor.checked],
          latestIds: (service && service.attendedBy) || []
        });
        editor.baseline = synced.baselineIds.slice();
        editor.checked = new Set(synced.checkedIds);
        editor.syncs += 1;
      },
      showToast(message) { harness.toasts.push(message); },
      isAttendanceEditorOpen: () => !!harness.attendanceEditor,
      exportBackup() {}
    });
    await flush();
    harness.context.ChurchCloud.watchAttendance('svc-test');
    await flush();
  }
  await boot(chrome);
  await boot(edge);
  return { chrome, edge };
}

function openAttendanceEditor(harness) {
  const present = harness.getState().services.find((row) => row.id === 'svc-test').attendedBy.slice();
  harness.attendanceEditor = {
    serviceId: 'svc-test',
    order: ['member-b', 'member-a'],
    baseline: present.slice(),
    checked: new Set(present),
    syncs: 0
  };
}

function editorChecks(harness) {
  return [...harness.attendanceEditor.checked].sort();
}

function saveEditor(harness) {
  const saved = ChurchModel.applyAttendanceEdit(harness.getState(), 'svc-test', {
    official: true,
    baselineIds: harness.attendanceEditor.baseline,
    checkedIds: [...harness.attendanceEditor.checked],
    latestIds: harness.context.ChurchCloud.serverAttendanceIds('svc-test'),
    recordedAt: '2026-12-06T16:00:00.000Z'
  });
  assert.ok(saved);
  harness.context.ChurchCloud.afterLocalSave();
}

function showSavedEditor(harness) {
  const present = harness.getState().services.find((row) => row.id === 'svc-test').attendedBy.slice();
  const order = harness.attendanceEditor.order.slice();
  harness.attendanceEditor.baseline = present.slice();
  harness.attendanceEditor.checked = new Set(present);
  harness.attendanceEditor.order = order;
}

async function liveAttendanceEditorTest() {
  const memberA = attendancePerson('member-a', 'Member A');
  const memberB = attendancePerson('member-b', 'Member B');
  const service = {
    id: 'svc-test',
    date: '2026-12-06',
    type: 'Sabbath Service',
    title: 'TEST – Sabbath Service',
    revision: 1
  };
  const entryA = {
    id: ChurchModel.attendanceDocId('svc-test', 'member-a'),
    kind: 'entry',
    serviceId: 'svc-test',
    memberId: 'member-a',
    serviceDate: '2026-12-06',
    present: true,
    revision: 1
  };
  const marker = {
    id: ChurchModel.attendanceMarkerId('svc-test'),
    kind: 'marker',
    serviceId: 'svc-test',
    serviceDate: '2026-12-06',
    recordedAt: '2026-12-06T15:00:00.000Z',
    revision: 1
  };

  function makePair() {
    const store = new Map();
    const seed = {
      members: [memberA, memberB],
      services: [service],
      attendance: [entryA, marker]
    };
    putDoc(store, 'members', memberA);
    putDoc(store, 'members', memberB);
    putDoc(store, 'services', service);
    putDoc(store, 'attendance', entryA);
    putDoc(store, 'attendance', marker);
    return { store, seed };
  }

  const first = makePair();
  const removing = await bootAttendancePair(first.store, first.seed);
  openAttendanceEditor(removing.chrome);
  openAttendanceEditor(removing.edge);
  const chromeOrder = removing.chrome.attendanceEditor.order.join(',');
  const edgeOrder = removing.edge.attendanceEditor.order.join(',');
  assert.deepStrictEqual(editorChecks(removing.chrome), ['member-a']);
  assert.deepStrictEqual(editorChecks(removing.edge), ['member-a']);

  removing.chrome.attendanceEditor.checked.delete('member-a');
  saveEditor(removing.chrome);
  await flush();
  showSavedEditor(removing.chrome);
  assert.deepStrictEqual(editorChecks(removing.chrome), []);
  assert.strictEqual(removing.chrome.attendanceEditor.order.join(','), chromeOrder);

  removing.edge.attendanceEditor.checked.add('member-b');
  removing.edge.emit('attendance', attendanceSnapshot(first.store));
  await flush();
  assert.deepStrictEqual(editorChecks(removing.edge), ['member-b']);
  assert.ok(!removing.edge.attendanceEditor.baseline.includes('member-b'));
  assert.strictEqual(removing.edge.attendanceEditor.order.join(','), edgeOrder);
  const edgeEditor = removing.edge.attendanceEditor;
  saveEditor(removing.edge);
  await flush();
  assert.strictEqual(removing.edge.attendanceEditor, edgeEditor);
  assert.deepStrictEqual(presentMemberIds(first.store), ['member-b']);

  const chromeEditor = removing.chrome.attendanceEditor;
  removing.chrome.emit('attendance', attendanceSnapshot(first.store));
  await flush();
  assert.strictEqual(removing.chrome.attendanceEditor, chromeEditor);
  assert.deepStrictEqual(editorChecks(removing.chrome), ['member-b']);
  assert.deepStrictEqual(removing.chrome.attendanceEditor.baseline, ['member-b']);
  assert.strictEqual(removing.chrome.attendanceEditor.order.join(','), chromeOrder);
  assert.ok(removing.chrome.attendanceEditor.syncs >= 1);
  removing.edge.emit('attendance', attendanceSnapshot(first.store));
  await flush();
  assert.deepStrictEqual(editorChecks(removing.edge), ['member-b']);
  assert.strictEqual(removing.edge.attendanceEditor.order.join(','), edgeOrder);

  const entryBKey = 'attendance/' + ChurchModel.attendanceDocId('svc-test', 'member-b');
  first.store.set(entryBKey, Object.assign({}, first.store.get(entryBKey), { present: false }));
  removing.chrome.emit('attendance', attendanceSnapshot(first.store));
  await flush();
  assert.deepStrictEqual(editorChecks(removing.chrome), []);
  assert.deepStrictEqual(removing.chrome.attendanceEditor.baseline, []);
  saveEditor(removing.chrome);
  await flush();
  assert.deepStrictEqual(presentMemberIds(first.store), []);
  console.log('ok - open attendance editors show remote additions and removals without reopening');

  const second = makePair();
  const keeping = await bootAttendancePair(second.store, second.seed);
  openAttendanceEditor(keeping.chrome);
  openAttendanceEditor(keeping.edge);
  const unsavedOrder = keeping.chrome.attendanceEditor.order.join(',');
  keeping.chrome.attendanceEditor.checked.delete('member-a');
  keeping.edge.attendanceEditor.checked.add('member-b');
  saveEditor(keeping.edge);
  await flush();
  assert.deepStrictEqual(presentMemberIds(second.store), ['member-a', 'member-b']);
  const unsavedEditor = keeping.chrome.attendanceEditor;
  keeping.chrome.emit('attendance', attendanceSnapshot(second.store));
  await flush();
  assert.strictEqual(keeping.chrome.attendanceEditor, unsavedEditor);
  assert.deepStrictEqual(editorChecks(keeping.chrome), ['member-b']);
  assert.ok(keeping.chrome.attendanceEditor.baseline.includes('member-a'));
  assert.strictEqual(keeping.chrome.attendanceEditor.order.join(','), unsavedOrder);
  saveEditor(keeping.chrome);
  await flush();
  assert.deepStrictEqual(presentMemberIds(second.store), ['member-b']);
  keeping.edge.emit('attendance', attendanceSnapshot(second.store));
  await flush();
  assert.deepStrictEqual(editorChecks(keeping.edge), ['member-b']);
  assert.deepStrictEqual(editorChecks(keeping.chrome), ['member-b']);
  assert.strictEqual(keeping.edge.attendanceEditor.order.join(','), unsavedOrder);
  console.log('ok - an unsaved attendance selection survives a remote snapshot and both editors converge');
}

// Cause of "0% attendance" in a browser that was open during an import: attendance was read once at
// start-up, for the services that existed then. Services imported later were never given attendance,
// and attendance saved elsewhere never arrived. Attendance now stays live for every service.
async function attendanceStaysLiveTest() {
  const store = new Map();
  const open = installClient({ seed: { members: [], services: [] }, store, currentUser: { uid: 'open-user' } });
  await bootCloud(open);
  assert.strictEqual(open.getState().services.length, 0, 'the browser starts on an empty database');
  assert.strictEqual(open.context.ChurchCloud.attendanceRange().live, false, 'nothing to cover yet');

  const attendanceRow = (serviceId, date, memberId) => ({
    id: ChurchModel.attendanceDocId(serviceId, memberId), kind: 'entry', serviceId, memberId, serviceDate: date, present: true, revision: 1
  });
  const markerRow = (serviceId, date) => ({
    id: ChurchModel.attendanceMarkerId(serviceId), kind: 'marker', serviceId, serviceDate: date, recordedAt: date + 'T16:00:00.000Z', revision: 1
  });
  const service = (id, date, title) => ({ id, date, type: 'Sabbath Morning', title, revision: 1 });
  const members = [attendancePerson('member-a', 'A'), attendancePerson('member-b', 'B')];

  // Another session imports members, services and attendance while this browser stays open.
  open.emit('members', members);
  open.emit('services', [service('s1', '2026-11-07', 'One'), service('s2', '2026-11-14', 'Two'), service('s3', '2026-12-05', 'Unrecorded')]);
  await flush();
  assert.strictEqual(open.getState().services.length, 3, 'services arrive through their own listener');
  assert.strictEqual(open.context.ChurchCloud.attendanceRange().live, true, 'a live attendance range starts when services arrive');
  assert.strictEqual(open.context.ChurchCloud.attendanceRange().from, '2026-11-07');

  open.emit('attendance', [
    attendanceRow('s1', '2026-11-07', 'member-a'), attendanceRow('s1', '2026-11-07', 'member-b'), markerRow('s1', '2026-11-07'),
    attendanceRow('s2', '2026-11-14', 'member-a'), markerRow('s2', '2026-11-14')
  ]);
  await flush();
  const byId = (id) => open.getState().services.find((row) => row.id === id);
  assert.deepStrictEqual(byId('s1').attendedBy, ['member-a', 'member-b']);
  assert.deepStrictEqual(byId('s2').attendedBy, ['member-a']);
  assert.ok(byId('s1').attendanceRecordedAt && byId('s2').attendanceRecordedAt, 'recorded services carry their recorded time');
  assert.deepStrictEqual(byId('s3').attendedBy || [], [], 'a service nobody has recorded stays empty');
  assert.ok(!byId('s3').attendanceRecordedAt, 'a service nobody has recorded is not marked recorded');

  // A fresh load of the same data gives the same totals as the browser that stayed open.
  const fresh = installClient({ seed: { members, services: [service('s1', '2026-11-07', 'One'), service('s2', '2026-11-14', 'Two'), service('s3', '2026-12-05', 'Unrecorded')] }, store, currentUser: { uid: 'fresh-user' } });
  await bootCloud(fresh);
  const totals = (harness) => harness.getState().services.map((row) => row.id + ':' + (row.attendedBy || []).join('+') + ':' + (row.attendanceRecordedAt ? 'recorded' : 'open')).sort();
  assert.deepStrictEqual(totals(open), totals(fresh), 'the open browser and a fresh browser show the same attendance');

  // Unsaved edits survive while attendance arrives.
  const memberIndex = open.getState().members.findIndex((row) => row.id === 'member-a');
  const edited = ChurchModel.clone(open.getState());
  edited.members[memberIndex].phone = '519-555-0999';
  open.setState(edited);
  open.emit('attendance', [attendanceRow('s2', '2026-11-14', 'member-b')]);
  await flush();
  assert.deepStrictEqual(byId('s2').attendedBy, ['member-a', 'member-b'], 'attendance recorded elsewhere reaches the open browser');
  assert.strictEqual(open.getState().members.find((row) => row.id === 'member-a').phone, '519-555-0999', 'an unsaved edit is kept');

  // Someone removes a mark: the open browser follows.
  const removed = Object.assign(attendanceRow('s2', '2026-11-14', 'member-b'), { present: false, revision: 2 });
  open.emit('attendance', [removed]);
  await flush();
  assert.deepStrictEqual(byId('s2').attendedBy, ['member-a']);

  // A service dated before everything covered so far widens the range once and keeps the rest.
  open.emit('services', [service('s0', '2026-10-24', 'Earlier')]);
  await flush();
  assert.strictEqual(open.context.ChurchCloud.attendanceRange().from, '2026-10-24');
  open.emit('attendance', [attendanceRow('s0', '2026-10-24', 'member-b'), markerRow('s0', '2026-10-24')]);
  await flush();
  assert.deepStrictEqual(byId('s0').attendedBy, ['member-b']);
  assert.deepStrictEqual(byId('s1').attendedBy, ['member-a', 'member-b'], 'earlier results are kept');
  console.log('ok - attendance imported or recorded elsewhere reaches an open browser, with unsaved edits kept');
}

function roleProfile(status, roles) {
  return {
    email: 'person@example.test',
    displayName: 'Person',
    status,
    roles,
    revision: 1
  };
}

const roleMemberSeed = {
  members: [{
    id: 'm1',
    firstName: 'Test',
    lastName: 'Member',
    name: 'Test Member',
    status: 'Active',
    membershipCategory: 'Member',
    revision: 1
  }]
};

async function bootRole(profile, extra) {
  const harness = installClient(Object.assign({
    profile,
    seed: roleMemberSeed
  }, extra || {}));
  await bootCloud(harness);
  harness.context.ChurchCloud.applyRoleGuards();
  return harness;
}

function hidden(harness, id) {
  return harness.context.document.getElementById(id).classList.contains('hidden');
}

function assertNoPermissionError(harness) {
  const error = harness.elements.get('cloudErrorLine');
  const detail = harness.elements.get('authGateDetail');
  const message = harness.elements.get('authGateMessage');
  assert.ok(!/permission/i.test(error.textContent || ''), error.textContent);
  assert.ok(!/permission/i.test(detail.textContent || ''), detail.textContent);
  assert.ok(!/permission/i.test(message.textContent || ''), message.textContent);
}

async function roleVisibilityBrowserTest() {
  const viewer = await bootRole(roleProfile('approved', ['viewer']));
  assert.strictEqual(viewer.getState().members.length, 1);
  assert.strictEqual(viewer.context.ChurchCloud.uiAccess().viewRecords, true);
  assert.strictEqual(hidden(viewer, 'btnDeleteService'), true);
  assert.strictEqual(hidden(viewer, 'btnQuickAdd'), true);
  assert.strictEqual(hidden(viewer, 'tabSettings'), true);
  assert.strictEqual(hidden(viewer, 'btnSaveAttendance'), true);
  assert.strictEqual(hidden(viewer, 'btnAttMarkAll'), true);
  assert.strictEqual(hidden(viewer, 'btnAttClearAll'), true);
  assert.strictEqual(hidden(viewer, 'btnExportMembersExcel'), true);
  assert.strictEqual(hidden(viewer, 'memberImportUpdates'), true);
  assert.strictEqual(hidden(viewer, 'btnCollectMemberInfo'), true);
  assert.strictEqual(hidden(viewer, 'btnAddMember'), true);
  assert.strictEqual(hidden(viewer, 'cloudImportPanel'), true);
  assert.strictEqual(hidden(viewer, 'btnCloudExport'), true);
  assert.strictEqual(hidden(viewer, 'btnExportEligibleExcel'), true);
  assert.strictEqual(hidden(viewer, 'btnLegalRegisterTools'), true);
  assert.strictEqual(hidden(viewer, 'btnPrintReport'), true);
  assert.strictEqual(hidden(viewer, 'memberCorporateVotingPanel'), true);
  assert.strictEqual(hidden(viewer, 'eligibleVoterKpi'), true);
  assert.strictEqual(hidden(viewer, 'btnPrintReportServices'), false);
  assert.strictEqual(hidden(viewer, 'btnPrintReportEssc'), false);
  assert.strictEqual(hidden(viewer, 'memberFilterStatus'), false);
  assert.strictEqual(viewer.context.document.body.dataset.editServices, '0');
  assert.strictEqual(viewer.context.document.body.dataset.showSettings, '0');
  assertNoPermissionError(viewer);
  const youth = ChurchModel.configureRole(ChurchModel.defaultRoleCatalog(), 'viewer', {
    members: 'edit', families: 'view', services: 'view', attendance: 'view', reports: 'view'
  }, { memberImport: true, memberExport: true });
  viewer.emitDoc('roleCatalog', Object.assign(ChurchModel.serializeRoleCatalog(youth.catalog), { revision: 2 }));
  await flush();
  viewer.context.ChurchCloud.applyRoleGuards();
  assert.strictEqual(viewer.context.ChurchCloud.uiAccess().editMembers, true);
  assert.strictEqual(hidden(viewer, 'btnExportMembersExcel'), false);
  assert.strictEqual(hidden(viewer, 'btnAddMember'), false);
  assert.strictEqual(hidden(viewer, 'tabSettings'), true);
  console.log('ok - a viewer sees lists and permitted reports without editing controls');

  const serviceRecorder = await bootRole(roleProfile('approved', ['serviceRecorder']));
  assert.strictEqual(hidden(serviceRecorder, 'btnDeleteService'), false);
  assert.strictEqual(hidden(serviceRecorder, 'btnQuickAdd'), false);
  assert.strictEqual(hidden(serviceRecorder, 'btnExportMembersExcel'), true);
  assert.strictEqual(hidden(serviceRecorder, 'btnAddMember'), true);
  assert.strictEqual(hidden(serviceRecorder, 'btnSaveAttendance'), true);
  assert.strictEqual(hidden(serviceRecorder, 'tabSettings'), true);
  assert.strictEqual(hidden(serviceRecorder, 'btnLegalRegisterTools'), true);

  const attendanceRecorder = await bootRole(roleProfile('approved', ['attendanceRecorder']));
  assert.strictEqual(hidden(attendanceRecorder, 'btnSaveAttendance'), false);
  assert.strictEqual(hidden(attendanceRecorder, 'btnAttMarkAll'), false);
  assert.strictEqual(hidden(attendanceRecorder, 'btnDeleteService'), true);
  assert.strictEqual(hidden(attendanceRecorder, 'btnQuickAdd'), true);
  assert.strictEqual(hidden(attendanceRecorder, 'btnExportMembersExcel'), true);
  assert.strictEqual(hidden(attendanceRecorder, 'tabSettings'), true);

  const membership = await bootRole(roleProfile('approved', ['membershipRecorder']));
  assert.strictEqual(hidden(membership, 'btnExportMembersExcel'), false);
  assert.strictEqual(hidden(membership, 'memberImportUpdates'), false);
  assert.strictEqual(hidden(membership, 'btnAddMember'), false);
  assert.strictEqual(hidden(membership, 'btnDeleteService'), true);
  assert.strictEqual(hidden(membership, 'btnSaveAttendance'), true);
  assert.strictEqual(hidden(membership, 'btnQuickAdd'), true);
  assert.strictEqual(hidden(membership, 'tabSettings'), true);
  assert.strictEqual(hidden(membership, 'btnLegalRegisterTools'), true);

  const both = await bootRole(roleProfile('approved', ['membershipRecorder', 'attendanceRecorder']));
  assert.strictEqual(both.context.ChurchCloud.uiAccess().editMembers, true);
  assert.strictEqual(both.context.ChurchCloud.uiAccess().recordAttendance, true);
  assert.strictEqual(both.context.ChurchCloud.uiAccess().editServices, false);
  assert.strictEqual(hidden(both, 'btnExportMembersExcel'), false);
  assert.strictEqual(hidden(both, 'btnSaveAttendance'), false);
  assert.strictEqual(hidden(both, 'btnDeleteService'), true);
  assert.strictEqual(hidden(both, 'tabSettings'), true);
  assert.strictEqual(hidden(both, 'btnCloudExport'), true);

  const serviceAndMembers = await bootRole(roleProfile('approved', ['membershipRecorder', 'serviceRecorder']));
  assert.strictEqual(hidden(serviceAndMembers, 'btnDeleteService'), false);
  assert.strictEqual(hidden(serviceAndMembers, 'btnExportMembersExcel'), false);
  assert.strictEqual(hidden(serviceAndMembers, 'btnQuickAdd'), false);
  assert.strictEqual(hidden(serviceAndMembers, 'btnSaveAttendance'), true);
  assert.strictEqual(hidden(serviceAndMembers, 'tabSettings'), true);

  const admin = await bootRole(roleProfile('approved', ['administrator']));
  assert.strictEqual(hidden(admin, 'tabSettings'), false);
  assert.strictEqual(hidden(admin, 'btnDeleteService'), false);
  assert.strictEqual(hidden(admin, 'btnSaveAttendance'), false);
  assert.strictEqual(hidden(admin, 'btnExportMembersExcel'), false);
  assert.strictEqual(hidden(admin, 'btnAddMember'), false);
  assert.strictEqual(hidden(admin, 'btnQuickAdd'), false);
  assert.strictEqual(hidden(admin, 'btnLegalRegisterTools'), false);
  assert.strictEqual(hidden(admin, 'btnCloudExport'), false);
  assert.strictEqual(hidden(admin, 'cloudImportPanel'), false);
  assert.strictEqual(admin.context.document.body.dataset.showSettings, '1');
  const rolesPanel = admin.context.document.getElementById('rolesPermissionsPanel');
  assert.ok(rolesPanel.innerHTML.includes('Church Board Member'));
  assert.ok(rolesPanel.innerHTML.includes('Service &amp; Attendance Recorder'));
  assert.ok(rolesPanel.innerHTML.includes('>Create<'));
  assert.ok(/protected/i.test(rolesPanel.innerHTML));
  assert.strictEqual(rolesPanel.querySelectorAll('[data-role-editor]').length, 1);
  const headerEl = (id) => admin.context.document.getElementById(id);
  assert.ok(headerEl('cloudAvatar').textContent.length >= 1 && headerEl('cloudAvatar').textContent !== '?');
  assert.strictEqual(headerEl('cloudAvatar').disabled, false);
  assert.ok(/account menu for /.test(headerEl('cloudAvatar').getAttribute('aria-label') || ''));
  assert.ok((headerEl('cloudAvatar').getAttribute('aria-label') || '').startsWith(headerEl('cloudAvatar').textContent + ','), 'the accessible name starts with the visible initials');
  assert.strictEqual(headerEl('cloudRoleLabel').textContent, 'Role');
  assert.ok(/Administrator/.test(headerEl('cloudRoleLine').innerHTML));
  assert.ok(/class="badge"/.test(headerEl('cloudRoleLine').innerHTML));
  assert.strictEqual(headerEl('cloudConnBadge').dataset.tone, 'success');
  assert.strictEqual(headerEl('cloudConnLine').textContent, 'Connected');
  assert.strictEqual(headerEl('cloudSaveBadge').dataset.tone, 'success');
  assert.strictEqual(hidden(admin, 'tabOverview'), false);
  assert.deepStrictEqual(Array.from(admin.context.ChurchCloud.roleNames()), ['Administrator']);
  console.log('ok - recorder roles combine and administrators keep assigned controls');

  const pending = await bootRole(roleProfile('pending', []));
  assert.strictEqual(pending.getState().members.length, 0);
  assert.ok(/not approved/i.test(pending.elements.get('authGateMessage').textContent));
  assert.strictEqual(pending.elements.get('authGate').classList.contains('hidden'), false);
  assert.strictEqual(pending.elements.get('btnGateSignOut').classList.contains('hidden'), false, 'a signed-in account behind the approval notice can sign out');
  assert.strictEqual(pending.elements.get('cloudAvatar').disabled, false);
  assert.ok(pending.elements.get('cloudRoleLine').innerHTML.includes('No role assigned'));
  assert.strictEqual(hidden(pending, 'btnDeleteService'), true);
  assert.strictEqual(hidden(pending, 'tabSettings'), true);
  assert.strictEqual(hidden(pending, 'tabOverview'), true);
  assertNoPermissionError(pending);

  const disabled = await bootRole(roleProfile('disabled', ['administrator']));
  assert.strictEqual(disabled.getState().members.length, 0);
  assert.ok(/disabled/i.test(disabled.elements.get('authGateMessage').textContent));
  assert.strictEqual(hidden(disabled, 'btnQuickAdd'), true);
  assertNoPermissionError(disabled);
  console.log('ok - pending and disabled accounts cannot see church records');

  const fresh = installClient({ profileMissing: true, seed: roleMemberSeed, store: new Map() });
  await bootCloud(fresh);
  const created = fresh.createdProfiles();
  assert.strictEqual(created.length, 1);
  assert.strictEqual(created[0].data.status, 'pending');
  assert.deepStrictEqual(created[0].data.roles, []);
  assert.strictEqual(fresh.getState().members.length, 0);
  assert.ok(/not approved/i.test(fresh.elements.get('authGateMessage').textContent));
  fresh.emitProfile(roleProfile('approved', ['viewer']));
  await flush();
  assert.strictEqual(fresh.getState().members.length, 1);
  fresh.context.ChurchCloud.applyRoleGuards();
  assert.strictEqual(hidden(fresh, 'btnDeleteService'), true);
  assert.strictEqual(hidden(fresh, 'tabSettings'), true);
  assert.strictEqual(fresh.elements.get('authGate').classList.contains('hidden'), true);
  assert.strictEqual(fresh.elements.get('authGateDetail').textContent, '');
  assert.strictEqual(fresh.createdProfiles().length, 1);
  console.log('ok - a new account stays pending until an administrator approves viewer access');

  const session = await bootRole(roleProfile('approved', ['administrator']));
  assert.strictEqual(session.getState().members.length, 1);
  session.context.window.__churchConflicts = [{ field: 'phone' }];
  session.context.window.__churchImportJson = { members: [] };
  const dialog = (id) => session.context.document.getElementById(id);
  dialog('conflictModal').classList.remove('hidden');
  dialog('helpModal').classList.remove('hidden');
  dialog('modal').classList.remove('hidden');
  dialog('memberEditOverlay').classList.remove('hidden');
  dialog('authGateDetail').textContent = 'Google sign-in did not finish.';
  await session.context.ChurchCloud.signOut();
  await flush();
  assert.strictEqual(session.getState().members.length, 0);
  assert.strictEqual(dialog('authGate').classList.contains('hidden'), false);
  assert.strictEqual(dialog('conflictModal').classList.contains('hidden'), true);
  assert.strictEqual(dialog('helpModal').classList.contains('hidden'), true);
  assert.strictEqual(dialog('modal').classList.contains('hidden'), true);
  assert.strictEqual(dialog('memberEditOverlay').classList.contains('hidden'), true);
  assert.strictEqual(session.context.window.__churchConflicts.length, 0);
  assert.strictEqual(session.context.window.__churchImportJson, null);
  assertNoPermissionError(session);
  session.failListeners('members', { code: 'permission-denied', message: 'Missing or insufficient permissions.' });
  assertNoPermissionError(session);
  assert.strictEqual(session.elements.get('cloudErrorLine').textContent, '');
  console.log('ok - sign-out clears church records and ignores permission errors');

  const switching = await bootRole(roleProfile('approved', ['administrator']));
  switching.elements.get('authGateDetail').textContent = 'popup closed by user';
  switching.elements.get('cloudErrorLine').textContent = 'popup closed by user';
  await switching.signInAs(
    { uid: 'viewer-1', email: 'view@example.test', displayName: 'Viewer' },
    roleProfile('approved', ['viewer'])
  );
  await flush();
  assert.strictEqual(switching.getState().members.some((member) => member.id === 'm1'), true);
  switching.context.ChurchCloud.applyRoleGuards();
  assert.strictEqual(hidden(switching, 'btnDeleteService'), true);
  assert.strictEqual(hidden(switching, 'tabSettings'), true);
  assert.strictEqual(switching.elements.get('authGateDetail').textContent, '');
  assert.strictEqual(switching.elements.get('cloudErrorLine').textContent, '');
  assert.strictEqual(switching.elements.get('authGate').classList.contains('hidden'), true);

  await switching.signInAs(null);
  await flush();
  assert.strictEqual(switching.getState().members.length, 0);
  assert.strictEqual(switching.elements.get('authGate').classList.contains('hidden'), false);
  assertNoPermissionError(switching);
  switching.failListeners('members', { code: 'permission-denied', message: 'Missing or insufficient permissions.' });
  assert.strictEqual(switching.elements.get('cloudErrorLine').textContent, '');
  console.log('ok - account switching clears the previous church records and stale sign-in errors');

  const live = await bootRole(roleProfile('approved', ['administrator']));
  assert.strictEqual(live.getState().members.length, 1);
  live.emitProfile(roleProfile('disabled', []));
  await flush();
  assert.strictEqual(live.getState().members.length, 0);
  assert.ok(/disabled/i.test(live.elements.get('authGateMessage').textContent));
  assert.strictEqual(live.elements.get('authGate').classList.contains('hidden'), false);
  live.failListeners('services', { code: 'permission-denied', message: 'Missing or insufficient permissions.' });
  live.failListeners('members', { code: 'permission-denied', message: 'Missing or insufficient permissions.' });
  assertNoPermissionError(live);
  live.emitProfile(roleProfile('approved', ['viewer']));
  await flush();
  assert.strictEqual(live.getState().members.length, 1);
  live.context.ChurchCloud.applyRoleGuards();
  assert.strictEqual(hidden(live, 'btnDeleteService'), true);
  assert.strictEqual(hidden(live, 'tabSettings'), true);
  assert.strictEqual(live.elements.get('authGate').classList.contains('hidden'), true);
  assert.strictEqual(live.elements.get('authGateDetail').textContent, '');
  console.log('ok - revoking access while the app is open clears records without a permission error');
}

function rolesHost(harness) {
  return harness.context.document.getElementById('rolesPermissionsPanel');
}

async function roleEditorUiTest() {
  const store = new Map();
  const admin = await bootRole(roleProfile('approved', ['administrator']), { store });
  const panel = () => rolesHost(admin);
  assert.strictEqual(panel().querySelectorAll('[data-role-editor]').length, 1);
  assert.strictEqual(panel().querySelectorAll('select[data-role-level]').length, 0);
  assert.strictEqual(panel().querySelectorAll('[data-level="none"]').length, 7);
  assert.strictEqual(panel().querySelectorAll('[data-level="view"]').length, 7);
  assert.strictEqual(panel().querySelectorAll('[data-level="edit"]').length, 7);
  assert.ok(panel().querySelector('#btnCreateRole'));
  assert.ok(panel().querySelector('#btnDuplicateRole'));
  assert.ok(panel().querySelector('#btnRenameRole'));
  assert.ok(panel().querySelector('#btnRemoveRole'));
  assert.ok(panel().querySelector('#btnResetRoleDefaults'));
  assert.ok(panel().querySelector('#btnSaveRolePermissions'));
  assert.ok(panel().innerHTML.includes('Imports and exports'));
  assert.ok(/protected/i.test(panel().innerHTML));
  assert.strictEqual(panel().innerHTML.includes('>Save role<'), false);
  const label = panel().querySelector('label[for="roleSelect"]');
  assert.ok(label && label.textContent.includes('Select role to manage'));
  const toolbar = panel().querySelector('#roleSelect').parent;
  assert.ok(toolbar.classList.contains('role-toolbar'));
  const toolbarIds = toolbar.children.map((child) => child.id);
  assert.deepStrictEqual(toolbarIds, ['roleSelect', 'btnCreateRole', 'btnDuplicateRole', 'btnRenameRole', 'btnRemoveRole']);
  assert.ok(panel().querySelector('#btnRemoveRole').classList.contains('role-remove-btn'));
  assert.strictEqual(panel().querySelector('#btnCreateRole').classList.contains('role-remove-btn'), false);
  const editor = panel().querySelector('[data-role-editor]');
  assert.ok(editor.querySelector('h4').textContent.includes('Function permissions'));
  const selectedName = panel().querySelector('#roleSelect option[value="attendanceRecorder"]').textContent;
  assert.strictEqual(editor.innerHTML.includes(selectedName), false);
  const grid = editor.children.find((child) => child.classList.contains('role-grid'));
  assert.ok(grid);
  assert.strictEqual(grid.children.filter((child) => child.classList.contains('role-row')).length, 7);
  const optionValues = panel().querySelectorAll('#roleSelect option').map((option) => option.value);
  assert.strictEqual(optionValues.includes('administrator'), false);
  assert.ok(optionValues.includes('membershipRecorder'));
  assert.ok(optionValues.includes('serviceAttendanceRecorder'));
  assert.ok(optionValues.includes('boardMember'));
  assert.ok(optionValues.includes('viewer'));
  assert.strictEqual(panel().querySelector('#roleSelect').value, 'attendanceRecorder');
  assert.strictEqual(panel().querySelector('[data-role-editor]').getAttribute('data-role-editor'), 'attendanceRecorder');

  panel().querySelector('[data-area="members"][data-level="edit"]').click();
  assert.ok(panel().querySelector('[data-role-dirty="1"]'));
  assert.strictEqual(panel().querySelector('[data-area="members"][data-level="edit"]').getAttribute('aria-pressed'), 'true');
  let asks = 0;
  admin.context.confirm = () => {
    asks += 1;
    return false;
  };
  let select = panel().querySelector('#roleSelect');
  select.value = 'viewer';
  select.emit('change');
  assert.strictEqual(asks, 1);
  assert.strictEqual(panel().querySelector('#roleSelect').value, 'attendanceRecorder');
  assert.strictEqual(panel().querySelector('[data-area="members"][data-level="edit"]').getAttribute('aria-pressed'), 'true');
  admin.context.confirm = () => true;
  panel().querySelector('#btnRemoveRole').click();
  assert.strictEqual(panel().querySelector('[data-role-editor]'), null);
  assert.ok(panel().innerHTML.includes('No accounts currently use this role'));
  panel().querySelector('#btnCancelRoleRemoval').click();
  assert.strictEqual(panel().querySelector('[data-role-editor]').getAttribute('data-role-editor'), 'attendanceRecorder');
  assert.strictEqual(panel().querySelector('[data-area="members"][data-level="view"]').getAttribute('aria-pressed'), 'true');

  panel().querySelector('[data-area="members"][data-level="edit"]').click();
  panel().querySelector('[data-action="memberExport"]').click();
  panel().querySelector('#btnSaveRolePermissions').click();
  await flush();
  // The stored document keeps permissions only in the enforced index. The
  // role records carry names and actions. Every screen derives permissions
  // from the index, so what is shown is what rules enforce.
  const shownCatalog = () => ChurchModel.normalizeRoleCatalog(store.get('roleCatalog/app'));
  let catalog = store.get('roleCatalog/app');
  assert.strictEqual(catalog.roles.attendanceRecorder.permissions, undefined);
  assert.strictEqual(catalog.administratorUids, undefined);
  assert.ok(catalog.index.membersEdit.includes('attendanceRecorder'));
  assert.strictEqual(shownCatalog().roles.attendanceRecorder.permissions.members, 'edit');
  assert.strictEqual(catalog.roles.attendanceRecorder.actions.memberExport, true);
  assert.strictEqual(catalog.roles.attendanceRecorder.id, 'attendanceRecorder');
  assert.strictEqual(panel().querySelector('[data-role-dirty="1"]'), null);

  panel().querySelector('#btnResetRoleDefaults').click();
  await flush();
  catalog = store.get('roleCatalog/app');
  assert.ok(!catalog.index.membersEdit.includes('attendanceRecorder'));
  assert.ok(catalog.index.membersView.includes('attendanceRecorder'));
  assert.strictEqual(shownCatalog().roles.attendanceRecorder.permissions.members, 'view');
  assert.strictEqual(catalog.roles.attendanceRecorder.actions.memberExport, false);

  panel().querySelector('#btnRenameRole').click();
  panel().querySelector('#roleNameInput').value = 'Attendance Team';
  panel().querySelector('#btnApplyRoleName').click();
  await flush();
  catalog = store.get('roleCatalog/app');
  assert.strictEqual(catalog.roles.attendanceRecorder.name, 'Attendance Team');
  assert.ok(panel().querySelector('#roleSelect option[value="attendanceRecorder"]').textContent.includes('Attendance Team'));

  panel().querySelector('#btnDuplicateRole').click();
  await flush();
  catalog = store.get('roleCatalog/app');
  const copy = Object.values(catalog.roles).find((role) => role.name === 'Copy of Attendance Team');
  assert.ok(copy);
  assert.notStrictEqual(copy.id, 'attendanceRecorder');
  assert.strictEqual(copy.predefined, false);
  assert.ok(catalog.index.attendanceEdit.includes(copy.id));
  assert.strictEqual(shownCatalog().roles[copy.id].permissions.attendance, 'edit');
  assert.strictEqual(panel().querySelector('[data-role-editor]').getAttribute('data-role-editor'), copy.id);
  assert.strictEqual(panel().querySelector('#btnResetRoleDefaults').disabled, true);

  panel().querySelector('#btnCreateRole').click();
  panel().querySelector('#roleNameInput').value = 'Youth Team';
  panel().querySelector('#btnApplyRoleName').click();
  await flush();
  catalog = store.get('roleCatalog/app');
  const youth = Object.values(catalog.roles).find((role) => role.name === 'Youth Team');
  assert.ok(youth);
  assert.strictEqual(shownCatalog().roles[youth.id].permissions.members, 'none');
  assert.strictEqual(shownCatalog().roles[youth.id].permissions.services, 'none');
  assert.ok(Object.entries(catalog.index).every(([, ids]) => !ids.includes(youth.id)));
  assert.strictEqual(youth.actions.memberImport, false);
  assert.strictEqual(youth.predefined, false);
  assert.strictEqual(panel().querySelectorAll('[data-role-editor]').length, 1);
  assert.strictEqual(panel().querySelector('[data-role-editor]').getAttribute('data-role-editor'), youth.id);

  admin.emit('users', [
    {
      id: 'user-1',
      email: 'person@example.test',
      displayName: 'Person',
      status: 'approved',
      roles: ['administrator'],
      revision: 1
    },
    {
      id: 'pat',
      email: 'pat@example.test',
      displayName: 'Pat',
      status: 'approved',
      roles: ['viewer'],
      revision: 1
    }
  ]);
  await flush();
  select = panel().querySelector('#roleSelect');
  select.value = 'viewer';
  select.emit('change');
  panel().querySelector('#btnRemoveRole').click();
  assert.ok(panel().innerHTML.includes('Pat'));
  assert.ok(panel().innerHTML.includes('Remove this assignment'));
  assert.ok(panel().innerHTML.includes('Replace with the checked roles'));
  const decision = panel().querySelector('[data-role-decision="pat"]');
  decision.value = 'nope';
  panel().querySelector('#btnConfirmRoleRemoval').click();
  await flush();
  assert.ok(admin.toasts.some((message) => /needs reassignment or removal/.test(message)));
  assert.ok(store.get('roleCatalog/app').roles.viewer);
  decision.value = 'remove';
  panel().querySelector('#btnConfirmRoleRemoval').click();
  await flush();
  assert.strictEqual(store.get('roleCatalog/app').roles.viewer, undefined);
  assert.deepStrictEqual(store.get('users/pat').roles, []);
  assert.ok(admin.toasts.some((message) => /grants revoked/.test(message)));

  const audits = [...store.entries()]
    .filter(([key]) => key.startsWith('auditLogs/'))
    .map(([key, data]) => ({ path: key, data }));
  const actions = audits.map((item) => item.data.action);
  // Each catalog write carries an audit entry named by the catalog revision,
  // the id rules require, and a server-stamped time.
  const catalogAudits = audits.filter((item) => item.data.action.startsWith('roles.'));
  assert.ok(catalogAudits.length >= 6);
  for (const item of catalogAudits) {
    assert.strictEqual(item.path, 'auditLogs/' + item.data.id);
    assert.ok(/^roles_r\d+$/.test(item.data.id));
    assert.ok(item.data.serverAt);
    assert.strictEqual(item.data.actorUid, 'user-1');
  }
  assert.ok(actions.includes('roles.configure'));
  assert.ok(actions.includes('roles.reset'));
  assert.ok(actions.includes('roles.rename'));
  assert.ok(actions.includes('roles.duplicate'));
  assert.ok(actions.includes('roles.create'));
  assert.ok(actions.includes('roles.remove'));
  const duplicateAudit = audits.find((item) => item.data.action === 'roles.duplicate');
  assert.strictEqual(duplicateAudit.data.details.sourceId, 'attendanceRecorder');
  assert.notStrictEqual(duplicateAudit.data.details.roleId, 'attendanceRecorder');
  console.log('ok - the role editor edits one role at a time and keeps removal safeguards');
}

async function recorderSaveSecurityTest() {
  const member = { id: 'member-r', firstName: 'Rae', lastName: 'Lee', name: 'Rae Lee', status: 'Active', phone: '519-555-0100', revision: 1 };
  const store = new Map();
  putDoc(store, 'members', member);
  const recorder = installClient({
    seed: { members: [member] },
    store,
    currentUser: { uid: 'recorder-1', email: 'rec@example.test' },
    profile: { email: 'rec@example.test', displayName: 'Rec', status: 'approved', roles: ['membershipRecorder'], revision: 1 }
  });
  await bootCloud(recorder);
  const opened = openRecord(recorder, 'members', 'member-r');
  submitChange(recorder, 'members', 'member-r', opened, {
    phone: '519-555-0199',
    corporateVoting: { boardAdmitted: null, legalRegisterCurrent: null, legalRegisterEnteredAt: '' }
  });
  await flush();
  assert.strictEqual(store.get('members/member-r').phone, '519-555-0199');
  assert.strictEqual(store.get('members/member-r').corporateVoting, undefined);
  assert.ok(![...store.keys()].some((key) => key.startsWith('memberVoting/')));
  assert.ok(!recorder.txReads().some((docPath) => docPath.startsWith('auditLogs/')));
  assert.ok([...store.keys()].some((key) => key.startsWith('auditLogs/')));
  console.log('ok - a membership recorder save skips voting placeholders and never reads the audit log');
}

function userRow(id, name, status, roles) {
  return { id, email: id + '@example.test', displayName: name, status, roles, revision: 1 };
}

function auditsIn(store) {
  return [...store.entries()].filter(([key]) => key.startsWith('auditLogs/')).map(([key, data]) => ({ key, data }));
}

const same = (actual, expected) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected);

async function adminRegistryBrowserTest() {
  const store = new Map();
  const admin = await bootRole(roleProfile('approved', ['administrator']), { store });
  const list = admin.elements.get('cloudUsersList');
  list.id = 'cloudUsersList';
  admin.emit('users', [
    userRow('user-1', 'Ann', 'approved', ['administrator']),
    userRow('bob', 'Bob', 'approved', ['administrator']),
    userRow('cy', 'Cy', 'approved', ['viewer'])
  ]);
  await flush();
  assert.ok(list.innerHTML.includes('Set up administrator list'));
  const bobBox = () => list.querySelector('input[data-uid="bob"][data-role="administrator"]');
  const cyBox = () => list.querySelector('input[data-uid="cy"][data-role="boardMember"]');

  // Until the list exists, adding or removing an administrator is refused and nothing is written.
  bobBox().click();
  list.querySelector('[data-approve="bob"]').click();
  await flush();
  same(store.get('users/bob').roles, ['administrator']);
  assert.ok(admin.toasts.some((message) => /administrator list is not set up/.test(message)));
  assert.strictEqual(auditsIn(store).filter((item) => item.data.action === 'users.update').length, 0);

  // Changes that do not touch administrators never need the list.
  cyBox().click();
  list.querySelector('[data-approve="cy"]').click();
  await flush();
  same([...store.get('users/cy').roles].sort(), ['boardMember', 'viewer']);
  assert.strictEqual(store.get('users/cy').revision, 2);
  assert.strictEqual(store.get('adminRegistry/app'), undefined);
  const cyAudit = store.get('auditLogs/user_cy_r2');
  assert.strictEqual(cyAudit.action, 'users.update');
  assert.strictEqual(cyAudit.actorUid, 'user-1');
  assert.strictEqual(cyAudit.details.targetUid, 'cy');
  same(cyAudit.details.before.roles, ['viewer']);
  same([...cyAudit.details.after.roles].sort(), ['boardMember', 'viewer']);
  assert.ok(cyAudit.serverAt && cyAudit.serverAt.__serverTimestamp, 'audit time comes from the server');

  // Setting up the list names the acting administrator, then adds the others one at a time.
  list.querySelector('#btnSyncAdminRegistry').click();
  await flush();
  const registry = store.get('adminRegistry/app');
  same([...registry.uids].sort(), ['bob', 'user-1']);
  assert.strictEqual(registry.revision, 2);
  same(registry.change, { uid: 'bob', op: 'add' });
  assert.strictEqual(store.get('auditLogs/adminRegistry_r1').action, 'adminRegistry.init');
  assert.strictEqual(store.get('auditLogs/adminRegistry_r2').action, 'adminRegistry.add');
  admin.emitDoc('adminRegistry', registry);
  await flush();
  assert.strictEqual(list.innerHTML.includes('Set up administrator list'), false);
  assert.strictEqual(list.innerHTML.includes('Repair administrator list'), false);

  // Removing an administrator changes the account, the list, and two audit entries in one commit.
  bobBox().click();
  list.querySelector('[data-approve="bob"]').click();
  await flush();
  same(store.get('users/bob').roles, []);
  same(store.get('adminRegistry/app').uids, ['user-1']);
  same(store.get('adminRegistry/app').change, { uid: 'bob', op: 'remove' });
  assert.strictEqual(store.get('adminRegistry/app').revision, 3);
  assert.strictEqual(store.get('auditLogs/user_bob_r2').details.targetUid, 'bob');
  assert.strictEqual(store.get('auditLogs/adminRegistry_r3').action, 'adminRegistry.remove');
  admin.emitDoc('adminRegistry', store.get('adminRegistry/app'));
  admin.emit('users', [Object.assign(userRow('bob', 'Bob', 'approved', []), { revision: 2 })]);
  await flush();

  // The remaining administrator cannot remove or disable themselves.
  const before = store.get('adminRegistry/app').revision;
  list.querySelector('input[data-uid="user-1"][data-role="administrator"]').click();
  list.querySelector('[data-approve="user-1"]').click();
  list.querySelector('[data-disable="user-1"]').click();
  await flush();
  assert.ok(admin.toasts.some((message) => /cannot remove your own administrator access/.test(message)));
  assert.strictEqual(store.get('adminRegistry/app').revision, before);
  same(store.get('adminRegistry/app').uids, ['user-1']);

  // A list that names an account which is no longer an approved administrator is repaired.
  store.set('adminRegistry/app', Object.assign({}, store.get('adminRegistry/app'), { uids: ['user-1', 'bob'], revision: 4 }));
  admin.emitDoc('adminRegistry', store.get('adminRegistry/app'));
  await flush();
  assert.ok(list.innerHTML.includes('Repair administrator list'));
  list.querySelector('#btnSyncAdminRegistry').click();
  await flush();
  same(store.get('adminRegistry/app').uids, ['user-1']);
  same(store.get('adminRegistry/app').change, { uid: 'bob', op: 'remove' });

  // Remove user deletes the profile (not Auth), keeps audit history, and blocks self/last-admin.
  store.set('users/cy', Object.assign(userRow('cy', 'Cy', 'approved', ['viewer']), { revision: 2 }));
  admin.emit('users', [
    userRow('user-1', 'Ann', 'approved', ['administrator']),
    Object.assign(userRow('cy', 'Cy', 'approved', ['viewer']), { revision: 2 })
  ]);
  await flush();
  assert.ok(list.innerHTML.includes('data-remove="cy"'));
  assert.ok(list.innerHTML.includes('disabled') && /Remove user/.test(list.innerHTML));
  list.querySelector('[data-remove="cy"]').click();
  await flush();
  assert.strictEqual(store.has('users/cy'), false);
  assert.strictEqual(store.get('users/user-1').roles.includes('administrator'), true);
  const removeAudit = store.get('auditLogs/user_cy_r3');
  assert.strictEqual(removeAudit.action, 'users.remove');
  assert.strictEqual(removeAudit.details.authAccountDeleted, false);
  assert.strictEqual(removeAudit.details.createsPendingOnReturn, true);
  assert.ok(admin.toasts.some((message) => /removed from Authorized users/i.test(message)));
  console.log('ok - administrator changes keep the administrator list and write their own audit entries');
  console.log('ok - Remove user deletes the profile and keeps Auth and church records');
}

async function permissionIndexBrowserTest() {
  // A catalog written before the index existed grants nothing to non-administrators.
  const legacy = { roles: ChurchModel.clone(ChurchModel.defaultRoleCatalog().roles), administratorUids: ['old'], revision: 1 };
  const viewer = await bootRole(roleProfile('approved', ['viewer']));
  viewer.emitDoc('roleCatalog', legacy);
  await flush();
  viewer.context.ChurchCloud.applyRoleGuards();
  assert.strictEqual(viewer.context.ChurchCloud.uiAccess().viewRecords, false);
  assert.strictEqual(viewer.elements.get('authGateMessage').textContent, 'This account cannot view church records.');
  assert.ok(!/permission/i.test(viewer.elements.get('cloudErrorLine').textContent || ''));

  const store = new Map();
  const admin = await bootRole(roleProfile('approved', ['administrator']), { store });
  const panel = () => rolesHost(admin);
  assert.strictEqual(panel().querySelector('#btnInitPermissionIndex'), null);
  admin.emitDoc('roleCatalog', legacy);
  await flush();
  assert.ok(panel().querySelector('[data-index-notice]'));
  assert.ok(panel().innerHTML.includes('permission index is not initialized'));
  // The administrator still sees the stored permissions, and initializing writes exactly those.
  assert.strictEqual(panel().querySelector('[data-area="members"][data-level="view"]').getAttribute('aria-pressed'), 'true');
  panel().querySelector('#btnInitPermissionIndex').click();
  await flush();
  const stored = store.get('roleCatalog/app');
  assert.deepStrictEqual(stored.index, ChurchModel.permissionIndex(ChurchModel.defaultRoleCatalog()));
  assert.ok(stored.index.legalRecordsEdit.includes('boardMember'));
  assert.ok(Object.values(stored.roles).every((role) => role.permissions === undefined));
  assert.strictEqual(stored.administratorUids, undefined);
  assert.strictEqual(store.get('auditLogs/roles_r' + stored.revision).action, 'roles.index.init');
  admin.emitDoc('roleCatalog', stored);
  await flush();
  assert.strictEqual(panel().querySelector('[data-index-notice]'), null);
  console.log('ok - a catalog without a permission index grants nothing until an administrator initializes it');
}

async function exportScopeBrowserTest() {
  const exporter = ChurchModel.configureRole(ChurchModel.defaultRoleCatalog(), 'viewer', {
    members: 'view', services: 'view', reports: 'view'
  }, { backupExport: true });
  const viewer = await bootRole(roleProfile('approved', ['viewer']));
  viewer.emitDoc('roleCatalog', Object.assign(ChurchModel.serializeRoleCatalog(exporter.catalog), { revision: 2 }));
  await flush();
  viewer.context.ChurchCloud.applyRoleGuards();
  const label = (harness, id) => harness.context.document.getElementById(id).textContent;
  assert.strictEqual(hidden(viewer, 'btnCloudExport'), false);
  assert.ok(/restricted/i.test(label(viewer, 'btnCloudExport')) && /not a backup/i.test(label(viewer, 'btnCloudExport')));
  assert.ok(/restricted/i.test(label(viewer, 'btnExportDatedBackup')));
  assert.strictEqual(viewer.context.ChurchCloud.exportScope(), 'restricted');
  const labelled = viewer.context.ChurchCloud.stampExport(ChurchModel.emptyShell(), '2026-12-04.9');
  assert.strictEqual(labelled.meta.export.scope, 'restricted');
  assert.strictEqual(labelled.meta.export.build, '2026-12-04.9');
  assert.ok(labelled.meta.export.omittedCollections.includes('memberVoting'));
  assert.strictEqual(ChurchModel.analyzeImport(labelled).ok, false);

  const admin = await bootRole(roleProfile('approved', ['administrator']));
  admin.context.ChurchCloud.applyRoleGuards();
  assert.strictEqual(label(admin, 'btnCloudExport'), 'Download complete backup JSON');
  assert.strictEqual(label(admin, 'btnExportDatedBackup'), 'Export dated backup');
  assert.strictEqual(admin.context.ChurchCloud.exportScope(), 'complete');
  const complete = admin.context.ChurchCloud.stampExport(ChurchModel.emptyShell(), '2026-12-04.9');
  assert.strictEqual(complete.meta.export.scope, 'complete');
  assert.deepStrictEqual(complete.meta.export.omittedCollections, []);
  assert.strictEqual(ChurchModel.analyzeImport(complete).ok, true);

  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  assert.ok(html.includes('church-recorder-restricted-export'));
  assert.ok(html.includes('ChurchCloud.stampExport(state, APP_BUILD)'));
  console.log('ok - only administrators take complete backups and other exports are labelled restricted');
}

async function membersFamiliesBrowserTest() {
  const viewer = await bootRole(roleProfile('approved', ['viewer']));
  const count = (harness, name) => harness.listeners.filter((listener) => listener.name === name && !listener.doc).length;
  assert.ok(count(viewer, 'families') >= 1);
  const familiesBefore = count(viewer, 'families');
  const membersBefore = count(viewer, 'members');
  const membersOnly = ChurchModel.configureRole(ChurchModel.defaultRoleCatalog(), 'viewer', {
    members: 'view', services: 'view', attendance: 'view', reports: 'view'
  }, {});
  viewer.emitDoc('roleCatalog', Object.assign(ChurchModel.serializeRoleCatalog(membersOnly.catalog), { revision: 2 }));
  await flush();
  assert.strictEqual(viewer.context.ChurchCloud.uiAccess().viewMembers, true);
  assert.strictEqual(viewer.context.ChurchCloud.uiAccess().viewFamilies, false);
  assert.ok(count(viewer, 'members') > membersBefore, 'member listeners restarted');
  assert.strictEqual(count(viewer, 'families'), familiesBefore, 'no family listener without Families view');
  assert.strictEqual(count(viewer, 'familyMembers'), familiesBefore, 'no family link listener without Families view');
  assertNoPermissionError(viewer);
  console.log('ok - Members view does not open family records');
}

main().catch((err) => {
  console.error('FAIL - cloud initialization without an import');
  console.error(err);
  process.exit(1);
});

async function accessRevocationListenerTest() {
  const denied = { code: 'permission-denied', message: 'Missing or insufficient permissions.' };
  const errorText = (h) => h.elements.get('cloudErrorLine').textContent || '';
  const listenerCount = (h, name) => h.listeners.filter((l) => l.name === name).length;

  // 1. The account's own profile snapshot arrives first. Listeners are rebuilt for the new
  //    access, so the old administrator listeners are dropped with their private records.
  const live = await bootRole(roleProfile('approved', ['administrator']));
  assert.strictEqual(live.getState().members.length, 1);
  assert.ok(listenerCount(live, 'users') >= 1, 'an administrator listens to the users list');
  const usersBefore = listenerCount(live, 'users');
  const registryBefore = listenerCount(live, 'adminRegistry');
  live.emitProfile(roleProfile('approved', ['viewer']));
  await flush();
  assert.strictEqual(live.getState().members.length, 1, 'a viewer still reads members');
  assert.strictEqual(listenerCount(live, 'users'), usersBefore, 'no new users listener for a viewer');
  assert.strictEqual(listenerCount(live, 'adminRegistry'), registryBefore, 'no new administrator registry listener for a viewer');
  live.failListeners('users', denied);
  live.failListeners('adminRegistry', denied);
  live.failListeners('settings', denied);
  await flush();
  assert.strictEqual(errorText(live), '');
  assert.strictEqual(live.context.ChurchCloud.uiAccess().showSettings, false);
  assert.strictEqual(hidden(live, 'tabSettings'), true);
  assert.strictEqual(live.elements.get('authGate').classList.contains('hidden'), true);

  // 2. The server refuses an administrator listener before the profile snapshot arrives.
  //    The server copy of the profile shows the demotion, so the app rebuilds quietly.
  const race = await bootRole(roleProfile('approved', ['administrator']));
  const raceUsers = listenerCount(race, 'users');
  race.setProfile(roleProfile('approved', ['viewer']));
  race.failListeners('users', denied);
  await flush();
  assert.strictEqual(errorText(race), '');
  assert.strictEqual(race.context.ChurchCloud.uiAccess().showSettings, false);
  assert.strictEqual(hidden(race, 'tabSettings'), true);
  assert.strictEqual(race.getState().members.length, 1);
  assert.strictEqual(listenerCount(race, 'users'), raceUsers, 'the administrator listeners are not restarted');
  // The profile snapshot that follows changes nothing further.
  race.emitProfile(roleProfile('approved', ['viewer']));
  await flush();
  assert.strictEqual(errorText(race), '');
  assert.strictEqual(race.getState().members.length, 1);

  // 3. Losing every readable area leaves a clear message and no records.
  const none = await bootRole(roleProfile('approved', ['administrator']));
  none.setProfile(roleProfile('approved', []));
  none.failListeners('members', denied);
  await flush();
  assert.strictEqual(none.getState().members.length, 0);
  assert.strictEqual(errorText(none), '');
  assert.strictEqual(none.elements.get('authGate').classList.contains('hidden'), false);

  // 4. A refusal that the account's access does not explain is shown, never hidden.
  const unexpected = await bootRole(roleProfile('approved', ['administrator']));
  unexpected.failListeners('members', denied);
  await flush();
  assert.ok(/insufficient permissions/i.test(errorText(unexpected)), errorText(unexpected));
  const viewerFault = await bootRole(roleProfile('approved', ['viewer']));
  viewerFault.failListeners('services', denied);
  await flush();
  assert.ok(/insufficient permissions/i.test(errorText(viewerFault)), errorText(viewerFault));

  // 5. If the server copy cannot be read, the original refusal is shown.
  const offline = await bootRole(roleProfile('approved', ['administrator']));
  offline.context.firebase.firestore().collection('users').doc = () => ({ get: async () => { throw new Error('offline'); } });
  offline.failListeners('members', denied);
  await flush();
  assert.ok(/insufficient permissions/i.test(errorText(offline)), errorText(offline));

  // 6. A refusal from the role catalog listener is no longer ignored for an approved account.
  const catalogFault = await bootRole(roleProfile('approved', ['viewer']));
  catalogFault.failListeners('roleCatalog', denied);
  await flush();
  assert.ok(/insufficient permissions/i.test(errorText(catalogFault)), errorText(catalogFault));
  console.log('ok - demoting an open administrator session rebuilds listeners without hiding unexpected permission errors');
}

async function importVerificationTest() {
  const seedJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'synthetic', 'seed-church.json'), 'utf8'));
  const verdict = (h) => ({
    verified: h.toasts.some((m) => /Import verified/.test(m)),
    differences: h.toasts.some((m) => /verification found differences/.test(m))
  });
  const errorText = (h) => h.elements.get('cloudErrorLine').textContent || '';
  const all = ['members', 'memberVoting', 'families', 'familyMembers', 'services', 'boardMinutes'];

  async function runImport(store, afterCommit) {
    const harness = installClient({ store, seed: {}, profile: roleProfile('approved', ['administrator']) });
    await bootCloud(harness);
    const report = ChurchModel.analyzeImport(seedJson);
    assert.ok(report.ok, report.errors.join(' '));
    harness.context.window.__churchImportJson = report.state;
    if (afterCommit) {
      const db = harness.context.firebase.firestore();
      const original = db.runTransaction;
      db.runTransaction = async (fn) => {
        const result = await original(fn);
        afterCommit();
        return result;
      };
    }
    harness.context.document.getElementById('btnCloudImport').click();
    await flush();
    return harness;
  }
  function deliver(harness, store, names) {
    for (const name of names) {
      const docs = [];
      for (const [key, value] of store.entries()) {
        if (key.startsWith(name + '/')) docs.push(Object.assign({ id: key.slice(name.length + 1) }, value));
      }
      harness.emit(name, docs);
    }
    if (store.has('settings/app')) harness.emitDoc('settings', store.get('settings/app'));
  }

  // 1. Saved attendance is read back before the comparison, so the check passes on a fresh database.
  const store = new Map();
  const first = await runImport(store);
  assert.ok(store.has('services/syn-s-morning'), 'the import wrote the services');
  assert.ok([...store.keys()].some((key) => key.startsWith('attendance/')), 'the import wrote attendance');
  assert.deepStrictEqual(verdict(first), { verified: false, differences: false }, 'no verdict before the live records arrive');
  deliver(first, store, all);
  await flush();
  assert.deepStrictEqual(verdict(first), { verified: true, differences: false });
  assert.strictEqual(errorText(first), '');

  // 2. A real difference is still reported: attendance that is missing on the server is not hidden.
  const damaged = new Map();
  const second = await runImport(damaged, () => {
    for (const key of [...damaged.keys()]) if (key.startsWith('attendance/')) damaged.delete(key);
  });
  deliver(second, damaged, all);
  await flush();
  assert.strictEqual(verdict(second).verified, false);
  assert.strictEqual(verdict(second).differences, true);
  assert.ok(/services syn-s-/.test(errorText(second)), errorText(second));

  // 3. Records that never arrive are reported at the time limit, not ignored.
  const lateStore = new Map();
  const late = await runImport(lateStore);
  deliver(late, lateStore, ['members']);
  await flush();
  assert.deepStrictEqual(verdict(late), { verified: false, differences: false }, 'still waiting for the other records');
  const RealDate = late.context.Date;
  late.context.Date = class extends RealDate {
    static now() { return RealDate.now() + 25000; }
  };
  deliver(late, lateStore, ['members']);
  await flush();
  assert.strictEqual(verdict(late).differences, true);
  assert.ok(/Missing families/.test(errorText(late)), errorText(late));
  console.log('ok - import verification reads saved attendance first and still reports real differences');

  // 4. An account that cannot read attendance never requests it.
  const noAttendance = ChurchModel.configureRole(ChurchModel.defaultRoleCatalog(), 'viewer', {
    members: 'view', services: 'view', reports: 'view'
  }, {});
  const quiet = installClient({ seed: roleMemberSeed, profile: roleProfile('approved', ['viewer']) });
  let attendanceReads = 0;
  const quietDb = quiet.context.firebase.firestore();
  const quietCollection = quietDb.collection.bind(quietDb);
  quietDb.collection = (name) => {
    const ref = quietCollection(name);
    if (name === 'attendance') {
      const originalGet = ref.get;
      ref.get = async () => { attendanceReads += 1; return originalGet(); };
      const originalWhere = ref.where;
      ref.where = (...args) => {
        const query = originalWhere.apply(ref, args);
        const originalListen = query.onSnapshot;
        query.onSnapshot = (...listenArgs) => { attendanceReads += 1; return originalListen.apply(query, listenArgs); };
        return query;
      };
    }
    return ref;
  };
  await bootCloud(quiet);
  quiet.emitDoc('roleCatalog', Object.assign(ChurchModel.serializeRoleCatalog(noAttendance.catalog), { revision: 2 }));
  await flush();
  const before = attendanceReads;
  await quiet.context.ChurchCloud.ensureRange('2026-01-01', '2026-12-31');
  assert.strictEqual(attendanceReads, before, 'attendance is not requested without the Attendance permission');
  console.log('ok - attendance is only requested for accounts that may read it');
}
