'use strict';

const assert = require('assert');
const Print = require('./member-info-print.js');

function test(name, fn) {
  try {
    fn();
    console.log('ok - ' + name);
  } catch (err) {
    console.error('not ok - ' + name);
    throw err;
  }
}

test('blank form includes church branding, shared contact, and Person 1 guidance', () => {
  const html = Print.buildBlankFormHtml({ logoSrc: 'tjc-logo.png', extraPages: 0 });
  assert.ok(html.includes('tjc-logo.png'));
  assert.ok(html.includes(Print.CHURCH_NAME));
  assert.ok(html.includes(Print.FORM_TITLE));
  assert.ok(html.includes('Shared household contact'));
  assert.ok(html.includes('Person 1'));
  assert.ok(html.includes('Person 2'));
  assert.ok(/Individuals:\s*complete this section only/i.test(html));
  assert.ok(html.includes(Print.RETURN_INSTRUCTION));
  assert.ok(html.includes('@page'));
  assert.ok(/size:\s*letter/.test(html));
  assert.ok(html.includes('Print / Save as PDF'));
  assert.ok(html.includes('window.print()'));
  assert.ok(!/firebase|Cloud Functions|intake|Blaze/i.test(html));
});

test('extra pages add additional person sections without online submission', () => {
  const html = Print.buildBlankFormHtml({ logoSrc: 'https://example.test/tjc-logo.png', extraPages: 1 });
  assert.ok(html.includes('Person 3'));
  assert.ok(html.includes('Person 4'));
  assert.ok(html.includes('Additional family members'));
  assert.ok(html.includes('does not submit online'));
  assert.strictEqual((html.match(/class="sheet"/g) || []).length, 2);
});

test('handwriting lines and black-on-white print styling are present', () => {
  const html = Print.buildBlankFormHtml({ extraPages: 0 });
  assert.ok(html.includes('class="line"'));
  assert.ok(html.includes('First name'));
  assert.ok(html.includes('Date of birth'));
  assert.ok(html.includes('Baptism date'));
  assert.ok(html.includes('Holy Spirit date'));
  assert.ok(html.includes('background: #fff'));
  assert.ok(html.includes('color: #000'));
});

console.log('member-info-print.test.js: all passed');
