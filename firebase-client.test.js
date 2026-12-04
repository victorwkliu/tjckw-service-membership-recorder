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

function element() {
  return {
    textContent: '',
    innerHTML: '',
    className: '',
    disabled: false,
    checked: false,
    value: '',
    dataset: {},
    classList: {
      names: new Set(),
      toggle(name, on) {
        if (on) this.names.add(name);
        else this.names.delete(name);
      },
      add(name) { this.names.add(name); },
      remove(name) { this.names.delete(name); },
      contains(name) { return this.names.has(name); }
    },
    addEventListener(type, fn) {
      this.listeners = this.listeners || [];
      this.listeners.push({ type, fn });
    },
    click() {
      for (const item of this.listeners || []) {
        if (item.type === 'click') item.fn();
      }
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild(child) {
      if (child && typeof child.onload === 'function') child.onload();
      return child;
    }
  };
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
  const elements = new Map();
  const toasts = [];
  let state = ChurchModel.emptyShell();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return element(); },
    addEventListener() {},
    head: element(),
    body: element()
  };
  const approved = {
    exists: true,
    id: 'user-1',
    data() {
      return {
        uid: 'user-1',
        email: 'recorder@example.test',
        displayName: 'Recorder',
        status: 'approved',
        roles: ['administrator'],
        revision: 1
      };
    }
  };
  const listeners = [];
  const db = {
    app: { options: { projectId: 'demo-tjckw-recorder' } },
    useEmulator() {},
    collection(name) {
      const query = {
        where() { return query; },
        async get() { return emptySnap(); },
        onSnapshot(success) {
          listeners.push({ name, success });
          const seeded = options && options.seed && options.seed[name];
          success(Array.isArray(seeded) ? docsSnap(seeded) : emptySnap());
          return function unsubscribe() {};
        },
        doc(id) {
          const path = name + '/' + id;
          return {
            path,
            id,
            onSnapshot(success) {
              if (options && options.seed) success(name === 'users' ? approved : emptySnap());
              else success(approved);
              return function unsubscribe() {};
            },
            async get() {
              if (options && options.store && options.store.has(path)) {
                const data = options.store.get(path);
                return { exists: true, data() { return data; } };
              }
              if (options && options.seed && name !== 'users') return emptySnap();
              return approved;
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
      currentUser: options && options.currentUser,
      useEmulator() {},
      onAuthStateChanged(callback) {
        callback({ uid: 'user-1', email: 'recorder@example.test', displayName: 'Recorder' });
      },
      async signOut() {}
    };
  }
  authApi.GoogleAuthProvider = function GoogleAuthProvider() {};
  const firebase = {
    apps: [{}],
    initializeApp() {},
    auth: authApi,
    firestore() { return db; }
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
        if (listener.name === name) listener.success(docsSnap(docs, 'modified'));
      }
    }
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
        liveAppUrl: 'https://victorwkliu.github.io/tjckw-service-membership-recorder/',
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
  assert.ok(html.includes("pinEditSession('members'"));
  assert.ok(html.includes("pinEditSession('services'"));
  await attendanceBrowserTest();
  await concurrentEditBrowserTest();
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
    render() {},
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

main().catch((err) => {
  console.error('FAIL - cloud initialization without an import');
  console.error(err);
  process.exit(1);
});
