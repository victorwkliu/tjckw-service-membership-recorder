'use strict';
// Behavioural checks for the Build 2026-12-04.13 Attendance facelift.
// The attendance code is extracted from index.html and run against synthetic records only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ChurchModel = require('./church-model.js');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'v2-design.css'), 'utf8');
const client = fs.readFileSync(path.join(__dirname, 'firebase-client.js'), 'utf8');

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log('ok - ' + name);
  } catch (error) {
    failures += 1;
    console.error('not ok - ' + name);
    console.error(error && error.stack ? error.stack : error);
  }
}

function extractFunction(name) {
  const start = html.indexOf('    function ' + name + '(');
  assert.ok(start >= 0, name + ' found in index.html');
  let depth = 0;
  let seen = false;
  const open = html.slice(start).search(/\)\s*\{/);
  for (let i = html.indexOf('{', start + open); i < html.length; i += 1) {
    if (html[i] === '{') { depth += 1; seen = true; }
    if (html[i] === '}') { depth -= 1; }
    if (seen && depth === 0) return html.slice(start, i + 1);
  }
  throw new Error('unterminated ' + name);
}

const startMarker = '// ---- Attendance (V2)';
const start = html.indexOf(startMarker);
const end = html.indexOf('    function dateCutoffForRange(');
assert.ok(start > 0 && end > start, 'Attendance code found in index.html');
const attendanceCode = html.slice(start, end);
const helpers = ['normalizeLabel', 'esc', 'getMembershipCategory', 'isMembershipPerson', 'isTrueSeeker', 'isVisitingPerson',
  'memberNameHtml', 'memberBadge', 'memberCategoryTone', 'memberStatusTone', 'serviceHasAttendanceRecord',
  'normalizeServiceStartTime', 'formatServiceTimeDisplay', 'formatServiceDateTimeDisplay', 'overviewAccess'].map(extractFunction).join('\n');
const TODAY = '2026-12-07';

const members = [
  { id: 'm1', name: 'Alice Demo', chineseName: '愛麗絲', membershipCategory: 'Member', status: 'Active', group: 'Choir', familyLabel: 'Demo Family' },
  { id: 'm2', name: 'Bob Demo', membershipCategory: 'Member', status: 'Inactive', group: '' },
  { id: 'm3', name: 'Cara Demo', chineseName: '嘉拉', membershipCategory: 'True Seeker', status: 'Active', group: 'Youth' },
  { id: 'm4', name: 'Dan <b>Demo</b>', membershipCategory: 'Visiting Member', status: 'Active' },
  { id: 'm5', name: 'Eve Demo', membershipCategory: 'Member', status: 'Active' }
];
const services = [
  { id: 's1', date: '2026-10-31', type: 'Sabbath Service', attendedBy: ['m1', 'm5'] },
  { id: 's2', date: '2026-11-07', type: 'Sabbath Service', attendedBy: ['m1', 'm5'] },
  { id: 's3', date: '2026-11-14', type: 'Sabbath Service', attendedBy: ['m5'] },
  { id: 's4', date: '2026-11-21', type: 'Sabbath Service', attendedBy: [] }
];

function load(options) {
  options = options || {};
  const elements = {};
  const context = {
    console,
    state: {
      members: (options.members || members).map(m => Object.assign({}, m)),
      services: (options.services || services).map(s => Object.assign({}, s, { attendedBy: (s.attendedBy || []).slice() })),
      families: []
    },
    ChurchModel,
    window: options.window || {},
    getMemberFamily: (m) => m.familyLabel || '',
    todayLocalISO: () => options.today || TODAY,
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: () => ({})
    }
  };
  context.window.ChurchModel = ChurchModel;
  context.ChurchCloud = context.window.ChurchCloud;
  vm.createContext(context);
  const api = vm.runInContext(`
    let attendanceEditBaseline = null;
    ${helpers}
    ${attendanceCode}
    ({ attendanceCounts, attendanceRowVisible, attendanceRowHtml, attendanceEditorHtml, attendanceCanRecord,
       updateAttendanceStatus, syncOpenAttendanceEditor, updateAttendanceSummary, orderAttendanceRoster, attendanceHistoryCounts, rosterForService,
       setBaseline: (v) => { attendanceEditBaseline = v; }, getBaseline: () => attendanceEditBaseline });
  `, context);
  return { api, context, elements };
}

function rosterEditor(options) {
  options = options || {};
  const loaded = load(options);
  const service = loaded.context.state.services[0];
  const roster = loaded.api.orderAttendanceRoster(loaded.context.state.members, service);
  const out = loaded.api.attendanceEditorHtml(service, roster, options.attendedBy || [], options.canRecord !== false, options.layout || '');
  return { loaded, roster, out };
}

