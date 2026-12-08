'use strict';
// Builds synthetic/demo-recording.json: fictional members, families, Saturday Sabbath services
// and attendance for recording simulations in the local emulator. Nothing here is church data.
// Deterministic: running it again produces the same file.
//   node synthetic/build-demo-recording.js
const fs = require('fs');
const path = require('path');

// Settings mirror the saved emulator configuration exactly, so importing this file
// changes no service types, groups, statuses or categories.
const SETTINGS = {
  serviceTypes: ['ESSC', 'Sabbath Morning', 'Sabbath Afternoon'],
  memberStatuses: ['Active', 'Inactive', 'Lost'],
  membershipCategories: ['Member', 'True Seeker', 'Visiting Member'],
  categories: [],
  groups: ['Youth', 'Women', 'Men', 'Ushers', 'Choir']
};

const STAMP = '2026-01-01T00:00:00.000Z';
const ADMIT_DATE = '2026-04-01';
const ADMIT_REF = 'BR-DEMO-2026-01';

const families = [
  { id: 'demo-fam-lin', displayName: 'Lin — Daniel, Grace & Ethan', primary: 'demo-m-daniel' },
  { id: 'demo-fam-wong', displayName: 'Wong — Peter & Mary', primary: 'demo-m-peter' },
  { id: 'demo-fam-tan', displayName: 'Tan — Samuel & Ruth', primary: 'demo-m-samuel' }
];
const famName = (id) => (families.find((f) => f.id === id) || {}).displayName || '';

// id suffix, first, last, status, category, group, family, role, dob, baptised, joined (YYYY-MM), city, street, voting
const people = [
  ['daniel', 'Daniel', 'Lin', 'Active', 'Member', 'Ushers', 'demo-fam-lin', 'Primary contact', '1980-03-14', '2001-07-07', '2001-09', 'Kitchener', '21 Maple Court', true],
  ['grace', 'Grace', 'Lin', 'Active', 'Member', 'Women', 'demo-fam-lin', 'Spouse', '1982-11-02', '2003-05-10', '2003-06', 'Kitchener', '21 Maple Court', true],
  ['ethan', 'Ethan', 'Lin', 'Active', 'Member', 'Youth', 'demo-fam-lin', 'Child', '2010-06-21', '2024-08-17', '2024-09', 'Kitchener', '21 Maple Court', false],
  ['peter', 'Peter', 'Wong', 'Active', 'Member', 'Men', 'demo-fam-wong', 'Primary contact', '1975-09-30', '1996-04-20', '1996-05', 'Waterloo', '48 Birch Lane', true],
  ['mary', 'Mary', 'Wong', 'Active', 'Member', 'Choir', 'demo-fam-wong', 'Spouse', '1977-01-18', '1996-04-20', '1996-05', 'Waterloo', '48 Birch Lane', true],
  ['samuel', 'Samuel', 'Tan', 'Active', 'Member', 'Choir', 'demo-fam-tan', 'Primary contact', '1969-12-05', '1990-08-11', '1990-09', 'Cambridge', '7 Cedar Street', true],
  ['ruth', 'Ruth', 'Tan', 'Active', 'Member', 'Women', 'demo-fam-tan', 'Spouse', '1971-05-27', '1992-03-14', '1992-04', 'Cambridge', '7 Cedar Street', true],
  ['joy', 'Joy', 'Park', 'Active', 'Member', 'Youth', '', '', '2002-02-09', '2020-10-03', '2020-11', 'Waterloo', '305 University Ave Apt 4', false],
  ['caleb', 'Caleb', 'Reyes', 'Active', 'True Seeker', '', '', '', '1995-07-16', '', '', 'Kitchener', '12 Elm Road', false],
  ['hannah', 'Hannah', 'Brooks', 'Active', 'True Seeker', 'Youth', '', '', '2005-10-23', '', '', 'Guelph', '90 Quarry Drive', false],
  ['marcus', 'Marcus', 'Hall', 'Active', 'Visiting Member', '', '', '', '1988-04-04', '2010-06-12', '', 'Toronto', '15 Lakeview Blvd', false],
  ['olivia', 'Olivia', 'Grant', 'Inactive', 'Member', 'Women', '', '', '1964-08-08', '1985-05-04', '1985-06', 'Kitchener', '66 Oak Terrace', false],
  ['noah', 'Noah', 'Fischer', 'Lost', 'Member', '', '', '', '1991-12-31', '2012-09-08', '2012-10', 'Hamilton', '3 Harbour Way', false]
];

const members = people.map((p) => {
  const [key, first, last, status, category, group, familyId, , dob, baptised, joined, city, street, voting] = p;
  const [by, bm, bd] = dob.split('-');
  const member = {
    id: 'demo-m-' + key,
    firstName: first,
    lastName: last,
    name: first + ' ' + last,
    phone: '+1 (555) 010-' + String(3000 + people.indexOf(p) + 1),
    email: key + '.' + last.toLowerCase() + '@example.test',
    status,
    membershipCategory: category,
    group,
    familyId,
    family: famName(familyId),
    dateOfBirth: dob,
    birthYear: by,
    birthMonth: bm,
    birthDay: bd,
    baptismDate: baptised,
    holySpiritDate: baptised,
    joined: joined,
    joinYear: joined ? joined.slice(0, 4) : '',
    joinMonth: joined ? joined.slice(5, 7) : '',
    street,
    city,
    province: 'ON',
    postcode: '',
    country: 'CA',
    address: street + ', ' + city + ', ON',
    category: ''
  };
  if (voting) {
    member.corporateVoting = {
      goodStandingCertified: true,
      goodStandingCertifiedAt: '2026-01-15',
      primaryRegistrationSince: '2015-01-01',
      residenceInKwSince: '2015-01-01',
      temporaryAbsenceApproved: null,
      temporaryAbsenceNote: '',
      applicationCompleted: true,
      consentCompleted: true,
      purposesAcknowledged: true,
      boardAdmitted: true,
      boardAdmissionDate: ADMIT_DATE,
      boardResolutionRef: ADMIT_REF,
      legalRegisterEnteredAt: ADMIT_DATE,
      legalRegisterCurrent: true,
      legalRegisterEndedAt: '',
      legalRegisterEndReason: ''
    };
  }
  return member;
});

