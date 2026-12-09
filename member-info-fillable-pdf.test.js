'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

function requirePdfDeps(name) {
  try {
    return require(name);
  } catch (err) {
    const fallback = path.join(
      process.env.LOCALAPPDATA || os.homedir(),
      'tjckw-pdf-deps',
      'node_modules',
      name
    );
    return require(fallback);
  }
}

const { PDFDocument } = requirePdfDeps('pdf-lib');
const fontkit = requirePdfDeps('@pdf-lib/fontkit');
const Fillable = require('./member-info-fillable-pdf.js');

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(function () {
      console.log('ok - ' + name);
    })
    .catch(function (err) {
      console.error('not ok - ' + name);
      throw err;
    });
}

async function run() {
  await test('blank fillable PDF has interactive fields, blank defaults, and no personal data', async function () {
    const bytes = await Fillable.buildFillablePdfBytes({ extraPages: 0 });
    assert.ok(bytes.byteLength > 1000);
    const latin = Buffer.from(bytes).toString('latin1');
    assert.ok(!/victorwk\.liu/i.test(latin));

    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();
    assert.ok(form.getFields().length > 20, 'expected interactive AcroForm fields');
    const names = form.getFields().map(function (f) { return f.getName(); }).sort();
    assert.ok(names.includes('household.name'));
    assert.ok(names.includes('household.address'));
    assert.ok(names.includes('household.phone'));
    assert.ok(names.includes('household.email'));
    assert.ok(names.includes('household.province'));
    assert.ok(names.includes('person1.nameEnglish'));
    assert.ok(names.includes('person1.nameChinese'));
    assert.ok(names.includes('person1.dob'));
    assert.ok(names.includes('person1.relationship'));
    assert.ok(names.includes('person1.joinedMonth'));
    assert.ok(names.includes('person1.joinedYear'));
    assert.ok(names.includes('person4.notes'));
    assert.ok(!names.includes('person5.nameEnglish'));

    assert.strictEqual(form.getTextField('household.name').getText() || '', '');
    assert.strictEqual(form.getTextField('person1.nameEnglish').getText() || '', '');
    assert.strictEqual(form.getDropdown('household.province').getSelected()[0] || '', '');
    assert.strictEqual(form.getDropdown('person1.joinedMonth').getSelected()[0] || '', '');
    assert.strictEqual(form.getDropdown('person1.relationship').getSelected()[0] || '', '');

    const provOptions = form.getDropdown('household.province').getOptions();
    assert.ok(provOptions.includes('Ontario'));
    assert.ok(provOptions.includes('Outside Canada'));
    const monthOptions = form.getDropdown('person1.joinedMonth').getOptions();
    assert.ok(monthOptions.includes('January'));
    assert.ok(monthOptions.includes('December'));
  });

  await test('filled values including Chinese survive save and reopen', async function () {
    const blank = await Fillable.buildFillablePdfBytes({ extraPages: 0 });
    const doc = await PDFDocument.load(blank);
    doc.registerFontkit(fontkit);
    const fontBytes = fs.readFileSync(path.join(__dirname, Fillable.DEFAULT_FONT_PATH));
    const font = await doc.embedFont(fontBytes, { subset: false });
    const form = doc.getForm();

    form.getTextField('household.name').setText('Liu 家庭');
    form.getTextField('household.address').setText('123 King St');
    form.getTextField('household.city').setText('Waterloo');
    form.getDropdown('household.province').select('Ontario');
    form.getTextField('household.postal').setText('N2L 0A1');
    form.getTextField('household.phone').setText('519-555-0100');
    form.getTextField('household.email').setText('family@example.test');
    form.getTextField('person1.nameEnglish').setText('Wei Liu');
    form.getTextField('person1.nameChinese').setText('刘伟');
    form.getTextField('person1.dob').setText('1990-05-01');
    form.getDropdown('person1.relationship').select('Self');
    form.getDropdown('person1.joinedMonth').select('March');
    form.getTextField('person1.joinedYear').setText('2015');
    form.getTextField('person1.notes').setText('Test note');
    form.getDropdown('person2.relationship').select('Friend');
    assert.ok(
      typeof form.getDropdown('person1.relationship').isEditable === 'function'
        ? form.getDropdown('person1.relationship').isEditable()
        : true,
      'relationship dropdown should allow another typed value in PDF readers that support editable combos'
    );

    form.updateFieldAppearances(font);
    const saved = await doc.save({ updateFieldAppearances: true });

    const reopened = await PDFDocument.load(saved);
    const again = reopened.getForm();
    assert.strictEqual(again.getTextField('household.name').getText(), 'Liu 家庭');
    assert.strictEqual(again.getTextField('person1.nameChinese').getText(), '刘伟');
    assert.strictEqual(again.getTextField('person1.dob').getText(), '1990-05-01');
    assert.strictEqual(again.getDropdown('household.province').getSelected()[0], 'Ontario');
    assert.strictEqual(again.getDropdown('person1.joinedMonth').getSelected()[0], 'March');
    assert.strictEqual(again.getDropdown('person1.relationship').getSelected()[0], 'Self');
    assert.strictEqual(again.getTextField('person1.joinedYear').getText(), '2015');
    assert.strictEqual(again.getDropdown('person2.relationship').getSelected()[0], 'Friend');
  });

  await test('continuation page adds unique person fields', async function () {
    const bytes = await Fillable.buildFillablePdfBytes({ extraPages: 1 });
    const doc = await PDFDocument.load(bytes);
    assert.strictEqual(doc.getPageCount(), 2);
    const names = doc.getForm().getFields().map(function (f) { return f.getName(); });
    assert.ok(names.includes('person5.nameEnglish'));
    assert.ok(names.includes('person8.notes'));
    const unique = new Set(names);
    assert.strictEqual(unique.size, names.length);
  });

  await test('joined month/year and person fields stay inside Letter content bounds', async function () {
    const blank = await Fillable.buildFillablePdfBytes({ extraPages: 0 });
    const doc = await PDFDocument.load(blank);
    doc.registerFontkit(fontkit);
    const fontBytes = fs.readFileSync(path.join(__dirname, Fillable.DEFAULT_FONT_PATH));
    const font = await doc.embedFont(fontBytes, { subset: false });
    const form = doc.getForm();

    form.getTextField('household.name').setText('Very Long Household Name For Alignment Check');
    form.getTextField('person1.nameEnglish').setText('Alexandria-Catherine Montgomery-Smith');
    form.getTextField('person1.nameChinese').setText('刘伟明测试长姓名');
    form.getTextField('person1.dob').setText('1990-05-01');
    form.getDropdown('person1.joinedMonth').select('September');
    form.getTextField('person1.joinedYear').setText('2015');
    form.getTextField('person4.nameEnglish').setText('Sibling Four Long');
    form.getTextField('person4.nameChinese').setText('李四');
    form.updateFieldAppearances(font);
    const filled = await doc.save({ updateFieldAppearances: true });
    fs.writeFileSync(path.join(__dirname, '_fillable-layout-filled.pdf'), filled);
    fs.writeFileSync(path.join(__dirname, '_fillable-layout-blank.pdf'), blank);

    const again = await PDFDocument.load(filled);
    const filledForm = again.getForm();
    const contentRight = Fillable.MARGIN + Fillable.contentWidth();
    const contentLeft = Fillable.MARGIN;

    function widgetBox(fieldName) {
      const field = filledForm.getField(fieldName);
      const rect = field.acroField.getWidgets()[0].getRectangle();
      return rect;
    }

    const layout = Fillable.memberColumnLayout(Fillable.contentWidth());
    assert.ok(layout.joinedW >= 120, 'joined column should be wide enough for stacked month/year');

    for (let person = 1; person <= 4; person++) {
      const year = widgetBox('person' + person + '.joinedYear');
      const month = widgetBox('person' + person + '.joinedMonth');
      assert.ok(year.x + year.width <= contentRight + 0.5, 'joined year overflows for person ' + person);
      assert.ok(month.x + month.width <= contentRight + 0.5, 'joined month overflows for person ' + person);
      assert.ok(month.x >= contentLeft - 0.5, 'joined month left of margin for person ' + person);
      assert.ok(month.y > year.y, 'joined month should sit above joined year for person ' + person);
      assert.ok(Math.abs(month.width - year.width) < 1.5, 'joined month/year widths should match for person ' + person);
      const en = widgetBox('person' + person + '.nameEnglish');
      const zh = widgetBox('person' + person + '.nameChinese');
      assert.ok(en.y > zh.y, 'English/Chinese name bands misaligned for person ' + person);
      assert.ok(en.height >= 12, 'English name field too short for person ' + person);
      assert.ok(zh.height >= 12, 'Chinese name field too short for person ' + person);
      assert.ok(month.height >= 12, 'joined month field too short for person ' + person);
      assert.ok(year.height >= 12, 'joined year field too short for person ' + person);
      assert.ok(Math.abs(en.height - zh.height) < 1.5, 'name field heights differ for person ' + person);
      assert.ok(Math.abs(en.x - zh.x) < 0.5, 'name fields should share left edge for person ' + person);

      const rel = widgetBox('person' + person + '.relationship');
      const joined = widgetBox('person' + person + '.joinedMonth');
      const address = widgetBox('person' + person + '.addressDiff');
      const notes = widgetBox('person' + person + '.notes');
      const contact = widgetBox('person' + person + '.contactDiff');
      // Detail dividers: Address starts at Relationship left; Notes at Joined left.
      // Field widgets are inset by padX, so compare cell left edges via widget.x - padX.
      assert.ok(
        Math.abs(address.x - rel.x) < 1.0,
        'Address detail should align with Relationship for person ' + person +
          ' (address=' + address.x + ' rel=' + rel.x + ')'
      );
      assert.ok(
        Math.abs(notes.x - joined.x) < 1.0,
        'Notes detail should align with Joined for person ' + person +
          ' (notes=' + notes.x + ' joined=' + joined.x + ')'
      );
      assert.ok(contact.x < address.x, 'contact detail precedes address for person ' + person);
      assert.ok(address.x < notes.x, 'address detail precedes notes for person ' + person);
    }

    // All four people share identical detail column starts.
    const a1 = widgetBox('person1.addressDiff').x;
    const n1 = widgetBox('person1.notes').x;
    for (let person = 2; person <= 4; person++) {
      assert.ok(Math.abs(widgetBox('person' + person + '.addressDiff').x - a1) < 0.5);
      assert.ok(Math.abs(widgetBox('person' + person + '.notes').x - n1) < 0.5);
    }

    assert.strictEqual(filledForm.getTextField('person1.nameChinese').getText(), '刘伟明测试长姓名');
    assert.ok(/YYYY-MM-DD|portable pop-up calendar/i.test(Fillable.PDF_DOB_CALENDAR_SUPPORT));
  });

  console.log('member-info-fillable-pdf.test.js: all passed');
}

run().catch(function (err) {
  console.error(err);
  process.exit(1);
});
