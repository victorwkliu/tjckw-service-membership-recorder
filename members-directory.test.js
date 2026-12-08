'use strict';
// Behavioural checks for the Build 2026-12-04.12 Membership directory.
// The directory code is extracted from index.html and run against synthetic records only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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

const startMarker = '// ---- Members directory (V2)';
const start = html.indexOf(startMarker);
const end = html.indexOf('    // One delegated set of listeners');
assert.ok(start > 0 && end > start, 'Members directory code found in index.html');
const directoryCode = html.slice(start, end);
const helpers = ['normalizeLabel', 'esc', 'getMembershipCategory', 'isMembershipPerson', 'isTrueSeeker', 'isVisitingPerson',
  'compareMembersForList', 'memberMatches', 'memberNameHtml', 'overviewAccess', 'formatAttendancePct'].map(extractFunction).join('\n');

const ALL = {
  viewRecords: true, viewServices: true, viewMembers: true, viewFamilies: true, viewAttendance: true, viewReports: true,
  editServices: true, editMembers: true, editFamilies: true, recordAttendance: true, showSettings: true, legalRecords: true
};
const VIEWER = Object.assign({}, ALL, {
  editServices: false, editMembers: false, editFamilies: false, recordAttendance: false, showSettings: false, legalRecords: false
});
const NO_ATTENDANCE = Object.assign({}, VIEWER, { viewAttendance: false });

const members = [
  { id: 'm1', name: 'Alice Demo', chineseName: '愛麗絲', membershipCategory: 'Member', status: 'Active', phone: '555-0101', email: 'alice@example.test', group: 'Choir', familyId: 'f1' },
  { id: 'm2', name: 'Bob Demo', membershipCategory: 'Member', status: 'Inactive', phone: '555-0102', email: 'bob@example.test', group: '', familyId: 'f1' },
  { id: 'm3', name: 'Cara Demo', membershipCategory: 'True Seeker', status: 'Active', phone: '', email: 'cara@example.test', group: 'Youth', familyId: '' },
  { id: 'm4', name: 'Dan <b>Demo</b>', membershipCategory: 'Visiting Member', status: 'Active', phone: '', email: '', group: '', familyId: '' }
];

function build(access, options) {
  options = options || {};
  const nodes = {};
  const node = (extra) => Object.assign({
    innerHTML: '', textContent: '', value: '', disabled: false, hidden: false,
    classes: new Set(),
    classList: null,
    setAttribute() {},
    dataset: {}
  }, extra || {});
  const make = (id, extra) => {
    const n = node(extra);
    n.classList = {
      toggle(name, on) { if (on === undefined ? !n.classes.has(name) : on) n.classes.add(name); else n.classes.delete(name); },
      add(name) { n.classes.add(name); },
      remove(name) { n.classes.delete(name); },
      contains(name) { return n.classes.has(name); }
    };
    nodes[id] = n;
    return n;
  };
  ['memberSummary', 'memberCountSummary', 'memberHeadRow', 'memberTableWrap', 'memberCardList', 'btnClearMemberFilters', 'memberSearch'].forEach((id) => make(id));
  const memberTbody = make('memberTbody');
  const filterStatus = make('memberFilterStatus');
  const filterCategory = make('memberFilterMembershipCategory');
  const filterGroup = make('memberFilterGroup');
  const filterFamily = make('memberFilterFamily');
  nodes.btnClearMemberFilters.disabled = true;
  const sandbox = {
    state: {
      members: JSON.parse(JSON.stringify(options.members || members)),
      membershipCategories: ['Member', 'True Seeker', 'Visiting Member'],
      memberColumns: options.columns || { phone: true, email: true, status: true, group: true, family: true, attendance: true, joined: false, address: false }
    },
    window: {
      ChurchCloud: {
        isOfficialMode: () => options.official !== false,
        uiAccess: () => access
      },
      matchMedia: options.matchMedia === undefined ? undefined : (() => ({ matches: options.matchMedia }))
    },
    document: {
      getElementById: (id) => nodes[id] || null,
      querySelectorAll: () => []
    },
    memberTbody,
    memberFilterStatus: filterStatus,
    memberFilterMembershipCategory: filterCategory,
    memberFilterGroup: filterGroup,
    memberFilterFamily: filterFamily,
    selectedMemberIds: new Set(options.selected || []),
    defaults: () => ({ membershipCategories: ['Member', 'True Seeker', 'Visiting Member'], memberColumns: {} }),
    FamilyDomain: { getMemberFamilyId: (m) => m.familyId || '' },
    getMemberFamily: (m) => (m.familyId === 'f1' ? 'Demo Household' : ''),
    getVoterStatus: () => ({ eligible: false, result: 'Not Eligible', detail: 'Needs two services', attCheck: { count: 1, from: '2026-01-01', to: '2026-06-01', passed: false } }),
    calculateAttendancePercentage: (id) => ({ m1: 80, m2: 55, m3: 20 }[id] ?? null),
    attendanceCountText: () => '4 of 5',
    attendanceBasisText: () => 'Based on 5 recorded services, Oct 24, 2026 to Dec 5, 2026.',
    updateMemberBulkBar() {},
    render() {},
    startEditMember() {}
  };
  sandbox.ChurchCloud = sandbox.window.ChurchCloud;
  vm.createContext(sandbox);
  vm.runInContext(helpers + '\n' + directoryCode + '\nthis.renderMembers = renderMembers; this.memberViewMode = memberViewMode; this.readMemberFilters = readMemberFilters;', sandbox);
  return { nodes, sandbox, tbody: memberTbody, cards: nodes.memberCardList, head: nodes.memberHeadRow, summary: nodes.memberSummary, filters: { filterStatus, filterCategory, filterGroup, filterFamily } };
}