test('counts split present, not marked and total, and track unsaved changes', () => {
  const { api } = load();
  const c = api.attendanceCounts(['a', 'b', 'c', 'd'], ['a', 'c'], ['a']);
  assert.deepStrictEqual(Object.assign({}, c), { total: 4, present: 2, absent: 2, percent: 50, changed: 1 });
  assert.strictEqual(api.attendanceCounts([], [], []).percent, 0, 'empty roster does not divide by zero');
  assert.strictEqual(api.attendanceCounts(['a', 'b'], ['a', 'x'], ['a', 'x']).present, 1, 'ids outside the roster are not counted');
  assert.strictEqual(api.attendanceCounts(['a'], [], ['a']).changed, 1, 'removing a baseline mark is a change');
});

test('All, Present and Not marked filters plus search and Active only combine', () => {
  const { api } = load();
  const row = (extra) => Object.assign({ search: 'alice demo 愛麗絲 active', status: 'active', present: false }, extra);
  assert.strictEqual(api.attendanceRowVisible(row(), {}), true);
  assert.strictEqual(api.attendanceRowVisible(row({ present: true }), { mode: 'absent' }), false);
  assert.strictEqual(api.attendanceRowVisible(row({ present: false }), { mode: 'absent' }), true);
  assert.strictEqual(api.attendanceRowVisible(row({ present: false }), { mode: 'present' }), false);
  assert.strictEqual(api.attendanceRowVisible(row({ present: true }), { mode: 'present' }), true);
  assert.strictEqual(api.attendanceRowVisible(row(), { q: 'alice' }), true);
  assert.strictEqual(api.attendanceRowVisible(row(), { q: '愛麗' }), true, 'Chinese names are searchable');
  assert.strictEqual(api.attendanceRowVisible(row(), { q: 'zzz' }), false);
  assert.strictEqual(api.attendanceRowVisible(row({ status: 'inactive' }), { activeOnly: true }), false);
});

test('each row carries English and Chinese search text and escapes names', () => {
  const { api } = load();
  const alice = api.attendanceRowHtml(members[0], false, true);
  assert.ok(/data-search="[^"]*alice demo[^"]*愛麗絲/.test(alice), 'English and Chinese name searchable');
  assert.ok(alice.includes('class="att-row"'), 'unchecked row is not marked present');
  const dan = api.attendanceRowHtml(members[3], true, true);
  assert.ok(!dan.includes('<b>Demo</b>'), 'markup in a name is escaped');
  assert.ok(dan.includes('is-present') && dan.includes('checked'), 'present row is checked');
  assert.ok(dan.includes('Visiting Member'), 'category badge shown for non-members');
  const bob = api.attendanceRowHtml(members[1], false, true);
  assert.ok(bob.includes('Inactive'), 'inactive status badge shown');
});

test('a row shows the name and one shared status badge, with no group, family or member list', () => {
  const { api } = load();
  const visible = (html) => html.replace(/data-search="[^"]*"/, '');
  const badges = (html) => (html.match(/class="badge"/g) || []).length;
  const row = (m, checked) => api.attendanceRowHtml(m, checked, true);

  const alice = visible(row(members[0], false));
  assert.ok(!alice.includes('Choir') && !alice.includes('Demo Family'), 'group and family are not shown');
  assert.ok(!alice.includes('att-detail'));
  assert.strictEqual(badges(alice), 1, 'exactly one badge');
  assert.ok(alice.includes('data-tone="success"') && /Active<\/span>/.test(alice), 'Active is shown, in the shared success tone');
  assert.ok(alice.includes('Alice Demo') && alice.includes('愛麗絲'), 'the name stays');
  assert.ok(alice.includes('type="checkbox"') && alice.includes('Not marked'), 'checkbox and indicator stay');
  assert.ok(visible(row(members[0], true)).includes('>Present<'));

  const labels = [
    [members[1], 'Inactive'], [members[2], 'True Seeker'], [members[3], 'Visiting Member'],
    [{ id: 'm9', name: 'Lost Demo', membershipCategory: 'Member', status: 'Lost' }, 'Lost']
  ];
  for (const [member, text] of labels) {
    const html = visible(row(member, false));
    assert.strictEqual(badges(html), 1, text + ' has one badge');
    assert.ok(new RegExp(text + '</span>').test(html), text + ' label');
  }
  // True Seeker and Visiting Member show their category, never a second status badge.
  assert.ok(!/Active<\/span>/.test(visible(row(members[2], false))));
  assert.ok(visible(row(members[2], false)).includes('data-tone="accent"'));
  assert.ok(visible(row(members[3], false)).includes('data-tone="warning"'));
  assert.ok(visible(row(labels[3][0], false)).includes('data-tone="danger"'));
});

test('group and family stay searchable and the row markup is the same for PC and iPad layouts', () => {
  const { api } = load();
  const alice = api.attendanceRowHtml(members[0], false, true);
  assert.ok(/data-search="[^"]*choir[^"]*"/.test(alice) && /data-search="[^"]*demo family[^"]*"/.test(alice), 'search text keeps group and family');
  const auto = api.attendanceEditorHtml(services[0], members, [], true, '');
  const single = api.attendanceEditorHtml(services[0], members, [], true, 'single');
  const rowsOf = (out) => out.slice(out.indexOf('<label class="att-row'), out.lastIndexOf('</label>') + 8);
  assert.strictEqual(rowsOf(auto), rowsOf(single), 'layout changes the grid only, not the rows');
  assert.ok(!/class="att-row[\s\S]*mem-line|family-member/.test(auto));
});

const ids = (list) => Array.from(list, (m) => m.id);
const rec = (id, date, attendedBy) => ({ id, date, type: 'Sabbath Service', attendedBy, attendanceRecordedAt: date + 'T16:00:00.000Z' });
const person = (id, name, extra) => Object.assign({ id, name, membershipCategory: 'Member', status: 'Active' }, extra || {});

test('roster order: highest attendance percentage first, then name, no history last', () => {
  const { api, context } = load();
  // s1-s3 are recorded and held; s4 is the unrecorded service being opened. Eve 3/3, Alice 2/3.
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, context.state.services[3])), ['m5', 'm1', 'm2', 'm3', 'm4']);
  const counts = api.attendanceHistoryCounts(context.state.services[3]);
  assert.strictEqual(counts.total, 3, 'the unrecorded service is not in the denominator');
  assert.strictEqual(counts.attended.get('m5'), 3);
  assert.strictEqual(counts.attended.get('m1'), 2);
});

