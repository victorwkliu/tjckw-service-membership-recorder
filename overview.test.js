'use strict';
// Behavioural checks for the role-aware Overview dashboard and the Phase 2 Services layout.
// renderOverview() is extracted from index.html and run against synthetic records only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'v2-design.css'), 'utf8');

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

const startMarker = '// ---- Overview: role-aware dashboard';
const start = html.indexOf(startMarker);
const end = html.indexOf('    function bindOverview(){');
assert.ok(start > 0 && end > start, 'Overview code found in index.html');
const overviewCode = html.slice(start, end);

const ALL = {
  viewRecords: true, viewServices: true, viewMembers: true, viewFamilies: true, viewAttendance: true, viewReports: true,
  editServices: true, editMembers: true, recordAttendance: true, showSettings: true
};
const NONE = Object.fromEntries(Object.keys(ALL).map((key) => [key, false]));

const syntheticState = {
  services: [
    { id: 's1', date: '2026-12-05', type: 'Sabbath Morning', title: 'SecretTheme One', minister: 'Speaker A', attendedBy: ['m1', 'm2'] },
    { id: 's2', date: '2026-11-28', type: 'Sabbath Afternoon', title: 'SecretTheme Two', attendedBy: [] },
    { id: 's3', date: '2026-12-20', type: 'ESSC', title: '<img src=x onerror=alert(1)>', attendedBy: [] },
    { id: 's4', date: '2026-01-31', type: 'Sabbath Morning', title: 'Old', attendedBy: [] }
  ],
  members: [
    { id: 'm1', name: 'Alice Demo', membershipCategory: 'Member', status: 'Active' },
    { id: 'm2', name: 'Bob Demo', membershipCategory: 'Member', status: 'Active' },
    { id: 'm3', name: 'Cara Demo', membershipCategory: 'True Seeker', status: 'Active' }
  ],
  families: [{ id: 'f1' }]
};

