'use strict';
// Attendance percentages and the Membership Report checks (Build 2026-12-07.11).
// The real functions are extracted from index.html and run against synthetic records only.
//
// Cause of "all six people at 0% and 0/2 Fail" on the iPad:
//  1. The browser had loaded attendance once at start-up, so imported attendance never reached it
//     (covered in firebase-client.test.js: "attendance imported or recorded elsewhere reaches an open browser").
//  2. The percentage divided by every service, including upcoming ones and ones with no attendance recorded.
//  3. "0/2 Fail" is the administrative since-the-latest-AGM check. With no AGM it always showed 0/2 Fail.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ChurchModel = require('./church-model.js');
const VoterEligibility = require('./voter-eligibility.js');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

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

const functions = ['normalizeLabel', 'esc', 'getMembershipCategory', 'isTrueSeeker', 'isMembershipPerson', 'isVisitingPerson',
  'serviceHasAttendanceRecord', 'normalizeServiceStartTime', 'serviceSessionTimeHint', 'compareServicesWithinDay',
  'compareServicesNewestFirst', 'sortServicesNewestFirst', 'ovFormatDate', 'attendanceBasis', 'attendanceBasisText',
  'attendanceCountText', 'calculateAttendancePercentage', 'formatAttendancePct', 'dateCutoffForRange',
  'servicesForReportRange', 'getMostRecentAgm', 'meetingRecordDateISO', 'getVoterStatus', 'memberAttendanceHtml'
].map(extractFunction).join('\n');

const TODAY = '2026-12-07';

// Eleven recorded services between Oct 24 and Dec 5, one held service nobody has recorded, one upcoming service.
function buildServices() {
  const recorded = [
    ['2026-10-24', 'Sabbath Morning'], ['2026-10-24', 'Sabbath Afternoon'],
    ['2026-10-31', 'Sabbath Morning'], ['2026-10-31', 'Sabbath Afternoon'],
    ['2026-11-07', 'Sabbath Morning'], ['2026-11-07', 'Sabbath Afternoon'],
    ['2026-11-14', 'Sabbath Morning'], ['2026-11-14', 'Sabbath Afternoon'],
    ['2026-11-21', 'Sabbath Morning'], ['2026-11-28', 'Sabbath Morning'],
    ['2026-12-05', 'Sabbath Morning']
  ].map(([date, type], index) => ({
    id: 'r' + index, date, type, title: '',
    attendanceRecordedAt: date + 'T16:00:00.000Z',
    attendedBy: index < 9 ? ['daniel', 'ann'] : ['ann']
  }));
  const unrecorded = { id: 'u1', date: '2026-12-05', type: 'Sabbath Afternoon', title: '', attendedBy: [] };
  const upcoming = { id: 'f1', date: '2026-12-12', type: 'Sabbath Morning', title: '', attendedBy: [] };
  return recorded.concat([unrecorded, upcoming]);
}

function person(id, name, extra) {
  return Object.assign({ id, name, firstName: name, lastName: 'Demo', status: 'Active', membershipCategory: 'Member', birthYear: '1980', birthMonth: '01' }, extra || {});
}

function load(options) {
  options = options || {};
  const context = {
    console,
    state: {
      members: options.members || [person('daniel', 'Daniel'), person('ann', 'Ann')],
      services: options.services || buildServices(),
      families: []
    },
    ChurchModel,
    VoterEligibility,
    todayLocalISO: () => options.today || TODAY
  };
  vm.createContext(context);
  return vm.runInContext(`
    ${functions}
    ({ attendanceBasis, attendanceBasisText, attendanceCountText, calculateAttendancePercentage, formatAttendancePct,
       servicesForReportRange, getVoterStatus, memberAttendanceHtml });
  `, context);
}

test('one person: 9 attended of 11 recorded held services is 82%, Oct 24 to Dec 5, 2026', () => {
  const api = load();
  assert.strictEqual(api.attendanceCountText('daniel'), '9 of 11');
  assert.strictEqual(api.calculateAttendancePercentage('daniel'), 82);
  assert.strictEqual(api.formatAttendancePct('daniel').text, '82%');
  const basis = api.attendanceBasis();
  assert.strictEqual(basis.total, 11);
  assert.strictEqual(basis.from, '2026-10-24');
  assert.strictEqual(basis.to, '2026-12-05');
  assert.strictEqual(basis.unrecorded, 1);
  assert.strictEqual(basis.upcoming, 1);
  const text = api.attendanceBasisText();
  assert.ok(text.includes('Based on 11 recorded services'));
  assert.ok(text.includes('Oct 24, 2026 to Dec 5, 2026'));
  assert.ok(text.includes('1 held service without attendance') && text.includes('1 upcoming'));
});

test('upcoming and unrecorded services were the old denominator (9 of 13 = 69%)', () => {
  const state = load().attendanceBasis();
  assert.strictEqual(state.total + state.unrecorded + state.upcoming, 13);
  assert.strictEqual(Math.round((9 / 13) * 100), 69);
  assert.notStrictEqual(Math.round((9 / 13) * 100), load().calculateAttendancePercentage('daniel'));
});

test('a recorded service with nobody present counts as an absence for everyone', () => {
  const services = buildServices();
  services[10].attendedBy = [];
  const api = load({ services });
  assert.strictEqual(services[10].attendanceRecordedAt.length > 0, true);
  assert.strictEqual(api.attendanceBasis().total, 11, 'marked-recorded with no one present still counts');
  assert.strictEqual(api.attendanceCountText('ann'), '10 of 11');
});

