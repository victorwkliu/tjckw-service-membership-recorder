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
    addEventListener() {},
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

function installClient() {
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
  const db = {
    app: { options: { projectId: 'demo-tjckw-recorder' } },
    useEmulator() {},
    collection(name) {
      const query = {
        where() { return query; },
        async get() { return emptySnap(); },
        onSnapshot(success) {
          success(name === 'users' ? emptySnap() : emptySnap());
          return function unsubscribe() {};
        },
        doc() {
          return {
            onSnapshot(success) {
              success(approved);
              return function unsubscribe() {};
            },
            async get() { return approved; }
          };
        }
      };
      return query;
    }
  };
  function authApi() {
    return {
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
  return { context, elements, toasts, getState: () => state, setState(next) { state = next; } };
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
    freshState: () => ChurchModel.emptyShell(),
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
  console.log('ok - cloud initialization without an import');
}

main().catch((err) => {
  console.error('FAIL - cloud initialization without an import');
  console.error(err);
  process.exit(1);
});
