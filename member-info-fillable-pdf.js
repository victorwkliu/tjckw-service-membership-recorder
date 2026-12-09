/**
 * On-device blank fillable membership PDF (AcroForm).
 * Generates interactive fields locally with pdf-lib. Never uploads entered values.
 * Embeds Noto Sans SC so Chinese text can save, reopen, and print.
 */
(function (root) {
  'use strict';

  const CHURCH_NAME = 'True Jesus Church — Kitchener-Waterloo';
  const FORM_TITLE = 'Membership Information Form';
  const RETURN_INSTRUCTION =
    'Complete this form and return it to the church administrator. ' +
    'Individuals: fill Person 1 only. Families: enter shared household contact once, then one row-group per person.';

  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN = 36; // 0.5 in
  const PAD = 3; // consistent inner padding inside every cell
  const PEOPLE_PER_FIRST_PAGE = 4;
  const PEOPLE_PER_CONTINUATION = 4;
  const DEFAULT_FONT_PATH = 'fonts/NotoSansSC-Regular.otf';
  const DEFAULT_LOGO_PATH = 'tjc-logo.png';
  // Portable PDF date pickers need Adobe-only JavaScript. Chrome, Edge, and common
  // iPad readers do not run that reliably, so DOB stays a YYYY-MM-DD text field here.
  // The on-device HTML collection form keeps its native <input type="date"> picker.
  const PDF_DOB_CALENDAR_SUPPORT =
    'No reliable cross-reader PDF pop-up calendar. Use YYYY-MM-DD text entry in the fillable PDF. ' +
    'The on-device collection form keeps its native date picker.';

  const RELATIONSHIPS = [
    '',
    'Self',
    'Spouse',
    'Husband',
    'Wife',
    'Father',
    'Mother',
    'Son',
    'Daughter',
    'Brother',
    'Sister',
    'Grandfather',
    'Grandmother',
    'Grandson',
    'Granddaughter',
    'Other family',
    'Friend',
    'True Seeker',
    'Visitor'
  ];

  const MONTHS = [
    '',
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December'
  ];

  const PROVINCES = [
    '',
    'Alberta',
    'British Columbia',
    'Manitoba',
    'New Brunswick',
    'Newfoundland and Labrador',
    'Northwest Territories',
    'Nova Scotia',
    'Nunavut',
    'Ontario',
    'Prince Edward Island',
    'Quebec',
    'Saskatchewan',
    'Yukon',
    'Outside Canada'
  ];

  function requireNodeModule(name) {
    if (typeof require !== 'function') return null;
    try {
      return require(name);
    } catch (err) {
      // Google Drive installs are flaky; allow a local AppData fallback used by tests.
      try {
        const path = require('path');
        const os = require('os');
        const fallback = path.join(
          process.env.LOCALAPPDATA || os.homedir(),
          'tjckw-pdf-deps',
          'node_modules',
          name
        );
        return require(fallback);
      } catch (fallbackErr) {
        return null;
      }
    }
  }

  function getPdfLib() {
    if (root.PDFLib) return root.PDFLib;
    const mod = requireNodeModule('pdf-lib');
    if (mod) return mod;
    throw new Error('pdf-lib failed to load. Keep vendor/pdf-lib.min.js next to the app.');
  }

  function getFontkit() {
    if (root.fontkit) return root.fontkit;
    const mod = requireNodeModule('@pdf-lib/fontkit');
    if (mod) return mod;
    throw new Error('fontkit failed to load. Keep vendor/fontkit.umd.min.js next to the app.');
  }

  function contentWidth() {
    return PAGE_W - MARGIN * 2;
  }

  function drawLine(page, x1, y1, x2, y2, thickness) {
    page.drawLine({
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      thickness: thickness == null ? 1 : thickness,
      color: getPdfLib().rgb(0, 0, 0)
    });
  }

  function drawRect(page, x, y, w, h, thickness) {
    page.drawRectangle({
      x: x,
      y: y,
      width: w,
      height: h,
      borderWidth: thickness == null ? 1.25 : thickness,
      borderColor: getPdfLib().rgb(0, 0, 0),
      color: undefined
    });
  }

  function drawText(page, text, x, y, size, font) {
    page.drawText(String(text || ''), {
      x: x,
      y: y,
      size: size,
      font: font,
      color: getPdfLib().rgb(0, 0, 0)
    });
  }

  function insetBox(cellX, cellY, cellW, cellH, extras) {
    const extra = extras || {};
    const padX = extra.padX != null ? extra.padX : PAD;
    const padY = extra.padY != null ? extra.padY : PAD;
    const top = extra.top || 0;
    const bottom = extra.bottom || 0;
    const left = extra.left || 0;
    const right = extra.right || 0;
    return {
      x: cellX + padX + left,
      y: cellY + padY + bottom,
      width: Math.max(6, cellW - padX * 2 - left - right),
      height: Math.max(8, cellH - padY * 2 - top - bottom)
    };
  }

  function addTextField(form, page, name, box, font, options) {
    const opts = options || {};
    const field = form.createTextField(name);
    if (opts.multiline) field.enableMultiline();
    if (opts.maxLength) field.setMaxLength(opts.maxLength);
    field.addToPage(page, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      borderWidth: 0,
      backgroundColor: getPdfLib().rgb(1, 1, 1)
    });
    field.setText('');
    field.setFontSize(opts.fontSize || 9);
    try { field.setAlignment(getPdfLib().TextAlignment.Left); } catch (alignErr) { /* older pdf-lib */ }
    field.updateAppearances(font);
    return field;
  }

  function addDropdown(form, page, name, box, font, choices, options) {
    const opts = options || {};
    const field = form.createDropdown(name);
    field.addOptions(choices);
    if (opts.editable) field.enableEditing();
    field.addToPage(page, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      borderWidth: 0,
      backgroundColor: getPdfLib().rgb(1, 1, 1)
    });
    try {
      field.select(choices[0] == null ? '' : choices[0]);
    } catch (selectErr) {
      /* leave blank when empty option is unsupported */
    }
    field.setFontSize(opts.fontSize || 8);
    field.updateAppearances(font);
    return field;
  }

  function drawCellLabel(page, font, label, cellX, cellY, cellW, cellH, labelSize) {
    drawText(page, label, cellX + PAD, cellY + cellH - PAD - (labelSize || 6.5) + 1, labelSize || 6.5, font);
  }

  function headerCell(page, font, label, x, y, w, h, labelSize) {
    drawRect(page, x, y, w, h, 1.25);
    const size = labelSize || 6.2;
    const lines = String(label).split('\n');
    let ty = y + h - PAD - size;
    lines.forEach(function (line) {
      drawText(page, line, x + PAD, ty, size, font);
      ty -= size + 1;
    });
  }

  function labelAboveField(page, font, form, label, fieldName, x, y, w, h, kind, choices, fieldOpts) {
    const labelBand = 10;
    drawRect(page, x, y, w, h, 1.25);
    drawText(page, label, x + PAD, y + h - PAD - 6, 6.5, font);
    const box = insetBox(x, y, w, h, { top: labelBand });
    if (kind === 'dropdown') {
      addDropdown(form, page, fieldName, box, font, choices, fieldOpts || { fontSize: 8 });
    } else {
      addTextField(form, page, fieldName, box, font, fieldOpts || { fontSize: 9 });
    }
  }

  async function loadBytes(pathOrUrl, explicitBytes) {
    if (explicitBytes) {
      return explicitBytes instanceof Uint8Array
        ? explicitBytes
        : new Uint8Array(explicitBytes);
    }
    // Prefer local filesystem in Node (global fetch rejects relative paths).
    if (typeof require === 'function' && typeof process !== 'undefined' && process.versions && process.versions.node) {
      try {
        const fs = require('fs');
        const path = require('path');
        const resolved = path.isAbsolute(pathOrUrl)
          ? pathOrUrl
          : path.join(__dirname, pathOrUrl);
        if (fs.existsSync(resolved)) {
          return new Uint8Array(fs.readFileSync(resolved));
        }
      } catch (fsErr) {
        /* fall through to fetch */
      }
    }
    if (typeof fetch === 'function') {
      const res = await fetch(pathOrUrl);
      if (!res.ok) throw new Error('Could not load ' + pathOrUrl + ' (' + res.status + ').');
      return new Uint8Array(await res.arrayBuffer());
    }
    throw new Error('Could not load ' + pathOrUrl);
  }

  function drawHeader(page, font, logoImage, yTop, continuation) {
    let y = yTop;
    const logoSize = 28;
    if (logoImage) {
      page.drawImage(logoImage, {
        x: MARGIN,
        y: y - logoSize,
        width: logoSize,
        height: logoSize
      });
    }
    const textX = MARGIN + (logoImage ? logoSize + 8 : 0);
    drawText(page, CHURCH_NAME, textX, y - 12, 11, font);
    drawText(
      page,
      FORM_TITLE + (continuation ? ' (continued)' : ''),
      textX,
      y - 26,
      9.5,
      font
    );
    y -= logoSize + 6;
    drawLine(page, MARGIN, y, PAGE_W - MARGIN, y, 1.75);
    y -= 12;
    const instruction = continuation
      ? 'Additional family members — continue numbering from the first page.'
      : RETURN_INSTRUCTION;
    // Wrap instruction roughly.
    const maxWidth = contentWidth();
    const words = instruction.split(/\s+/);
    let line = '';
    const lines = [];
    words.forEach(function (word) {
      const trial = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(trial, 7.5) > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = trial;
      }
    });
    if (line) lines.push(line);
    lines.forEach(function (ln) {
      drawText(page, ln, MARGIN, y, 7.5, font);
      y -= 10;
    });
    return y - 4;
  }

  function drawSharedHousehold(form, page, font, yTop) {
    let y = yTop;
    const w = contentWidth();
    drawText(page, 'Shared household contact', MARGIN, y, 9, font);
    y -= 6;

    const rowH = 30;
    y -= rowH;
    labelAboveField(page, font, form, 'Family / household name', 'household.name', MARGIN, y, w, rowH, 'text');
    y -= rowH;
    labelAboveField(page, font, form, 'Address', 'household.address', MARGIN, y, w, rowH, 'text');

    const cityW = Math.floor(w * 0.34);
    const provW = Math.floor(w * 0.40);
    const postalW = w - cityW - provW;
    y -= rowH;
    labelAboveField(page, font, form, 'City', 'household.city', MARGIN, y, cityW, rowH, 'text');
    labelAboveField(page, font, form, 'Province', 'household.province', MARGIN + cityW, y, provW, rowH, 'dropdown', PROVINCES, { fontSize: 7 });
    labelAboveField(page, font, form, 'Postal', 'household.postal', MARGIN + cityW + provW, y, postalW, rowH, 'text');

    const half = w / 2;
    y -= rowH;
    labelAboveField(page, font, form, 'Phone', 'household.phone', MARGIN, y, half, rowH, 'text');
    labelAboveField(page, font, form, 'Email', 'household.email', MARGIN + half, y, half, rowH, 'text');

    return y - 6;
  }

  function memberColumnLayout(totalW) {
    // Wider joined column so month + year stay inside the right border with padding.
    const numW = 16;
    const nameW = 108;
    const dobW = 62;
    const relW = 68;
    const dateW = 62;
    const joinedW = totalW - numW - nameW - dobW - relW - dateW * 2;
    // Detail-row verticals must match main-row column edges:
    // Address | aligns with Relationship; Notes | aligns with Joined.
    const detailContactW = nameW + dobW;
    const detailAddressW = relW + dateW + dateW;
    const detailNotesW = joinedW;
    return {
      numW: numW,
      nameW: nameW,
      dobW: dobW,
      relW: relW,
      dateW: dateW,
      joinedW: joinedW,
      detailContactW: detailContactW,
      detailAddressW: detailAddressW,
      detailNotesW: detailNotesW,
      cols: [
        { w: numW, label: '#' },
        { w: nameW, label: 'Name\n(English / Chinese)' },
        { w: dobW, label: 'Date of birth\nYYYY-MM-DD' },
        { w: relW, label: 'Relationship' },
        { w: dateW, label: 'Baptism date\nYYYY-MM-DD' },
        { w: dateW, label: 'Holy Spirit\nYYYY-MM-DD' },
        { w: joinedW, label: 'Joined\nmonth / year' }
      ]
    };
  }

  function drawMembersTable(form, page, font, yTop, startPerson, count) {
    let y = yTop;
    const w = contentWidth();
    drawText(page, 'Family members', MARGIN, y, 9, font);
    y -= 2;
    drawText(
      page,
      'Dates: type YYYY-MM-DD. Portable PDF pop-up calendars are not available in Chrome, Edge, or most iPad readers.',
      MARGIN,
      y - 8,
      6.2,
      font
    );
    y -= 14;

    const layout = memberColumnLayout(w);
    if (layout.joinedW < 120) {
      throw new Error('Joined column too narrow: ' + layout.joinedW);
    }
    const headH = 24;
    y -= headH;
    let x = MARGIN;
    layout.cols.forEach(function (col) {
      headerCell(page, font, col.label, x, y, col.w, headH, 6);
      x += col.w;
    });

    const mainH = 52;
    const detailH = 28;
    // Reserve enough headroom so label glyphs cannot fall into the widget rectangle.
    const stackLabelBand = 10;
    const stackPadY = 1;
    const stackPadX = 4;

    for (let i = 0; i < count; i++) {
      const person = startPerson + i;
      const prefix = 'person' + person + '.';
      const rowTop = y;

      y -= mainH;
      x = MARGIN;

      drawRect(page, x, y, layout.numW, mainH, 1.25);
      drawText(page, String(person), x + 4, y + mainH / 2 - 3, 10, font);
      x += layout.numW;

      // Name: English/Chinese stacked with label above each field (no overlap).
      drawRect(page, x, y, layout.nameW, mainH, 1.25);
      const half = mainH / 2;
      drawText(page, 'English', x + PAD, y + mainH - 4, 5.5, font);
      addTextField(
        form,
        page,
        prefix + 'nameEnglish',
        insetBox(x, y + half, layout.nameW, half, { top: stackLabelBand, padY: stackPadY, padX: stackPadX }),
        font,
        { fontSize: 8 }
      );
      drawText(page, 'Chinese', x + PAD, y + half - 4, 5.5, font);
      addTextField(
        form,
        page,
        prefix + 'nameChinese',
        insetBox(x, y, layout.nameW, half, { top: stackLabelBand, padY: stackPadY, padX: stackPadX }),
        font,
        { fontSize: 8 }
      );
      x += layout.nameW;

      function plainInputCell(width, fieldName, fieldOpts) {
        drawRect(page, x, y, width, mainH, 1.25);
        addTextField(form, page, fieldName, insetBox(x, y, width, mainH, { padX: stackPadX }), font, fieldOpts || { fontSize: 8, maxLength: 10 });
        x += width;
      }

      plainInputCell(layout.dobW, prefix + 'dob', { fontSize: 8, maxLength: 10 });
      drawRect(page, x, y, layout.relW, mainH, 1.25);
      addDropdown(form, page, prefix + 'relationship', insetBox(x, y, layout.relW, mainH, { padX: stackPadX }), font, RELATIONSHIPS, {
        fontSize: 7,
        editable: true
      });
      x += layout.relW;
      plainInputCell(layout.dateW, prefix + 'baptismDate', { fontSize: 8, maxLength: 10 });
      plainInputCell(layout.dateW, prefix + 'holySpiritDate', { fontSize: 8, maxLength: 10 });

      // Joined: month and year stacked; extra padX keeps Chrome field chrome inside the border.
      drawRect(page, x, y, layout.joinedW, mainH, 1.25);
      drawText(page, 'Month', x + PAD, y + mainH - 4, 5.5, font);
      addDropdown(
        form,
        page,
        prefix + 'joinedMonth',
        insetBox(x, y + half, layout.joinedW, half, { top: stackLabelBand, padY: stackPadY, padX: stackPadX }),
        font,
        MONTHS,
        { fontSize: 7 }
      );
      drawText(page, 'Year', x + PAD, y + half - 4, 5.5, font);
      addTextField(
        form,
        page,
        prefix + 'joinedYear',
        insetBox(x, y, layout.joinedW, half, { top: stackLabelBand, padY: stackPadY, padX: stackPadX }),
        font,
        { fontSize: 8, maxLength: 4 }
      );
      x += layout.joinedW;

      y -= detailH;
      drawRect(page, MARGIN + layout.numW, y, w - layout.numW, detailH, 1.25);
      const details = [
        { label: 'Phone / email if different', name: prefix + 'contactDiff', w: layout.detailContactW },
        { label: 'Address if different', name: prefix + 'addressDiff', w: layout.detailAddressW },
        { label: 'Notes for administrator', name: prefix + 'notes', w: layout.detailNotesW }
      ];
      const detailLabelBand = 8;
      let detailX = MARGIN + layout.numW;
      details.forEach(function (detail, idx) {
        drawCellLabel(page, font, detail.label, detailX, y, detail.w, detailH, 5.5);
        addTextField(
          form,
          page,
          detail.name,
          insetBox(detailX, y, detail.w, detailH, { top: detailLabelBand, padX: stackPadX }),
          font,
          { fontSize: 8 }
        );
        if (idx < details.length - 1) {
          drawLine(page, detailX + detail.w, y, detailX + detail.w, y + detailH, 1.25);
        }
        detailX += detail.w;
      });

      if (rowTop - y !== mainH + detailH) {
        throw new Error('Person row height drifted for person ' + person);
      }
    }

    return y;
  }

  async function buildFillablePdfBytes(options) {
    const opts = options || {};
    const extraPages = Math.max(0, Math.min(4, Number(opts.extraPages) || 0));
    const PDFLib = getPdfLib();
    const fontkit = getFontkit();

    const fontBytes = await loadBytes(opts.fontUrl || DEFAULT_FONT_PATH, opts.fontBytes);
    const logoBytes = await loadBytes(opts.logoUrl || DEFAULT_LOGO_PATH, opts.logoBytes);

    const pdfDoc = await PDFLib.PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    // Embed the full CJK-capable font so Chinese remains visible after save/reopen.
    const font = await pdfDoc.embedFont(fontBytes, { subset: false });
    // Repo logo file is named .png but is JPEG bytes.
    const isJpeg = logoBytes.length > 2 && logoBytes[0] === 0xff && logoBytes[1] === 0xd8;
    const logoImage = isJpeg
      ? await pdfDoc.embedJpg(logoBytes)
      : await pdfDoc.embedPng(logoBytes);

    const form = pdfDoc.getForm();
    let personNumber = 1;

    function addPage(continuation) {
      const page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      let y = PAGE_H - MARGIN;
      y = drawHeader(page, font, logoImage, y, continuation);
      if (!continuation) {
        y = drawSharedHousehold(form, page, font, y);
      } else {
        y -= 4;
      }
      const count = continuation ? PEOPLE_PER_CONTINUATION : PEOPLE_PER_FIRST_PAGE;
      drawMembersTable(form, page, font, y, personNumber, count);
      personNumber += count;
      return page;
    }

    addPage(false);
    for (let i = 0; i < extraPages; i++) addPage(true);

    form.updateFieldAppearances(font);
    const bytes = await pdfDoc.save({ updateFieldAppearances: true });
    return bytes;
  }

  function triggerDownload(bytes, filename) {
    if (typeof document === 'undefined') {
      throw new Error('Download requires a browser document.');
    }
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename || 'membership-information-form-fillable.pdf';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (err) { /* ignore */ }
    }, 15000);
  }

  function bytesToLatin1(bytes) {
    let out = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      out += String.fromCharCode.apply(
        null,
        bytes.subarray(i, Math.min(i + step, bytes.length))
      );
    }
    return out;
  }

  async function downloadFillablePdf(options) {
    const opts = options || {};
    const bytes = await buildFillablePdfBytes(opts);
    // Sanity: blank form must not contain known personal identifiers from this project.
    if (/victorwk\.liu|fUll1pksBLxXskcDWNrLN4JfebwL/i.test(bytesToLatin1(bytes))) {
      throw new Error('Fillable PDF unexpectedly contained personal data. Download cancelled.');
    }
    triggerDownload(bytes, opts.filename || 'membership-information-form-fillable.pdf');
    return bytes;
  }

  const api = {
    CHURCH_NAME,
    FORM_TITLE,
    RETURN_INSTRUCTION,
    RELATIONSHIPS,
    MONTHS,
    PROVINCES,
    PEOPLE_PER_FIRST_PAGE,
    PEOPLE_PER_CONTINUATION,
    PAGE_W,
    PAGE_H,
    MARGIN,
    PAD,
    PDF_DOB_CALENDAR_SUPPORT,
    DEFAULT_FONT_PATH,
    DEFAULT_LOGO_PATH,
    memberColumnLayout,
    contentWidth,
    buildFillablePdfBytes,
    downloadFillablePdf
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MemberInfoFillablePdf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