test('a service with no marks and no recorded time is never an absence', () => {
  const api = load({ services: buildServices().filter(s => s.id !== 'f1') });
  assert.strictEqual(api.attendanceBasis().total, 11);
  const none = load({ services: [{ id: 'x', date: '2026-12-05', type: 'Sabbath Morning', attendedBy: [] }] });
  assert.strictEqual(none.calculateAttendancePercentage('daniel'), null);
  assert.strictEqual(none.formatAttendancePct('daniel').text, '—');
  assert.ok(none.attendanceBasisText().includes('No attendance has been recorded'));
});

test('an upcoming service never counts, even when it already has marks', () => {
  const services = buildServices();
  services[12].attendedBy = ['daniel'];
  services[12].attendanceRecordedAt = '2026-12-06T10:00:00.000Z';
  const api = load({ services });
  assert.strictEqual(api.attendanceBasis().total, 11);
  assert.strictEqual(api.attendanceCountText('daniel'), '9 of 11');
});

test('visitors and inactive people have no percentage', () => {
  const api = load({ members: [person('v', 'Visitor', { membershipCategory: 'Visiting Member' }), person('i', 'Inactive', { status: 'Inactive' })] });
  assert.strictEqual(api.calculateAttendancePercentage('v'), null);
  assert.strictEqual(api.calculateAttendancePercentage('i'), null);
});

test('report ranges count held services; "Last service" is the latest held service with attendance', () => {
  const api = load();
  const last = api.servicesForReportRange('last');
  assert.deepStrictEqual(Array.from(last, s => s.id), ['r10'], 'Dec 5 morning, not the unrecorded afternoon or the upcoming service');
  const all = api.servicesForReportRange('all');
  assert.strictEqual(all.length, 12, 'eleven recorded plus one held unrecorded; the upcoming service is excluded');
  assert.ok(!all.some(s => s.id === 'f1'));
  const month = api.servicesForReportRange('30');
  assert.ok(month.every(s => s.date <= TODAY));
  assert.strictEqual(load({ services: [] }).servicesForReportRange('last').length, 0);
});

test('with no AGM the check is labelled "No AGM" and stays unmet; legal eligibility is unchanged', () => {
  const api = load();
  const voter = api.getVoterStatus('daniel');
  assert.strictEqual(voter.attCheck.noAgm, true);
  assert.strictEqual(voter.attCheck.passed, false);
  assert.ok(/AGM/.test(voter.attCheck.reason));
  // The Eligible badge is the legal register result for that person, whatever the attendance says.
  const direct = VoterEligibility.evaluateVoterEligibility(Object.assign(person('daniel', 'Daniel'), { corporateVoting: VoterEligibility.emptyCorporateVoting() }), TODAY);
  assert.strictEqual(voter.result, direct.result);
  assert.strictEqual(voter.eligible, direct.eligible);
});

test('attendance neither grants nor removes legal voting eligibility', () => {
  const qualified = (id, name) => Object.assign(person(id, name), {
    corporateVoting: Object.assign(VoterEligibility.emptyCorporateVoting(), {
      goodStandingCertified: true, goodStandingCertifiedAt: '2025-01-01', primaryRegistrationSince: '2024-01-01',
      residenceInKwSince: '2024-01-01', applicationCompleted: true, consentCompleted: true, purposesAcknowledged: true,
      boardAdmitted: true, boardAdmissionDate: '2025-06-01', boardResolutionRef: 'BR-1', legalRegisterEnteredAt: '2025-06-15',
      legalRegisterCurrent: true
    })
  });
  const members = [qualified('daniel', 'Daniel'), person('ann', 'Ann')];
  const services = buildServices().map(s => Object.assign({}, s, { attendedBy: [] }));
  services.forEach(s => { s.attendedBy = s.attendanceRecordedAt ? ['ann'] : []; });
  const api = load({ members, services });
  const legal = api.getVoterStatus('daniel');
  assert.strictEqual(legal.eligible, true, 'a current Voting Corporate Member stays Eligible with 0% attendance');
  assert.strictEqual(api.calculateAttendancePercentage('daniel'), 0);
  const frequent = api.getVoterStatus('ann');
  assert.strictEqual(frequent.eligible, false, 'perfect attendance alone is not voting eligibility');
  assert.strictEqual(api.calculateAttendancePercentage('ann'), 100);
});

test('with an AGM the check counts held recorded services after it', () => {
  const services = buildServices();
  services.push({ id: 'agm', date: '2026-11-14', type: 'AGM', title: 'AGM', attendedBy: ['daniel'], attendanceRecordedAt: '2026-11-14T18:00:00.000Z' });
  const api = load({ services });
  const check = api.getVoterStatus('daniel').attCheck;
  assert.strictEqual(check.noAgm, undefined);
  assert.strictEqual(check.from, '2026-11-14');
  assert.strictEqual(check.count, 1, 'Daniel attended Nov 21 only of the three recorded services after the AGM');
  assert.strictEqual(check.passed, false);
  assert.strictEqual(check.totalServices, 3, 'the unrecorded afternoon and the upcoming service are not counted');
  services.find(s => s.id === 'r9').attendedBy.push('daniel');
  const met = load({ services }).getVoterStatus('daniel').attCheck;
  assert.strictEqual(met.count, 2);
  assert.strictEqual(met.passed, true);
});

test('the report and Members views explain the badge and the check', () => {
  assert.ok(html.includes('data-report-note="eligibility"'));
  assert.ok(html.includes('never grants or removes voting eligibility'));
  assert.ok(html.includes('data-report-note="attendance"'));
  assert.ok(html.includes("attText = !voter.attCheck"));
  assert.ok(html.includes("voter.attCheck.noAgm"));
  assert.ok(html.includes('id="reportRangeNote"'));
  assert.ok(html.includes('Build 2026-12-08.15'));
});

if (failures) {
  console.error(failures + ' attendance report test(s) failed');
  process.exit(1);
}