test('ties break by name, then id, and True Seekers and Visiting Members rank by percentage too', () => {
  const people = [person('z', 'Zed'), person('a', 'Amy'), person('b', 'Bea'), person('s', 'Sam', { membershipCategory: 'True Seeker' }),
    person('v', 'Vic', { membershipCategory: 'Visiting Member' }), person('n2', 'Nina'), person('n1', 'Nina')];
  const svcs = [rec('s1', '2026-11-07', ['z', 'a', 'b', 's']), rec('s2', '2026-11-14', ['z', 'a', 'b']), rec('s3', '2026-11-21', ['s']), { id: 'open', date: '2026-11-28', type: 'Sabbath Service', attendedBy: [] }];
  const { api, context } = load({ members: people, services: svcs });
  // Zed, Amy, Bea and Sam each attended 2 of 3, so name decides: Amy, Bea, Sam, Zed. The seeker ranks with the
  // members. Vic and the two Ninas have no history: name order, then id for the identical names.
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, context.state.services[3])), ['a', 'b', 's', 'z', 'n1', 'n2', 'v']);
  // A higher percentage beats a name that sorts earlier.
  svcs[1].attendedBy = ['z'];
  svcs[2].attendedBy = ['z'];
  const second = load({ members: people, services: svcs });
  assert.strictEqual(ids(second.api.orderAttendanceRoster(second.context.state.members, second.context.state.services[3]))[0], 'z');
});

test('the percentage uses recorded, held services up to the selected service date only', () => {
  const people = [person('a', 'Amy'), person('b', 'Bea'), person('c', 'Cleo')];
  const svcs = [
    rec('s1', '2026-11-07', ['a', 'b']),
    rec('s2', '2026-11-14', ['b']),
    { id: 'gap', date: '2026-11-21', type: 'Sabbath Service', attendedBy: [] }, // held, unrecorded
    rec('s3', '2026-12-05', ['c']),
    rec('later', '2026-12-12', ['a', 'a2']), // upcoming, even though marks exist
    { id: 'future-open', date: '2026-12-19', type: 'Sabbath Service', attendedBy: [] }
  ];
  const { api, context } = load({ members: people, services: svcs });
  const byId = (id) => context.state.services.find((s) => s.id === id);
  // Opening the first service counts only itself: Amy and Bea tie 1/1, Cleo has none.
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, byId('s1'))), ['a', 'b', 'c']);
  // Opening the second: Bea 2/2 beats Amy 1/2.
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, byId('s2'))), ['b', 'a', 'c']);
  // Opening the unrecorded gap service: same history as s2 (the gap adds nothing).
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, byId('gap'))), ['b', 'a', 'c']);
  assert.strictEqual(api.attendanceHistoryCounts(byId('gap')).total, 2);
  // Opening an upcoming service never counts the services after today, nor unrecorded ones.
  const future = api.attendanceHistoryCounts(byId('future-open'));
  assert.strictEqual(future.total, 3, 's1, s2 and s3 only; the upcoming service with marks is excluded');
  assert.strictEqual(future.attended.get('a2'), undefined);
  // b 2/3, a 1/3, c 1/3: tie a vs c by name.
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, byId('future-open'))), ['b', 'a', 'c']);
});