const familyMembers = people
  .filter((p) => p[6])
  .map((p) => ({
    familyId: p[6],
    memberId: 'demo-m-' + p[0],
    relationshipRole: p[7],
    isPrimaryContact: p[7] === 'Primary contact',
    joinedFamilyAt: '2026-01-01'
  }));

// Small seeded generator so attendance is varied but repeatable.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261207);

// Attendance probability by person. Inactive and Lost people never attend.
const chance = {
  daniel: 0.95, grace: 0.9, ethan: 0.8, peter: 0.9, mary: 0.85, samuel: 0.7, ruth: 0.7,
  joy: 0.8, caleb: 0.55, hannah: 0.5, marcus: 0.3
};
function attendees(base) {
  return Object.keys(chance).filter((k) => rand() < chance[k] * base).map((k) => 'demo-m-' + k);
}

// Saturdays only. 2026-12-05 is the most recent Saturday before 2026-12-07.
const sabbaths = ['2026-10-24', '2026-10-31', '2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05'];
const speakers = ['Dn. Peter Wong', 'Pr. Samuel Tan', 'Dn. Daniel Lin', 'Pr. Samuel Tan', 'Visiting speaker', 'Dn. Peter Wong', 'Pr. Samuel Tan'];
const themes = ['Faith and Works', 'The Lord Is My Shepherd', 'Walking in the Spirit', 'Love One Another', 'Thanksgiving', 'Waiting in Hope', 'Preparing for Advent'];
const afternoonWeeks = new Set(['2026-10-31', '2026-11-14', '2026-11-28', '2026-12-05']);

const services = [];
function record(service, ids) {
  service.attendedBy = ids;
  service.attendance = ids.length;
  service.attendanceRecordedAt = service.date + 'T' + (service.startTime < '12:00' ? '16:30' : '21:30') + ':00.000Z';
}
sabbaths.forEach((date, i) => {
  const morning = {
    id: 'demo-s-' + date + '-am', date, startTime: '10:00', type: 'Sabbath Morning',
    title: themes[i], minister: speakers[i], notes: ''
  };
  record(morning, attendees(1));
  services.push(morning);
  if (afternoonWeeks.has(date)) {
    const afternoon = {
      id: 'demo-s-' + date + '-pm', date, startTime: '14:00', type: 'Sabbath Afternoon',
      title: 'Fellowship and Bible study', minister: speakers[(i + 1) % speakers.length], notes: ''
    };
    if (date === '2026-12-05') {
      // Left unrecorded on purpose: this is the attendance the recording exercise enters.
      afternoon.attendedBy = [];
      afternoon.attendance = 0;
    } else {
      record(afternoon, attendees(0.7));
    }
    services.push(afternoon);
  }
});
const essc = {
  id: 'demo-s-2026-11-21-essc', date: '2026-11-21', startTime: '12:30', type: 'ESSC',
  title: 'ESSC celebration', minister: 'Pr. Samuel Tan', notes: '',
  esscReportEntry: true, esscDateFrom: '2026-11-15', esscDateTo: '2026-11-21',
  esscBaptized: 2, esscHolySpirit: 1, esscCommunion: 14
};
record(essc, attendees(0.8));
services.push(essc);
// Next Sabbath, not yet held.
services.push({
  id: 'demo-s-2026-12-12-am', date: '2026-12-12', startTime: '10:00', type: 'Sabbath Morning',
  title: 'Advent Sabbath', minister: 'Dn. Daniel Lin', notes: '', attendedBy: [], attendance: 0
});

const state = {
  version: 1,
  ...SETTINGS,
  families: families.map((f) => ({
    id: f.id, displayName: f.displayName, primaryContactMemberId: f.primary,
    notes: 'Synthetic household', createdAt: STAMP, updatedAt: STAMP
  })),
  familyMembers,
  boardMinutes: [{
    id: 'demo-bm-1', date: ADMIT_DATE, resolutionRef: ADMIT_REF, title: 'Synthetic board minute',
    notes: 'Demo only',
    admittedMemberIds: people.filter((p) => p[13]).map((p) => 'demo-m-' + p[0])
  }],
  members,
  services
};

const out = path.join(__dirname, 'demo-recording.json');
fs.writeFileSync(out, JSON.stringify(state, null, 2) + '\n');
const dayOf = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
const nonSat = services.filter((s) => dayOf(s.date) !== 6);
console.log('members ' + members.length + ', families ' + families.length + ', services ' + services.length +
  ', attendance marks ' + services.reduce((n, s) => n + s.attendedBy.length, 0) +
  ', services not on a Saturday: ' + nonSat.length);
