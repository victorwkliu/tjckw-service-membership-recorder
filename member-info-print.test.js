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
  assert.ok(html.includes('Family members'));
  assert.ok(html.includes('>1</th>') || html.includes('>1<'));
  assert.ok(!html.includes('Individuals: complete this person only'));
  assert.ok(/Individuals:\s*fill Person 1 only/i.test(Print.RETURN_INSTRUCTION));
  assert.ok(html.includes(Print.RETURN_INSTRUCTION));
  assert.ok(html.includes('shared-table-main'));
  assert.ok(html.includes('shared-table-contact'));
  assert.ok(!/colspan="3"/.test(html));
  assert.ok(html.includes('@page'));
  assert.ok(/size:\s*letter\s+portrait/.test(html));
  assert.ok(html.includes('Print / Save as PDF'));
  assert.ok(html.includes('window.print()'));
  assert.ok(!/firebase|Cloud Functions|intake|Blaze/i.test(html));
});

test('first page targets four people; continuation pages add more with repeated headings', () => {
  const html = Print.buildBlankFormHtml({ logoSrc: 'https://example.test/tjc-logo.png', extraPages: 1 });
  assert.strictEqual((html.match(/class="person-group"/g) || []).length, 8);
  assert.ok(html.includes('(continued)'));
  assert.ok(html.includes('Additional family members'));
  assert.ok(html.includes('does not submit online'));
  assert.strictEqual((html.match(/class="sheet"/g) || []).length, 2);
  assert.strictEqual((html.match(/class="members-table"/g) || []).length, 2);
  assert.ok((html.match(/Name <span class="subhead">\(English \/ Chinese\)<\/span>/g) || []).length >= 2);
});

test('handwriting-friendly table columns, safe margins, and unbreakable person groups', () => {
  const html = Print.buildBlankFormHtml({ extraPages: 0 });
  assert.ok(html.includes('Date of birth'));
  assert.ok(html.includes('Relationship'));
  assert.ok(html.includes('Baptism date'));
  assert.ok(html.includes('Holy Spirit date'));
  assert.ok(html.includes('Joined'));
  assert.ok(html.includes('Phone / email if different from shared'));
  assert.ok(html.includes('Address if different from shared'));
  assert.ok(html.includes('Notes for administrator'));
  assert.ok(html.includes('write-line'));
  assert.ok(html.includes('page-break-inside: avoid'));
  assert.ok(html.includes('display: table-header-group'));
  assert.ok(/@page\s*\{\s*size:\s*letter portrait;\s*margin:\s*0;/.test(html));
  assert.ok(html.includes('padding: 0.5in'));
  assert.ok(html.includes('border: 1.25px solid #000') || html.includes('border: 1.25px solid #000;'));
  assert.ok(html.includes('background: #fff'));
  assert.ok(html.includes('color: #000'));
  assert.strictEqual(Print.PEOPLE_PER_FIRST_PAGE, 4);
  assert.strictEqual(Print.PEOPLE_PER_CONTINUATION, 4);
});

test('openPrintableBlankForm renders into an in-page iframe preview by default', () => {
  let written = '';
  const frameWindow = { focus() {} };
  const frameDoc = {
    title: '',
    body: { childNodes: { length: 0 }, innerHTML: '' },
    open() {},
    write(html) {
      written = String(html || '');
      this.title = Print.FORM_TITLE;
      this.body = { childNodes: { length: 1 }, innerHTML: written };
    },
    close() {}
  };
  const iframe = {
    title: '',
    style: { cssText: '' },
    contentDocument: frameDoc,
    contentWindow: frameWindow,
    setAttribute() {}
  };
  const body = {
    children: [],
    appendChild(node) { this.children.push(node); },
    removeChild(node) {
      this.children = this.children.filter((child) => child !== node);
    }
  };
  const doc = {
    body,
    getElementById() { return null; },
    createElement(tag) {
      if (tag === 'iframe') return iframe;
      return {
        id: '',
        style: { cssText: '' },
        children: [],
        setAttribute() {},
        appendChild(node) { this.children.push(node); },
        parentNode: body
      };
    }
  };
  const api = Print.createMemberInfoPrintApi({
    document: doc,
    open() { throw new Error('pop-up should not be required'); },
    setTimeout(fn) { fn(); return 0; }
  });
  const result = api.openPrintableBlankForm({ logoSrc: 'tjc-logo.png', extraPages: 0 });
  assert.strictEqual(result, frameWindow);
  assert.ok(written.includes(Print.FORM_TITLE));
  assert.ok(written.includes('sheet-header'));
  assert.ok(written.includes('members-table'));
  assert.ok(written.includes('closePrintPreview'));
});

test('openPrintableBlankForm can force a pop-up write without noopener', () => {
  const opened = [];
  let written = '';
  const win = {
    focus() {},
    close() {},
    document: {
      title: '',
      body: { childNodes: { length: 0 }, innerHTML: '' },
      open() {},
      write(html) {
        written = String(html || '');
        this.title = Print.FORM_TITLE;
        this.body = { childNodes: { length: 1 }, innerHTML: written };
      },
      close() {}
    }
  };
  const api = Print.createMemberInfoPrintApi({
    open(url, target) {
      opened.push({ url, target });
      return win;
    },
    setTimeout(fn) { fn(); return 0; }
  });
  const result = api.openPrintableBlankForm({ logoSrc: 'tjc-logo.png', forcePopup: true });
  assert.strictEqual(result, win);
  assert.strictEqual(opened[0].url, 'about:blank');
  assert.ok(written.includes(Print.FORM_TITLE));
});

test('openPrintableBlankForm surfaces a clear error when preview cannot open', () => {
  const api = Print.createMemberInfoPrintApi({
    open() { return null; },
    setTimeout() { return 0; },
    Blob: function Blob() {},
    URL: {
      createObjectURL() { return 'blob:blocked'; },
      revokeObjectURL() {}
    }
  });
  assert.throws(
    () => api.openPrintableBlankForm({ logoSrc: 'tjc-logo.png', forcePopup: true }),
    /Could not open the print preview/i
  );
});

console.log('member-info-print.test.js: all passed');