test('no recorded services at all: everyone has no history and the roster is in name order', () => {
  const people = [person('z', 'Zed'), person('a', 'Amy')];
  const { api, context } = load({ members: people, services: [{ id: 'x', date: '2026-12-05', type: 'Sabbath Service', attendedBy: [] }] });
  assert.deepStrictEqual(ids(api.orderAttendanceRoster(context.state.members, context.state.services[0])), ['a', 'z']);
});

test('ordering does not change who is on the roster', () => {
  const { api, context } = load();
  const ordered = api.orderAttendanceRoster(context.state.members, context.state.services[3]);
  assert.strictEqual(ordered.length, context.state.members.length);
  assert.deepStrictEqual(ids(ordered).sort(), ids(context.state.members).sort());
});

test('rows stay put while marking; the order is recalculated on open and after Save', () => {
  const people = [person('a', 'Amy'), person('b', 'Bea'), person('c', 'Cleo')];
  const svcs = [rec('s1', '2026-11-07', ['a']), rec('s2', '2026-11-14', ['a', 'b']), { id: 'cur', date: '2026-12-05', type: 'Sabbath Service', attendedBy: [] },
    { id: 'other', date: '2026-12-06', type: 'Sabbath Service', attendedBy: [] }];
  const { api, context } = load({ members: people, services: svcs });
  const cur = context.state.services[2];
  assert.deepStrictEqual(ids(api.rosterForService(cur, false)), ['a', 'b', 'c'], 'opening the service calculates the order');

  // Ticking boxes changes the live marks, not the order. A passive redraw keeps what is on screen.
  context.state.services[0].attendedBy = [];
  context.state.services[1].attendedBy = ['c'];
  assert.deepStrictEqual(ids(api.rosterForService(cur, true)), ['a', 'b', 'c'], 'a redraw while marking keeps the order');
  assert.deepStrictEqual(ids(api.rosterForService(cur, true)), ['a', 'b', 'c'], 'and keeps it again');

  // Someone added while the roster is open goes last; someone removed drops out. Others do not move.
  context.state.members.push(person('d', 'Dina'));
  assert.deepStrictEqual(ids(api.rosterForService(cur, true)), ['a', 'b', 'c', 'd']);
  context.state.members.splice(1, 1);
  assert.deepStrictEqual(ids(api.rosterForService(cur, true)), ['a', 'c', 'd']);

  // After Save the percentages changed, so the order is recalculated: Cleo now leads.
  assert.deepStrictEqual(ids(api.rosterForService(cur, false)), ['c', 'a', 'd']);
  // Opening another service recalculates too, even for a passive keepOrder request.
  context.state.members = people.map((m) => Object.assign({}, m));
  assert.deepStrictEqual(ids(api.rosterForService(context.state.services[3], true)), ['c', 'a', 'b']);
});

