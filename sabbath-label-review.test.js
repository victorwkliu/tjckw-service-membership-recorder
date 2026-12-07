'use strict';
// Guards for the Sabbath terminology: defaults, synthetic data, ordering and the read-only review tool.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Review = require('./sabbath-label-review.js');
const Model = require('./church-model.js');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('ok - ' + name);
  } catch (error) {
    failed += 1;
    console.error('not ok - ' + name);
    console.error(error && error.stack ? error.stack : error);
  }
}

const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const seed = JSON.parse(read('synthetic/seed-church.json'));
const html = read('index.html');

test('the standard service types use Sabbath wording', () => {
  assert.ok(html.includes("const STANDARD_SERVICE_TYPES = ['Sabbath Morning', 'Sabbath Afternoon', 'ESSC']"));
  assert.ok(html.includes('placeholder="e.g., Sabbath Service"'));
  assert.deepStrictEqual(seed.serviceTypes, ['Sabbath Morning', 'Sabbath Afternoon', 'ESSC']);
});

test('no shipped default, example or fixture still says Sunday for a service', () => {
  ['index.html', 'firebase-client.js', 'church-model.js', 'synthetic/seed-church.json'].forEach((file) => {
    const lines = read(file).split('\n').filter((line) => /sunday/i.test(line));
    // The month calendar starts its weeks on Sunday. That is layout, not a service label.
    lines.forEach((line) => assert.ok(/Sunday-start grid/.test(line), file + ': ' + line.trim()));
  });
});

test('synthetic Sabbath services fall on Saturdays and keep their ids', () => {
  const sabbath = seed.services.filter((service) => /^Sabbath /.test(service.type));
  assert.deepStrictEqual(sabbath.map((service) => service.id), ['syn-s-morning', 'syn-s-afternoon']);
  sabbath.forEach((service) => assert.strictEqual(Review.weekdayOf(service.date), 'Saturday', service.id));
  seed.services.forEach((service) => {
    if (service.attendanceRecordedAt) assert.ok(service.attendanceRecordedAt.slice(0, 10) >= service.date, service.id);
    assert.strictEqual(service.attendance, service.attendedBy.length, service.id);
  });
});

test('Sabbath Morning sorts before Sabbath Afternoon on the same date, with or without a start time', () => {
  const byTime = Model.sortServicesNewestFirst([
    { id: 'a', date: '2026-10-31', startTime: '14:30', type: 'Sabbath Afternoon' },
    { id: 'm', date: '2026-10-31', startTime: '10:00', type: 'Sabbath Morning' }
  ]);
  assert.deepStrictEqual(byTime.map((service) => service.id), ['m', 'a']);
  const byName = Model.sortServicesNewestFirst([
    { id: 'a', date: '2026-10-31', startTime: '', type: 'Sabbath Afternoon' },
    { id: 'm', date: '2026-10-31', startTime: '', type: 'Sabbath Morning' }
  ]);
  assert.deepStrictEqual(byName.map((service) => service.id), ['m', 'a']);
});

test('service types display as Sabbath Morning, Sabbath Afternoon, ESSC, then custom types alphabetically', () => {
  const stored = ['Youth Night', 'ESSC', 'Sabbath Afternoon', 'Baptism', 'Sabbath Morning', 'sunday morning'];
  const copy = stored.slice();
  assert.deepStrictEqual(Model.sortServiceTypes(stored), ['Sabbath Morning', 'Sabbath Afternoon', 'ESSC', 'Baptism', 'sunday morning', 'Youth Night']);
  assert.deepStrictEqual(stored, copy, 'the stored list is not reordered');
  // The order does not depend on the order the types were saved in.
  assert.deepStrictEqual(Model.sortServiceTypes(['ESSC', 'Sabbath Morning', 'Sabbath Afternoon']), ['Sabbath Morning', 'Sabbath Afternoon', 'ESSC']);
  assert.deepStrictEqual(Model.sortServiceTypes(['Sabbath Afternoon', 'ESSC']), ['Sabbath Afternoon', 'ESSC']);
  assert.deepStrictEqual(Model.sortServiceTypes(['Zeta', 'Alpha']), ['Alpha', 'Zeta']);
  assert.deepStrictEqual(Model.sortServiceTypes([]), []);
  assert.deepStrictEqual(Model.sortServiceTypes(undefined), []);
});