function show(access, options) {
  const out = build(access, options);
  out.sandbox.renderMembers();
  return out;
}

test('summary cards show a compact count per membership category and mark the active filter', () => {
  const out = show(ALL, { matchMedia: true });
  assert.ok(out.summary.innerHTML.includes('All people'));
  ['Member', 'True Seeker', 'Visiting Member'].forEach((label) => assert.ok(out.summary.innerHTML.includes(label), label));
  assert.ok(/mem-card-count mono">4</.test(out.summary.innerHTML), 'four people in total');
  assert.ok(/mem-card-count mono">2</.test(out.summary.innerHTML), 'two members');
  assert.ok(out.summary.innerHTML.includes('1 active'), 'one active member');
  out.filters.filterCategory.value = 'True Seeker';
  out.sandbox.renderMembers();
  assert.ok(/data-mem-category="True Seeker"[^>]*aria-pressed="true"/.test(out.summary.innerHTML));
  assert.ok(/data-mem-category=""[^>]*aria-pressed="false"/.test(out.summary.innerHTML));
});

test('summary cards never expose voting or legal-register information', () => {
  const out = show(VIEWER, { matchMedia: true });
  assert.strictEqual(/voter|eligib|legal|register/i.test(out.summary.innerHTML), false);
});

test('search and every filter narrow the list and the count line says so', () => {
  const out = build(ALL, { matchMedia: true });
  out.nodes.memberSearch.value = 'alice';
  out.sandbox.renderMembers();
  assert.ok(out.tbody.innerHTML.includes('Alice Demo') && !out.tbody.innerHTML.includes('Bob Demo'));
  assert.ok(out.nodes.memberCountSummary.textContent.startsWith('Showing 1 of 4'));
  assert.strictEqual(out.nodes.btnClearMemberFilters.disabled, false, 'Clear filters is enabled while a filter is active');
  out.nodes.memberSearch.value = '';
  out.filters.filterStatus.value = 'Inactive';
  out.sandbox.renderMembers();
  assert.ok(out.tbody.innerHTML.includes('Bob Demo') && !out.tbody.innerHTML.includes('Alice Demo'));
  out.filters.filterStatus.value = '';
  out.filters.filterGroup.value = 'Youth';
  out.sandbox.renderMembers();
  assert.ok(out.tbody.innerHTML.includes('Cara Demo') && !out.tbody.innerHTML.includes('Alice Demo'));
  out.filters.filterGroup.value = '';
  out.filters.filterFamily.value = 'f1';
  out.sandbox.renderMembers();
  assert.ok(out.tbody.innerHTML.includes('Alice Demo') && out.tbody.innerHTML.includes('Bob Demo') && !out.tbody.innerHTML.includes('Cara Demo'));
  out.filters.filterFamily.value = '';
  out.sandbox.renderMembers();
  assert.strictEqual(out.nodes.btnClearMemberFilters.disabled, true, 'Clear filters is disabled when nothing is filtered');
  assert.ok(out.nodes.memberCountSummary.textContent.startsWith('4 people'));
});

test('an empty result explains how to get the list back', () => {
  const out = build(ALL, { matchMedia: true });
  out.nodes.memberSearch.value = 'nobody-with-this-name';
  out.sandbox.renderMembers();
  assert.ok(out.tbody.innerHTML.includes('No members match these filters'));
  assert.ok(out.tbody.innerHTML.includes('Clear filters'));
});

test('members with the same status and category share consistent badges', () => {
  const out = show(ALL, { matchMedia: true });
  const rows = out.tbody.innerHTML.split('<tr>').filter(Boolean);
  const active = rows.filter((row) => row.includes('Active</span>') && !row.includes('Inactive'));
  assert.ok(active.length >= 2);
  active.forEach((row) => assert.ok(row.includes('data-tone="success"'), 'Active is the success tone'));
  assert.ok(out.tbody.innerHTML.includes('data-tone="neutral"'), 'Inactive is neutral');
  assert.ok(/data-tone="primary"><span class="badge-dot" aria-hidden="true"><\/span>Member</.test(out.tbody.innerHTML));
  assert.ok(/data-tone="accent"><span class="badge-dot" aria-hidden="true"><\/span>True Seeker</.test(out.tbody.innerHTML));
  assert.ok(/data-tone="warning"><span class="badge-dot" aria-hidden="true"><\/span>Visiting Member</.test(out.tbody.innerHTML));
});

test('attendance shows as a compact bar with a level, and a dash when nothing is recorded', () => {
  const out = show(ALL, { matchMedia: true });
  assert.ok(out.tbody.innerHTML.includes('data-level="high"') && out.tbody.innerHTML.includes('80%'));
  assert.ok(out.tbody.innerHTML.includes('data-level="mid"') && out.tbody.innerHTML.includes('55%'));
  assert.ok(out.tbody.innerHTML.includes('data-level="low"') && out.tbody.innerHTML.includes('20%'));
  assert.ok(out.tbody.innerHTML.includes('No attendance recorded'));
  assert.ok(out.head.innerHTML.includes('Attendance'));
});

test('an account without attendance access gets no attendance column or percentage', () => {
  [NO_ATTENDANCE, Object.assign({}, ALL, { viewServices: false })].forEach((access) => {
    const out = show(access, { matchMedia: true });
    assert.strictEqual(/Attendance/.test(out.head.innerHTML), false, 'no attendance heading');
    assert.strictEqual(/mem-att|\d+%/.test(out.tbody.innerHTML), false, 'no percentages');
    const cards = show(access, { matchMedia: false });
    assert.strictEqual(/mem-att|\d+%/.test(cards.cards.innerHTML), false, 'no percentages on cards');
  });
});

test('Add Member, Edit and row selection need edit permission; other roles get a read-only View', () => {
  const editor = show(ALL, { matchMedia: true });
  assert.ok(editor.tbody.innerHTML.includes('data-edit-member="m1"'));
  assert.strictEqual(editor.tbody.innerHTML.includes('data-view-member'), false);
  assert.ok(editor.tbody.innerHTML.includes('data-select-member="m1"'));
  assert.ok(editor.head.innerHTML.includes('selectAllMembers'));
  const viewer = show(VIEWER, { matchMedia: true });
  assert.strictEqual(viewer.tbody.innerHTML.includes('data-edit-member'), false);
  assert.ok(viewer.tbody.innerHTML.includes('data-view-member="m1"'));
  assert.strictEqual(viewer.tbody.innerHTML.includes('data-select-member'), false);
  assert.strictEqual(viewer.head.innerHTML.includes('selectAllMembers'), false);
  const cardViewer = show(VIEWER, { matchMedia: false });
  assert.strictEqual(cardViewer.cards.innerHTML.includes('data-edit-member'), false);
  assert.ok(cardViewer.cards.innerHTML.includes('data-view-member="m1"'));
  // The Add Member button follows the same permission as the other member editors.
  assert.ok(/hideControl\('btnAddMember', !access\.editMembers\)/.test(client));
  assert.ok(html.includes('id="btnAddMember"'));
});

test('the table is the default on desktop and the cards on iPad, with a manual choice', () => {
  const desktop = show(ALL, { matchMedia: true });
  assert.strictEqual(desktop.nodes.memberTableWrap.classes.has('hidden'), false);
  assert.strictEqual(desktop.nodes.memberCardList.classes.has('hidden'), true);
  assert.strictEqual(desktop.cards.innerHTML, '');
  const ipad = show(ALL, { matchMedia: false });
  assert.strictEqual(ipad.nodes.memberTableWrap.classes.has('hidden'), true);
  assert.strictEqual(ipad.nodes.memberCardList.classes.has('hidden'), false);
  assert.ok(ipad.cards.innerHTML.includes('mem-person') && ipad.cards.innerHTML.includes('Alice Demo'));
  assert.strictEqual(ipad.tbody.innerHTML, '');
  vm.runInContext("memberViewPreference = 'table'", ipad.sandbox);
  assert.strictEqual(ipad.sandbox.memberViewMode(), 'table');
});

test('names are escaped and the Chinese name is kept', () => {
  const out = show(ALL, { matchMedia: true });
  assert.strictEqual(out.tbody.innerHTML.includes('<b>Demo</b>'), false);
  assert.ok(out.tbody.innerHTML.includes('Dan &lt;b&gt;Demo&lt;/b&gt;'));
  assert.ok(out.tbody.innerHTML.includes('愛麗絲'));
});

test('column options still control the optional columns', () => {
  const out = show(ALL, { matchMedia: true, columns: { phone: false, email: false, status: false, group: false, family: true, attendance: false, joined: true, address: true } });
  ['Contact', 'Status', 'Group', 'Attendance'].forEach((label) => assert.strictEqual(out.head.innerHTML.includes('<th>' + label), false, label));
  ['Family', 'Joined', 'Address', 'Category'].forEach((label) => assert.ok(out.head.innerHTML.includes('<th>' + label), label));
  assert.strictEqual(out.tbody.innerHTML.includes('555-0101') || out.tbody.innerHTML.includes('alice@example.test'), false, 'contact details hidden');
  // Phone and email share one Contact column, and each follows its own option.
  const phoneOnly = show(ALL, { matchMedia: true, columns: { phone: true, email: false, status: true, group: true, family: true, attendance: true } });
  assert.ok(phoneOnly.head.innerHTML.includes('<th>Contact') && phoneOnly.tbody.innerHTML.includes('555-0101'));
  assert.strictEqual(phoneOnly.tbody.innerHTML.includes('alice@example.test'), false);
  const emailOnly = show(ALL, { matchMedia: true, columns: { phone: false, email: true, status: true, group: true, family: true, attendance: true } });
  assert.ok(emailOnly.tbody.innerHTML.includes('alice@example.test') && !emailOnly.tbody.innerHTML.includes('555-0101'));
});

test('voting filters keep their eligibility columns for accounts that can read legal records', () => {
  const out = build(ALL, { matchMedia: true });
  out.filters.filterStatus.value = '__ineligible_voter';
  out.sandbox.renderMembers();
  assert.ok(out.head.innerHTML.includes('Voter Eligibility / Reason'));
  assert.ok(out.head.innerHTML.includes('Voter-Period Attendance'));
  assert.ok(out.tbody.innerHTML.includes('Needs two services'));
});

test('the markup keeps every id other code depends on, and the V2 controls are labelled', () => {
  [
    'tab-members', 'memberCountSummary', 'btnAddMember', 'btnExportMembersExcel', 'memberImportUpdates', 'fileMembersExcel',
    'btnCollectMemberInfo', 'btnColumnOptions', 'memberSummary', 'memberSearch', 'memberFilterStatus',
    'memberFilterMembershipCategory', 'memberFilterGroup', 'memberFilterFamily', 'btnClearMemberFilters', 'memberBulkBar',
    'memberSelectionCount', 'btnClearMemberSelection', 'btnBulkFamily', 'memberTbody', 'memberHeadRow', 'memberCardList',
    'btnMemberViewTable', 'btnMemberViewCards', 'memberFormActions'
  ].forEach((id) => assert.ok(html.includes('id="' + id + '"'), id));
  ['memberSearch', 'memberFilterStatus', 'memberFilterMembershipCategory', 'memberFilterGroup', 'memberFilterFamily'].forEach((id) => {
    assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  });
});

test('a narrow table shows a sideways-scroll cue only while columns are hidden, and the Actions column stays fixed', () => {
  ['memberTableShell', 'memberScrollHint'].forEach((id) => assert.ok(html.includes('id="' + id + '"'), id));
  assert.ok(/id="memberTableWrap"[^>]*tabindex="0"/.test(html), 'the scrolling region is keyboard reachable');
  assert.ok(/\.mem-table \.mem-td-actions[^}]*position: sticky; right: 0/.test(css), 'Actions column stays fixed');
  assert.ok(/data-more-right="1"\] \.mem-scroll-hint \{ display: flex/.test(css));
  assert.ok(/data-more-left="1"\] \.mem-fade-left \{ opacity: 1/.test(css));
  assert.ok(css.includes('prefers-reduced-motion'));
  const fn = extractFunction('updateMemberScrollHint');
  const make = (scrollWidth, clientWidth, scrollLeft) => {
    const shell = { dataset: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
    const wrap = { scrollWidth, clientWidth, scrollLeft };
    const sandbox = { document: { getElementById: (id) => ({ memberTableShell: shell, memberTableWrap: wrap }[id] || null), querySelector: () => ({ offsetWidth: 73 }) } };
    vm.createContext(sandbox);
    vm.runInContext(fn + '\nthis.run = updateMemberScrollHint;', sandbox);
    sandbox.run();
    return shell;
  };
  let shell = make(1000, 1000, 0);
  assert.deepStrictEqual([shell.dataset.moreRight, shell.dataset.moreLeft], ['0', '0'], 'a table that fits shows no cue');
  shell = make(1300, 1000, 0);
  assert.deepStrictEqual([shell.dataset.moreRight, shell.dataset.moreLeft], ['1', '0'], 'more columns to the right');
  assert.strictEqual(shell.style.props['--mem-actions-w'], '73px', 'the right fade stops at the fixed Actions column');
  shell = make(1300, 1000, 150);
  assert.deepStrictEqual([shell.dataset.moreRight, shell.dataset.moreLeft], ['1', '1'], 'scrolled part way');
  shell = make(1300, 1000, 300);
  assert.deepStrictEqual([shell.dataset.moreRight, shell.dataset.moreLeft], ['0', '1'], 'scrolled to the end');
});

test('the logo and the official app name are untouched', () => {
  assert.ok(html.includes('src="tjc-logo.png"'));
  assert.ok(html.includes('Church Service &amp; Membership Recorder') || html.includes('Church Service & Membership Recorder'));
});

test('directory styles use the design tokens and cover the table, cards and read-only popup', () => {
  ['.mem-card', '.mem-table', '.mem-att', '.mem-list', '.mem-person', '.mem-filters'].forEach((selector) => assert.ok(css.includes(selector), selector));
  assert.ok(css.includes('@container mem (min-width: 64rem)'));
  assert.ok(css.includes('#memberEditOverlay[data-readonly="1"]'));
  assert.ok(/\.mem input\[type="checkbox"\]/.test(css));
});

test('read-only member details disable the form and hide save and delete', () => {
  const fn = extractFunction('setMemberFormReadOnly');
  const form = { inputs: [{ type: 'text', disabled: false }, { type: 'hidden', disabled: false }, { type: 'checkbox', disabled: false }] };
  const actions = { hidden: false, classList: { toggle(name, on) { actions.hidden = !!on; } } };
  const overlay = { dataset: {} };
  const sandbox = {
    document: {
      getElementById: (id) => ({
        memberEditOverlay: overlay,
        memberForm: { querySelectorAll: () => form.inputs },
        memberFormActions: actions
      }[id] || null)
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fn + '\nthis.setMemberFormReadOnly = setMemberFormReadOnly;', sandbox);
  sandbox.setMemberFormReadOnly(true);
  assert.deepStrictEqual(form.inputs.map((i) => i.disabled), [true, false, true]);
  assert.strictEqual(actions.hidden, true);
  sandbox.setMemberFormReadOnly(false);
  assert.deepStrictEqual(form.inputs.map((i) => i.disabled), [false, false, false]);
  assert.strictEqual(actions.hidden, false);
  // A form the account was never allowed to use is not enabled by leaving read-only mode.
  form.inputs.forEach((i) => { i.disabled = true; });
  sandbox.setMemberFormReadOnly(false);
  assert.deepStrictEqual(form.inputs.map((i) => i.disabled), [true, true, true]);
  // Read-only mode starts no edit session and keeps no edit baseline.
  const edit = extractFunction('startEditMember');
  assert.ok(/if\(readOnly\)\{[\s\S]*memberEditBaseline = null;[\s\S]*return;[\s\S]*\}[\s\S]*openEditSession\('members'/.test(edit));
});

if (failures) {
  console.error(failures + ' members directory check(s) failed');
  process.exit(1);
}
console.log('members directory checks passed');