test('the checkbox handler never re-sorts, and Save and opening are the only recalculation points', () => {
  const handler = attendanceCode.match(/cb\.addEventListener\('change', \(\) => \{([\s\S]*?)\n        \}\);/);
  assert.ok(handler, 'checkbox change handler found');
  assert.ok(/syncAttendanceRow\(cb\)/.test(handler[1]) && /updateAttendanceSummary\(\)/.test(handler[1]));
  assert.ok(!/sort|rosterForService|innerHTML|showAttendanceForService/.test(handler[1]), 'marking only updates the tapped row and the counts');
  assert.ok(/attendanceResortNext = true;[\s\S]*render\(\);/.test(attendanceCode), 'a successful save asks for a recalculated order');
  assert.ok(/const keepOrder = !preferredSelectedId && !resort;/.test(html), 'passive redraws keep the order');
  assert.ok(/showAttendanceForService\(previouslySelected, \{ keepOrder \}\)/.test(html));
  assert.ok(/addEventListener\('change', \(e\) => \{\s*const serviceId = e\.target\.value;\s*if\(serviceId\) showAttendanceForService\(serviceId\);/.test(html), 'choosing a service recalculates');
  assert.ok(/const members = rosterForService\(service, keepOrder\)/.test(attendanceCode));
  assert.ok(!/compareMembersForAttendance|getAttendanceScore/.test(html), 'the old ranking is gone');
});

test('PC and iPad share the same order: the layout choice changes only the grid', () => {
  const { api, context } = load();
  const service = context.state.services[3];
  const roster = api.orderAttendanceRoster(context.state.members, service);
  const auto = api.attendanceEditorHtml(service, roster, [], true, '');
  const single = api.attendanceEditorHtml(service, roster, [], true, 'single');
  const order = (out) => Array.from(out.matchAll(/data-member-id="([^"]+)"/g), (m) => m[1]);
  assert.deepStrictEqual(order(auto), order(single));
  assert.deepStrictEqual(order(auto), ['m5', 'm1', 'm2', 'm3', 'm4']);
});

test('editor shows service selector context, summary cards, progress, search, filters and layout toggle', () => {
  const { out } = rosterEditor({ attendedBy: ['m1'] });
  for (const id of ['attPresentCount', 'attAbsentCount', 'attTotalCount', 'attProgress', 'attProgressBar', 'attendanceCount', 'attendanceSearch',
    'btnAttFilterAll', 'btnAttFilterPresent', 'btnAttFilterAbsent', 'btnAttActiveOnly', 'btnAttLayoutAuto', 'btnAttLayoutSingle', 'attendanceList']) {
    assert.ok(out.includes('id="' + id + '"'), id + ' present');
  }
  assert.ok(out.includes('Search by English or Chinese name'));
  assert.ok(out.includes('Not marked') && out.includes('Eligible roster'));
  assert.ok(out.includes('role="progressbar"'));
  assert.ok(/id="attPresentCount">1</.test(out), 'initial present count');
  assert.strictEqual((out.match(/<input type="checkbox"/g) || []).length, 5, 'one checkbox per eligible member');
});

test('recording accounts get Mark all, Clear all, a sticky Save and Cancel bar and confirmation', () => {
  const { out } = rosterEditor({ canRecord: true });
  for (const id of ['btnAttMarkAll', 'btnAttClearAll', 'btnSaveAttendance', 'btnCancelAttendance', 'attActionBar', 'attConfirm', 'btnAttConfirmYes', 'btnAttConfirmNo', 'attDirty']) {
    assert.ok(out.includes('id="' + id + '"'), id + ' present');
  }
  assert.ok(!out.includes('att-row is-readonly'), 'rows are interactive');
  assert.ok(!out.includes('id="attViewOnly"'));
  assert.ok(/\.att-actionbar\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0/.test(css), 'action bar stays visible while the roster scrolls');
});

test('read-only roles get the roster with no marking, saving or cancel controls', () => {
  const { out } = rosterEditor({ canRecord: false, attendedBy: ['m1'] });
  for (const id of ['btnAttMarkAll', 'btnAttClearAll', 'btnSaveAttendance', 'btnCancelAttendance', 'attActionBar', 'attConfirm']) {
    assert.ok(!out.includes('id="' + id + '"'), id + ' absent');
  }
  assert.ok(out.includes('id="attViewOnly"') && out.includes('View only'));
  assert.ok(out.includes('att-row is-readonly'));
  const boxes = out.match(/<input type="checkbox"[^>]*>/g);
  assert.strictEqual(boxes.length, 5);
  assert.ok(boxes.every(b => /\sdisabled/.test(b)), 'every checkbox is disabled');
  assert.ok(out.includes('id="attendanceSearch"') && out.includes('id="btnAttFilterPresent"'), 'search and filters stay available');
});

test('attendanceCanRecord follows the signed-in role and the local sandbox', () => {
  assert.strictEqual(load().api.attendanceCanRecord(), true, 'local sandbox can record');
  const official = (access) => ({ ChurchCloud: { isOfficialMode: () => true, uiAccess: () => access } });
  assert.strictEqual(load({ window: official({ recordAttendance: true }) }).api.attendanceCanRecord(), true);
  assert.strictEqual(load({ window: official({ recordAttendance: false, viewAttendance: true }) }).api.attendanceCanRecord(), false);
});

test('layout choice is two columns where space permits, with a one-column option', () => {
  const two = rosterEditor({ layout: '' }).out;
  const one = rosterEditor({ layout: 'single' }).out;
  assert.ok(two.includes('data-layout="auto"') && one.includes('data-layout="single"'));
  assert.ok(/@container att \(min-width: 46rem\)[\s\S]*?\.att-roster\s*\{[^}]*repeat\(2,/.test(css), 'two columns only in a wide container');
  assert.ok(/\.att-row\s*\{[^}]*min-height:\s*3\.5rem/.test(css), 'rows are at least 56px tall');
});

test('status chips: local mode, connected, offline, saving and unsaved', () => {
  const chip = (id) => ({ textContent: '', dataset: {}, hidden: false, classList: { add() { this.owner.hidden = true; }, remove() { this.owner.hidden = false; }, owner: null }, id });
  const { api, elements } = load();
  const conn = chip('attConnBadge'); conn.classList.owner = conn;
  const save = chip('attSaveBadge'); save.classList.owner = save;
  elements.attConnBadge = conn; elements.attSaveBadge = save;
  api.updateAttendanceStatus(null);
  assert.strictEqual(conn.textContent, 'Saved on this device');
  assert.strictEqual(save.hidden, true);
  api.updateAttendanceStatus({ connection: { label: 'Connected', tone: 'success' }, save: { label: 'No unsaved changes', tone: 'success' } });
  assert.strictEqual(conn.textContent, 'Connected'); assert.strictEqual(conn.dataset.tone, 'success'); assert.strictEqual(save.hidden, false);
  api.updateAttendanceStatus({ connection: { label: 'Offline', tone: 'warning' }, save: { label: 'Saving…', tone: 'accent' } });
  assert.strictEqual(conn.dataset.tone, 'warning'); assert.strictEqual(save.textContent, 'Saving…');
});

function mockBoxes(checkedIds, rosterIds) {
  const boxes = rosterIds.map(id => ({
    checked: checkedIds.includes(id),
    getAttribute: (n) => (n === 'data-member-id' ? id : null),
    closest: () => null
  }));
  return { boxes, list: { querySelectorAll: () => boxes } };
}

test('a remote change merges into an open roster without touching local unsaved marks or order', () => {
  const { api, context, elements } = load();
  const rosterIds = api.orderAttendanceRoster(context.state.members, context.state.services[0]).map(m => m.id);
  const { boxes, list } = mockBoxes(['m1', 'm3'], rosterIds); // m3 is a local, unsaved mark
  elements.attendanceList = list;
  elements.attendanceServiceSelect = { value: 's1' };
  context.state.services[0].attendedBy = ['m1', 'm2']; // another recorder added m2; baseline was m1
  api.setBaseline(['m1']);
  api.syncOpenAttendanceEditor();
  const on = Object.fromEntries(boxes.map(b => [b.getAttribute('data-member-id'), b.checked]));
  assert.strictEqual(on.m1, true, 'shared mark kept');
  assert.strictEqual(on.m2, true, 'remote mark appears');
  assert.strictEqual(on.m3, true, 'local unsaved mark stays');
  assert.deepStrictEqual(boxes.map(b => b.getAttribute('data-member-id')), rosterIds, 'row order is unchanged');
  assert.ok(api.getBaseline().includes('m2'), 'baseline follows the server');
});

test('a remote removal does not erase a local mark, and a local clear is kept', () => {
  const { api, context, elements } = load();
  const rosterIds = api.orderAttendanceRoster(context.state.members, context.state.services[0]).map(m => m.id);
  const { boxes, list } = mockBoxes(['m5'], rosterIds); // user unticked m1 locally, kept m5
  elements.attendanceList = list;
  elements.attendanceServiceSelect = { value: 's1' };
  context.state.services[0].attendedBy = ['m5']; // m1 was removed remotely, m5 stays
  api.setBaseline(['m1', 'm5']);
  api.syncOpenAttendanceEditor();
  const on = Object.fromEntries(boxes.map(b => [b.getAttribute('data-member-id'), b.checked]));
  assert.strictEqual(on.m5, true);
  assert.strictEqual(on.m1, false);
});

test('showAttendanceForService keeps the unchanged ranking, save and conflict functions', () => {
  assert.ok(/const members = rosterForService\(service, keepOrder\)/.test(attendanceCode), 'roster order comes from rosterForService');
  assert.ok(/ChurchModel\.applyAttendanceEdit\(state, service\.id,/.test(attendanceCode), 'existing save and conflict merge is used');
  assert.ok(/latestIds: official \? ChurchCloud\.serverAttendanceIds\(service\.id\)/.test(attendanceCode), 'latest server ids feed the merge');
  assert.ok(/ChurchCloud\.watchAttendance\(serviceId\)/.test(attendanceCode), 'live attendance listener still starts');
  assert.ok(/ChurchModel\.syncAttendanceEditor\(/.test(attendanceCode), 'live merge function still used');
  const sorts = attendanceCode.match(/\.sort\(/g) || [];
  assert.strictEqual(sorts.length, 1, 'the roster is sorted in one place only (orderAttendanceRoster)');
  assert.ok(/function orderAttendanceRoster[\s\S]*?\.sort\(/.test(attendanceCode));
});

test('service selector keeps its newest-first ordering and a visible label', () => {
  assert.ok(/<label class="field-label" for="attendanceServiceSelect">Service<\/label>/.test(html));
  const fn = extractFunction('servicesVisibleInAttendanceSelect');
  assert.ok(/sortServices|sort\(/.test(fn) || /newest/i.test(html.slice(html.indexOf(fn) - 400, html.indexOf(fn))), 'newest-first ordering is applied');
});

// Evidence: the iPad listed Dec 12 Morning and Dec 5 Afternoon while the PC listed Dec 12 Morning and Dec 5 Morning.
// The dropdown used to add whichever recorded service that browser had selected, so each device's list followed its own
// selection. The list now depends only on the saved records.
function loadDropdown(services, selectedId) {
  const select = { value: selectedId || '', innerHTML: '' };
  const touched = [];
  const context = {
    console,
    state: { members: [], services: services.map(s => Object.assign({}, s, { attendedBy: (s.attendedBy || []).slice() })) },
    document: { getElementById: (id) => { touched.push(id); return id === 'attendanceServiceSelect' ? select : null; } },
    todayLocalISO: () => TODAY
  };
  vm.createContext(context);
  const names = ['normalizeLabel', 'esc', 'normalizeServiceStartTime', 'formatServiceTimeDisplay', 'serviceSessionTimeHint',
    'compareServicesWithinDay', 'compareServicesNewestFirst', 'sortServicesNewestFirst', 'serviceHasAttendanceRecord',
    'formatAttendanceServiceOptionLabel', 'servicesVisibleInAttendanceSelect', 'attendanceServiceOptionsHtml',
    'refreshAttendanceServiceOptions'];
  const api = vm.runInContext(names.map(extractFunction).join('\n') + '\n({ servicesVisibleInAttendanceSelect, attendanceServiceOptionsHtml, refreshAttendanceServiceOptions })', context);
  return { api, select, context, touched };
}
const dropdownServices = [
  { id: 'am', date: '2026-12-05', type: 'Sabbath Morning', startTime: '10:00', attendanceRecordedAt: '2026-12-05T16:00:00Z', attendedBy: ['m1'] },
  { id: 'pm', date: '2026-12-05', type: 'Sabbath Afternoon', startTime: '14:00', attendedBy: [] },
  { id: 'next', date: '2026-12-12', type: 'Sabbath Morning', startTime: '10:00', attendedBy: [] },
  { id: 'old', date: '2026-11-28', type: 'Sabbath Morning', startTime: '10:00', attendanceRecordedAt: '2026-11-28T16:00:00Z', attendedBy: ['m1'] }
];
const optionValues = (select) => Array.from(select.innerHTML.matchAll(/<option value="([^"]*)"/g), (m) => m[1]).filter(Boolean);
const optionGroups = (select) => Array.from(select.innerHTML.matchAll(/<optgroup label="([^"]+)">([\s\S]*?)<\/optgroup>/g),
  (m) => m[1] + ': ' + Array.from(m[2].matchAll(/value="([^"]+)"/g), (x) => x[1]).join(','));

test('every device lists the same services, whichever service it has selected', () => {
  const pc = loadDropdown(dropdownServices, 'am');   // PC is reviewing Dec 5 Morning
  const ipad = loadDropdown(dropdownServices, 'pm'); // iPad has Dec 5 Afternoon selected
  const other = loadDropdown(dropdownServices, '');
  [pc, ipad, other].forEach(d => d.api.refreshAttendanceServiceOptions());
  assert.deepStrictEqual(optionValues(pc.select), optionValues(ipad.select));
  assert.deepStrictEqual(optionValues(pc.select), optionValues(other.select));
  assert.deepStrictEqual(optionGroups(pc.select), ['Not recorded yet: next,pm', 'Recorded (review): am,old'], 'newest first within each group');
  assert.strictEqual(pc.select.value, 'am', 'the PC keeps its selection');
  assert.strictEqual(ipad.select.value, 'pm', 'the iPad keeps its selection');
  assert.ok(/Recorded \(review\)/.test(pc.select.innerHTML) && /\(review\)<\/option>/.test(pc.select.innerHTML));
});

test('saving a service on one device moves it in every list and leaves each selection alone', () => {
  const pc = loadDropdown(dropdownServices, 'am');
  const ipad = loadDropdown(dropdownServices, 'pm');
  // The iPad saves Dec 5 Afternoon; both browsers receive the record.
  [pc, ipad].forEach(d => {
    const pm = d.context.state.services.find(s => s.id === 'pm');
    pm.attendanceRecordedAt = '2026-12-07T19:22:15Z';
    pm.attendedBy = ['m1', 'm2'];
    d.api.refreshAttendanceServiceOptions();
  });
  assert.deepStrictEqual(optionGroups(pc.select), ['Not recorded yet: next', 'Recorded (review): am,pm,old']); // same day: morning before afternoon
  assert.deepStrictEqual(optionGroups(ipad.select), optionGroups(pc.select));
  assert.strictEqual(pc.select.value, 'am');
  assert.strictEqual(ipad.select.value, 'pm');
});

test('a service that arrives while an editor is open appears without touching the roster or its marks', () => {
  const d = loadDropdown(dropdownServices, 'pm');
  d.api.refreshAttendanceServiceOptions();
  d.context.state.services.push({ id: 'later', date: '2026-12-19', type: 'Sabbath Morning', startTime: '10:00', attendedBy: [] });
  d.touched.length = 0;
  d.api.refreshAttendanceServiceOptions();
  assert.ok(optionValues(d.select).includes('later'));
  assert.deepStrictEqual(Array.from(new Set(d.touched)), ['attendanceServiceSelect'], 'only the dropdown is rebuilt; the roster and its checkboxes are not touched');
  assert.strictEqual(d.select.value, 'pm');
  assert.ok(/refreshAttendanceServiceOptions\(\);\s*syncOpenAttendanceEditor\(\);/.test(html), 'live redraws with an open editor refresh the dropdown');
  assert.ok(/select\.innerHTML = attendanceServiceOptionsHtml\(visible\);/.test(html), 'a full redraw uses the same builder');
  assert.ok(!/visible\.push\(selected\)/.test(html), 'the selection no longer adds to the list');
});

test('the editor stays mounted for live updates, and the client reports connection state to it', () => {
  assert.ok(html.includes("isAttendanceEditorOpen: () => !!document.getElementById('attendanceList')"));
  assert.ok(html.includes('attendanceStatus: (summary) => updateAttendanceStatus(summary)'));
  assert.ok(/function statusSummary\(\)/.test(client) && /statusSummary,/.test(client));
  assert.ok(/hooks\.attendanceStatus\(statusSummary\(\)\)/.test(client));
});

// church.recorder.v2.cache was written on every official/emulator save and never read. A stale empty
// shell sat next to live Firestore records and looked like a second data source. Official saves must
// not keep records there, and loadState must never read that key.
test('official and emulator mode do not fall back to church.recorder.v2.cache', () => {
  assert.ok(!/localStorage\.getItem\(['"]church\.recorder\.v2\.cache['"]\)/.test(html), 'nothing reads the unused cache key');
  assert.ok(/localStorage\.getItem\(STORAGE_KEY\)/.test(html), 'sandbox mode still loads church.recorder.v1');
  assert.ok(/localStorage\.removeItem\(['"]church\.recorder\.v2\.cache['"]\)/.test(html), 'an official save clears the unused key');
  assert.ok(!/localStorage\.setItem\(['"]church\.recorder\.v2\.cache['"]/.test(html), 'an official save no longer writes the unused key');
  assert.ok(!/church\.recorder\.v2\.cache/.test(extractFunction('loadState')), 'loadState never opens the unused key');

  const store = new Map();
  store.set('church.recorder.v2.cache', JSON.stringify({
    members: [{ id: 'stale', name: 'Stale From Cache' }],
    services: [{ id: 'stale-svc', date: '2020-01-01', attendedBy: ['stale'] }]
  }));
  store.set('church.recorder.v1', JSON.stringify({ members: [], services: [] }));
  let armed = 0;
  let afterSave = 0;
  const context = {
    console,
    state: {
      members: [{ id: 'live', name: 'Live From Firestore' }],
      services: [{ id: 'live-svc', date: '2026-12-05', attendedBy: ['live'], attendanceRecordedAt: '2026-12-05T16:00:00Z' }],
      meta: {}
    },
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null; },
      setItem(key, value) { store.set(key, String(value)); },
      removeItem(key) { store.delete(key); }
    },
    document: { getElementById: () => ({ classList: { toggle() {} } }) },
    alert() {}
  };
  context.ChurchCloud = {
    isOfficialMode: () => true,
    armDeferral() { armed += 1; },
    afterLocalSave() { afterSave += 1; }
  };
  context.window = { ChurchCloud: context.ChurchCloud };
  vm.createContext(context);
  const api = vm.runInContext(`
    let _suppressDirtyFlag = false;
    let _storageWarnedOnce = false;
    ${extractFunction('setStorageWarning')}
    ${extractFunction('saveState')}
    ({ saveState });
  `, context);

  assert.ok(store.get('church.recorder.v2.cache').includes('Stale From Cache'), 'the stale cache is still present before the save');
  assert.strictEqual(api.saveState(), true);
  assert.strictEqual(armed, 1);
  assert.strictEqual(afterSave, 1);
  assert.strictEqual(store.has('church.recorder.v2.cache'), false, 'the unused cache is removed on an official save');
  assert.ok(store.has('church.recorder.v1'), 'the sandbox key is left alone');
  assert.deepStrictEqual(context.state.members.map(m => m.id), ['live'], 'live Firestore-backed state is unchanged');
  assert.ok(!JSON.stringify([...store.values()]).includes('Stale From Cache'));
});

test('touch targets, logo and tokens are unchanged', () => {
  assert.ok(/\.att-check\s*\{[^}]*width:\s*1\.5rem/.test(css));
  assert.ok(/--tjc-primary:\s*#18354D/i.test(css) && /--tjc-accent:\s*#3978A8/i.test(css));
  const logo = fs.readFileSync(path.join(__dirname, 'tjc-logo.png'));
  assert.strictEqual(require('crypto').createHash('sha256').update(logo).digest('hex').toUpperCase(),
    '69F30984205EB4AAAFC4536EF4FBAF1B6007AFB714293C044DE1C9C9F6F738DE');
});

if (failures) {
  console.error(failures + ' attendance check(s) failed');
  process.exit(1);
}
console.log('All attendance checks passed');