test('every service-type selector, filter and report option uses the shared display order', () => {
  assert.ok(html.includes('function sortedServiceTypes(list)'));
  assert.ok(/const types = sortedServiceTypes\(state\.serviceTypes\);\s*group\.innerHTML/.test(html), 'report options');
  assert.ok(/const types = sortedServiceTypes\(state\.serviceTypes\);\s*const options = types\.map/.test(html), 'Add Service, filter and Settings list');
  assert.ok(html.includes('${sortedServiceTypes(state.serviceTypes).map(t=>'), 'Quick Add');
  assert.strictEqual(/serviceTypes[^;\n]*\.sort\(\(a,\s*b\)\s*=>\s*a\.localeCompare\(b\)\)/.test(html), false, 'no alphabetical-only sort of service types remains');
  assert.ok(html.includes('<option value="">All types</option>'), 'All types stays first');
  assert.ok(/\['<option value="">All types<\/option>'\]\s*\.concat\(types\.map/.test(html));
});

test('the review tool reports Sunday labels and proposes changes without modifying the input', () => {
  const state = {
    serviceTypes: ['Sunday Morning', 'Sunday Afternoon', 'Sabbath Morning', 'Youth Night', 'ESSC'],
    services: [
      { id: 's1', date: '2026-11-01', startTime: '10:00', type: 'Sunday Morning', attendedBy: ['m1', 'm2'] },
      { id: 's2', date: '2026-10-31', startTime: '14:00', type: 'Sunday Afternoon', attendedBy: [] },
      { id: 's3', date: '2026-10-31', type: 'Sabbath Morning', attendedBy: ['m1'] },
      { id: 's4', date: '2026-11-08', type: 'Youth Night', attendedBy: [] }
    ]
  };
  const before = JSON.stringify(state);
  const result = Review.review(state);
  assert.strictEqual(JSON.stringify(state), before, 'input is not modified');
  assert.strictEqual(result.readOnly, true);
  assert.deepStrictEqual(result.typeRenames.map((item) => [item.from, item.to, item.serviceCount, item.targetAlreadyExists]), [
    ['Sunday Morning', 'Sabbath Morning', 1, true],
    ['Sunday Afternoon', 'Sabbath Afternoon', 1, false]
  ]);
  const s1 = result.services.find((item) => item.id === 's1');
  assert.strictEqual(s1.weekday, 'Sunday');
  assert.strictEqual(s1.proposedDate, '2026-10-31');
  assert.strictEqual(s1.attendanceCount, 2);
  assert.ok(/was not changed/.test(s1.dateNote));
  const s2 = result.services.find((item) => item.id === 's2');
  assert.strictEqual(s2.proposedDate, '', 'a Saturday date needs no change');
  assert.deepStrictEqual(result.otherServicesOnSundayDates.map((item) => item.id), ['s4']);
  assert.ok(Review.toMarkdown(result).includes('Nothing has been changed'));
});

test('custom service types are never reported or renamed', () => {
  const result = Review.review({ serviceTypes: ['Youth Night', 'ESSC', 'Sunday School Picnic'], services: [] });
  assert.deepStrictEqual(result.typeRenames.map((item) => item.from), ['Sunday School Picnic']);
  assert.strictEqual(Review.proposedTypeName('Sunday School Picnic'), 'Sabbath School Picnic');
  assert.strictEqual(Review.proposedTypeName('Youth Night'), 'Youth Night');
});

test('the review tool contains no write calls', () => {
  const source = read('sabbath-label-review.js');
  assert.strictEqual(/writeFile|appendFile|unlink|rmSync|fetch\(|firestore/i.test(source.replace(/\/\*[\s\S]*?\*\//, '')), false);
});

if (failed) {
  console.error(failed + ' sabbath test(s) failed');
  process.exit(1);
}
