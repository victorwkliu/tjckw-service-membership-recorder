/**
 * Starts the Firestore emulator and runs firestore-rules.test.js against it.
 * Run: npm run test:rules
 *
 * The emulator needs Java 21 and firebase-tools. They live outside the synced
 * project folder, in TJCKW_RULES_TOOLKIT or %LOCALAPPDATA%\tjckw-rules-toolkit:
 *   jre\<jdk folder>\bin\java(.exe)
 *   node_modules\  firebase-tools, @firebase/rules-unit-testing, firebase
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const toolkit = process.env.TJCKW_RULES_TOOLKIT
  || path.join(process.env.LOCALAPPDATA || path.join(require('os').homedir(), '.local', 'share'), 'tjckw-rules-toolkit');
const modules = path.join(toolkit, 'node_modules');
const firebaseBin = path.join(modules, '.bin', process.platform === 'win32' ? 'firebase.cmd' : 'firebase');

if (!fs.existsSync(firebaseBin)) {
  console.error('firebase-tools was not found in ' + modules);
  console.error('Install it there: npm install --prefix "' + toolkit + '" firebase-tools@14 @firebase/rules-unit-testing@4 firebase@11');
  process.exit(1);
}

const env = Object.assign({}, process.env, { NODE_PATH: modules });
const jreRoot = path.join(toolkit, 'jre');
if (fs.existsSync(jreRoot)) {
  const jdk = fs.readdirSync(jreRoot).map((name) => path.join(jreRoot, name)).find((dir) => fs.existsSync(path.join(dir, 'bin')));
  if (jdk) {
    env.JAVA_HOME = jdk;
    env.PATH = path.join(jdk, 'bin') + path.delimiter + (env.PATH || env.Path || '');
    env.Path = env.PATH;
  }
}

const command = '"' + process.execPath + '" firestore-rules.test.js';
// Isolated ports so this suite can run while the V2 demo emulators stay up on 8080/4400.
const result = spawnSync('"' + firebaseBin + '"', [
  'emulators:exec',
  '--only', 'firestore',
  '--config', 'firebase.rules-test.json',
  '--project', 'demo-tjckw-recorder',
  '"' + command.replace(/"/g, '\\"') + '"'
], { cwd: __dirname, env, stdio: 'inherit', shell: true });

process.exit(result.status == null ? 1 : result.status);