function render(access, options) {
  options = options || {};
  const nodes = {};
  const node = () => ({ innerHTML: '', classList: { toggle() {} } });
  ['tab-overview', 'overviewSubtitle', 'overviewActions', 'overviewKpis', 'overviewBody', 'overviewPeriodBar', 'overviewPeriodRange'].forEach((id) => { nodes[id] = node(); });
  nodes.overviewPeriodBar.hidden = null;
  nodes.overviewPeriodBar.classList = { toggle(name, on) { if (name === 'hidden') nodes.overviewPeriodBar.hidden = !!on; } };
  nodes.overviewPeriod = { value: 'month' };
  const sandbox = {
    state: JSON.parse(JSON.stringify(syntheticState)),
    window: {
      ChurchCloud: {
        isOfficialMode: () => options.official !== false,
        uiAccess: () => access,
        roleNames: () => options.roles || ['Tester'],
        hasPending: () => !!options.pending
      }
    },
    document: { getElementById: (id) => nodes[id] || null },
    esc: (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    todayLocalISO: () => options.today || '2026-12-07',
    normalizeLabel: (v) => String(v || '').trim().toLowerCase(),
    sortServicesNewestFirst: (list) => list.slice().sort((a, b) => (a.date < b.date ? 1 : -1)),
    serviceHasAttendanceRecord: (s) => !!(s && (s.attendanceRecordedAt || (Array.isArray(s.attendedBy) && s.attendedBy.length))),
    formatServiceTimeDisplay: () => '',
    formatServiceDateTimeDisplay: (s) => s.date,
    isMembershipPerson: (m) => m.membershipCategory === 'Member',
    isTrueSeeker: (m) => m.membershipCategory === 'True Seeker',
    isVisitingPerson: (m) => m.membershipCategory === 'Visiting Member',
    getMembershipCategory: (m) => m.membershipCategory,
    FamilyDomain: { isFamilyEntity: () => true }
  };
  // In the page, window properties are globals.
  sandbox.ChurchCloud = sandbox.window.ChurchCloud;
  vm.createContext(sandbox);
  vm.runInContext(overviewCode + '\nthis.renderOverview = renderOverview;', sandbox);
  if (options.period) vm.runInContext("overviewPeriod = '" + options.period + "'", sandbox);
  sandbox.renderOverview();
  const all = Object.values(nodes).map((n) => n.innerHTML).join('\n');
  return { nodes, all, sandbox, kpis: nodes.overviewKpis.innerHTML, body: nodes.overviewBody.innerHTML, actions: nodes.overviewActions.innerHTML };
}

test('an administrator sees every figure, panel and quick action', () => {
  const out = render(ALL, { roles: ['Administrator'] });
  ['Active members', 'Services held', 'Latest attendance', 'Attendance to record', 'Families'].forEach((label) => assert.ok(out.kpis.includes(label), label));
  assert.ok(out.body.includes('Recent and upcoming services'));
  assert.ok(out.body.includes('Needs attention'));
  assert.ok(out.body.includes('People by category'));
  assert.ok(out.actions.includes('Add service') && out.actions.includes('Record attendance') && out.actions.includes('Add member'));
  assert.ok(out.body.includes('data-ov-edit="s1"'));
  assert.ok(out.nodes.overviewSubtitle.innerHTML.includes('Administrator'));
});

test('figures are computed from the records', () => {
  const out = render(ALL);
  assert.ok(/kpi-value">2</.test(out.kpis), 'two members');
  assert.ok(out.kpis.includes('1 True Seeker'));
  assert.ok(out.body.includes('2 present'));
  assert.ok(out.body.includes('Upcoming'));
  // s2 is the only service inside the last 30 days with no attendance recorded.
  assert.ok(out.body.includes('data-ov-record="s2"'));
  assert.strictEqual(out.body.includes('data-ov-record="s4"'), false);
});

test('a services-only viewer gets no member, family, attendance or edit data', () => {
  const out = render(Object.assign({}, NONE, { viewRecords: true, viewServices: true }));
  assert.ok(out.body.includes('SecretTheme One'));
  assert.strictEqual(/[Mm]embers|Families|Latest attendance|Attendance to record/.test(out.kpis), false);
  assert.strictEqual(/People by category|Needs attention|True Seeker/.test(out.body), false);
  assert.strictEqual(/present|Not recorded|data-ov-edit|data-ov-record/.test(out.body), false);
  assert.strictEqual(/Add service|Add member|Record attendance/.test(out.actions), false);
});

test('an attendance recorder can record but not edit services or see members', () => {
  const out = render(Object.assign({}, NONE, { viewRecords: true, viewServices: true, viewAttendance: true, recordAttendance: true }));
  assert.ok(out.actions.includes('Record attendance'));
  assert.strictEqual(out.actions.includes('Add service'), false);
  assert.ok(out.body.includes('data-ov-record="s2"'));
  assert.strictEqual(out.body.includes('data-ov-edit'), false);
  assert.strictEqual(/People by category|Active members/.test(out.body + out.kpis), false);
});

test('a members-only viewer sees membership figures but no service data', () => {
  const out = render(Object.assign({}, NONE, { viewRecords: true, viewMembers: true }));
  assert.ok(out.kpis.includes('Active members'));
  assert.ok(out.body.includes('People by category'));
  assert.strictEqual(/SecretTheme|Recent and upcoming|Needs attention/.test(out.all), false);
  assert.strictEqual(/Services held|Latest attendance/.test(out.kpis), false);
  assert.strictEqual(out.nodes.overviewPeriodBar.hidden, true, 'no period selector without service access');
});

test('an account without access sees an explanation and no record data', () => {
  const out = render(NONE);
  assert.ok(out.body.includes('No records to show yet'));
  assert.strictEqual(/SecretTheme|Alice|Bob|Cara|Member/.test(out.kpis + out.actions), false);
  assert.strictEqual(out.kpis, '');
  assert.strictEqual(out.actions, '');
});

test('record text is escaped and unsaved changes can be retried', () => {
  const out = render(ALL, { pending: true });
  assert.strictEqual(out.body.includes('<img src=x'), false);
  assert.ok(out.body.includes('&lt;img src=x'));
  assert.ok(out.body.includes('data-ov-retry'));
});

test('local sandbox mode treats every action as available', () => {
  const out = render(ALL, { official: false });
  assert.ok(out.actions.includes('Add service'));
  assert.strictEqual(out.nodes.overviewSubtitle.innerHTML.includes('Tester'), false);
});

test('Active members and Latest attendance say exactly what they count', () => {
  const out = render(ALL);
  // Members: the figure is active members only, and the note names who is not included.
  assert.ok(/Active members/.test(out.kpis));
  assert.ok(out.kpis.includes('Not included:'));
  assert.ok(out.kpis.includes('1 True Seeker'));
  assert.ok(out.kpis.includes('0 visiting'));
  assert.ok(out.kpis.includes('0 inactive'));
  assert.ok(out.kpis.includes('title="People in the Member category who are not Inactive or Lost.'));
  // The category panel reconciles to the same figure.
  assert.ok(/3 people on record, including inactive\. Active members: 2\./.test(out.body));
  // Latest attendance: a count of people, with the service and its date.
  assert.ok(/kpi-value">2<span class="kpi-unit">present</.test(out.kpis));
  assert.ok(out.kpis.includes('Sabbath Morning'));
  assert.ok(out.kpis.includes('Dec 5, 2026'));
  assert.ok(out.kpis.includes('Not affected by the reporting period'));
});

test('the reporting period changes the service statistics only', () => {
  const figures = (out) => {
    const m = /Services held<\/span><\/span><span class="kpi-value">(\d+)</.exec(out.kpis);
    return Number(m && m[1]);
  };
  const month = render(ALL, { period: 'month' });
  assert.strictEqual(figures(month), 1, 'only Dec 5 has been held this month');
  assert.ok(month.kpis.includes('This month · 1 upcoming'));
  assert.ok(month.kpis.includes('Average attendance 2'));
  assert.strictEqual(month.nodes.overviewPeriodRange.textContent, 'Dec 1, 2026 to Dec 31, 2026');
  assert.strictEqual(month.nodes.overviewPeriodBar.hidden, false);

  const l30 = render(ALL, { period: 'last30' });
  assert.strictEqual(figures(l30), 2, 'Nov 28 and Dec 5 are inside the last 30 days');
  assert.ok(l30.kpis.includes('Last 30 days'));
  assert.strictEqual(l30.nodes.overviewPeriodRange.textContent, 'Nov 8, 2026 to Dec 7, 2026');

  const year = render(ALL, { period: 'year' });
  assert.strictEqual(figures(year), 3);
  assert.strictEqual(year.nodes.overviewPeriodRange.textContent, 'Jan 1, 2026 to Dec 31, 2026');

  const all = render(ALL, { period: 'all' });
  assert.strictEqual(figures(all), 3);
  assert.strictEqual(all.nodes.overviewPeriodRange.textContent, 'Every recorded service');

  // Membership and the attendance-to-record figure ignore the period.
  const strip = (html) => html.replace(/Services held[\s\S]*?<\/button>/, '');
  assert.strictEqual(strip(month.kpis).replace(/Last 30 days|This month/g, ''), strip(year.kpis).replace(/Last 30 days|This month/g, ''));
  assert.ok(month.kpis.includes('title="Past services in the last 30 days'));
  assert.ok(/Attendance to record<\/span><\/span><span class="kpi-value">1</.test(year.kpis));
});

test('a services-only account sees the period selector and no attendance figure in it', () => {
  const out = render(Object.assign({}, NONE, { viewRecords: true, viewServices: true }), { period: 'year' });
  assert.strictEqual(out.nodes.overviewPeriodBar.hidden, false);
  assert.ok(out.kpis.includes('Services held'));
  assert.strictEqual(/Average attendance|No attendance recorded/.test(out.kpis), false);
  assert.ok(out.kpis.includes('Last service Dec 5, 2026'));
});

test('the period selector is wired and defaults to this month', () => {
  assert.ok(/<select id="overviewPeriod"/.test(html));
  assert.ok(/<label class="ov-period-label" for="overviewPeriod">Reporting period<\/label>/.test(html));
  ['month', 'last30', 'last90', 'year', 'all'].forEach((value) => assert.ok(html.includes('<option value="' + value + '"'), value));
  assert.ok(html.includes("let overviewPeriod = 'month';"));
  assert.ok(html.includes("document.getElementById('overviewPeriod')?.addEventListener('change'"));
});

test('Quick Add shares the tab row on iPad portrait and wider', () => {
  assert.ok(/@media \(min-width: 800px\)\s*\{[^}]*\.tjc-nav-bar\s*\{[^}]*flex-wrap:\s*nowrap/.test(css));
  assert.ok(/\.tjc-nav-list\s*\{\s*flex:\s*1 1 0/.test(css));
  assert.ok(/id="btnQuickAdd"[^>]*aria-label="Quick Add"/.test(html), 'the short label keeps its full accessible name');
  assert.ok(/\.qa-long\s*\{\s*display:\s*none/.test(css));
});

test('Overview is the first tab and the landing screen', () => {
  const nav = html.slice(html.indexOf('role="tablist"'));
  assert.ok(nav.indexOf('id="tabOverview"') < nav.indexOf('id="tabServices"'));
  assert.ok(/id="tabOverview"[^>]*aria-selected="true"/.test(html));
  assert.ok(/id="tabServices"[^>]*aria-selected="false"/.test(html));
  assert.ok(/id="tab-services" class="svc-records hidden"/.test(html));
  assert.ok(/id="mainCard" class="hidden /.test(html));
  assert.ok(html.includes("overview: document.getElementById('tab-overview')"));
  assert.ok(html.includes("if(tab === 'overview') renderOverview();"));
});

test('Services: heading sits above three labelled filters on one row', () => {
  const block = html.slice(html.indexOf('id="tab-services"'), html.indexOf('id="serviceTbody"'));
  assert.ok(block.indexOf('Service Records</h2>') < block.indexOf('svc-filters'));
  assert.ok(/for="serviceFilterType">Service type</.test(block));
  assert.ok(/for="serviceFrom">From</.test(block));
  assert.ok(/for="serviceTo">To</.test(block));
  assert.ok(/\.svc-filters\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(css));
  // Date fields never get narrower than about 12rem: type sits on its own row until all three fit.
  assert.ok(/@container svcrec \(min-width: 27rem\)\s*\{\s*\.svc-filters\s*\{[^}]*repeat\(2/.test(css));
  assert.ok(/@container svcrec \(min-width: 46rem\)\s*\{\s*\.svc-filters\s*\{[^}]*1\.3fr\)\s*repeat\(2/.test(css));
});

test('Services: two-column form and grouped ESSC fields, with every id kept', () => {
  [
    'serviceId', 'serviceDate', 'serviceStartTime', 'serviceType', 'serviceTitle', 'serviceMinister', 'serviceNotes',
    'esscFields', 'serviceEsscDateFrom', 'serviceEsscDateTo', 'serviceEsscBaptized', 'serviceEsscHolySpirit', 'serviceEsscCommunion',
    'btnClearServiceForm', 'btnDeleteService', 'btnManageTypes', 'serviceFilterType', 'serviceFrom', 'serviceTo'
  ].forEach((id) => assert.ok(html.includes('id="' + id + '"'), id));
  assert.ok(/id="serviceForm" class="svc-form/.test(html));
  const essc = html.slice(html.indexOf('id="esscFields"'), html.indexOf('id="serviceNotes"'));
  assert.ok(essc.indexOf('svc-essc-dates') < essc.indexOf('svc-essc-counts'));
  assert.ok(essc.indexOf('serviceEsscDateFrom') < essc.indexOf('serviceEsscDateTo'));
  assert.ok(essc.indexOf('serviceEsscBaptized') < essc.indexOf('serviceEsscHolySpirit') && essc.indexOf('serviceEsscHolySpirit') < essc.indexOf('serviceEsscCommunion'));
  assert.ok(/@container svcform \(min-width: 27rem\)\s*\{\s*\.svc-form\s*\{[^}]*repeat\(2/.test(css));
  assert.ok(/@container svcform \(min-width: 40rem\)\s*\{\s*\.svc-essc-counts\s*\{[^}]*repeat\(3/.test(css));
  // Every form control has a visible label tied to it.
  ['serviceDate', 'serviceStartTime', 'serviceType', 'serviceTitle', 'serviceMinister', 'serviceNotes', 'serviceEsscDateFrom', 'serviceEsscDateTo', 'serviceEsscBaptized', 'serviceEsscHolySpirit', 'serviceEsscCommunion']
    .forEach((id) => assert.ok(html.includes('for="' + id + '"'), 'label for ' + id));
});

test('Services behaviour hooks are unchanged', () => {
  assert.ok(html.includes("serviceFilterType.addEventListener('change', render)"));
  assert.ok(html.includes('data-edit-service="'));
  assert.ok(html.includes("function updateEsscFieldsVisibility"));
  assert.ok(html.includes("document.getElementById('esscFields')"));
  assert.ok(html.includes("if(!isEditing.service) document.getElementById('btnDeleteService')?.classList.add('hidden');"), 'Delete stays hidden on a blank form');
});

if (failures) {
  console.error(failures + ' overview test(s) failed');
  process.exit(1);
}
