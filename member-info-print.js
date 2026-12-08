/**
 * Blank printable membership information form (Letter).
 * One family-oriented sheet that individuals can use by completing Person 1 only.
 * Opens a print preview so the administrator can Print or Save as PDF.
 */
(function (root) {
  'use strict';

  const CHURCH_NAME = 'True Jesus Church — Kitchener-Waterloo';
  const FORM_TITLE = 'Membership Information Form';
  const RETURN_INSTRUCTION =
    'Please complete this form and return the sheet to the church administrator. ' +
    'Individuals fill Person 1 only. Families enter shared address, phone, and email once, then complete a section for each person.';

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function lineField(label, wide) {
    return (
      '<div class="field' + (wide ? ' field-wide' : '') + '">' +
        '<div class="label">' + esc(label) + '</div>' +
        '<div class="line" aria-hidden="true"></div>' +
      '</div>'
    );
  }

  function personSection(personNumber, options) {
    const opts = options || {};
    const note = opts.firstPerson
      ? '<p class="person-note">Individuals: complete this section only. Families: complete for the first person.</p>'
      : '<p class="person-note">Leave blank if not needed.</p>';
    return (
      '<section class="person">' +
        '<h2>Person ' + personNumber + '</h2>' +
        note +
        '<div class="grid-2">' +
          lineField('First name') +
          lineField('Last name') +
        '</div>' +
        lineField('Chinese name', true) +
        '<div class="grid-2">' +
          lineField('Phone (if different from shared)') +
          lineField('Email (if different from shared)') +
        '</div>' +
        '<div class="grid-2">' +
          lineField('Date of birth (YYYY-MM-DD)') +
          lineField('Relationship in family') +
        '</div>' +
        '<div class="grid-2">' +
          lineField('Baptism date') +
          lineField('Holy Spirit date') +
        '</div>' +
        '<div class="grid-2">' +
          lineField('Joined month') +
          lineField('Joined year') +
        '</div>' +
        lineField('Notes for administrator', true) +
        (opts.includeAddress
          ? (
              lineField('Street address (if different from shared)', true) +
              '<div class="grid-3">' +
                lineField('City') +
                lineField('Province') +
                lineField('Postal code') +
              '</div>'
            )
          : '') +
      '</section>'
    );
  }

  function sharedSection() {
    return (
      '<section class="shared">' +
        '<h2>Shared household contact</h2>' +
        '<p class="person-note">Enter once for the household. Individuals may use this for their own contact details.</p>' +
        lineField('Family / household name', true) +
        '<div class="grid-2">' +
          lineField('Phone') +
          lineField('Email') +
        '</div>' +
        lineField('Street address', true) +
        '<div class="grid-3">' +
          lineField('City') +
          lineField('Province') +
          lineField('Postal code') +
        '</div>' +
      '</section>'
    );
  }

  function pageHeader(logoSrc) {
    return (
      '<header class="sheet-header">' +
        '<img class="logo" src="' + esc(logoSrc) + '" alt="True Jesus Church" width="64" height="64" />' +
        '<div class="header-text">' +
          '<div class="church-name">' + esc(CHURCH_NAME) + '</div>' +
          '<div class="form-title">' + esc(FORM_TITLE) + '</div>' +
        '</div>' +
      '</header>' +
      '<p class="instruction">' + esc(RETURN_INSTRUCTION) + '</p>'
    );
  }

  function sheetStyles() {
    return `
      @page { size: letter; margin: 0.55in; }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        background: #fff;
        color: #000;
        font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
        font-size: 11pt;
        line-height: 1.35;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .toolbar {
        position: sticky;
        top: 0;
        z-index: 2;
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: center;
        padding: 0.65rem 0.75rem;
        background: #f3f3f3;
        border-bottom: 1px solid #ccc;
      }
      .toolbar button {
        min-height: 2.25rem;
        padding: 0.35rem 0.9rem;
        border: 1px solid #333;
        border-radius: 0.35rem;
        background: #fff;
        color: #000;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
      }
      .toolbar .hint { font-size: 0.9rem; color: #333; }
      .sheet {
        width: 8.5in;
        min-height: 11in;
        margin: 0 auto;
        padding: 0.15in 0.2in 0.35in;
        background: #fff;
        color: #000;
        page-break-after: always;
      }
      .sheet:last-child { page-break-after: auto; }
      .sheet-header {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        padding-bottom: 0.45rem;
        border-bottom: 2px solid #000;
        margin-bottom: 0.55rem;
      }
      .logo {
        width: 0.7in;
        height: 0.7in;
        object-fit: contain;
        flex: 0 0 auto;
      }
      .church-name { font-size: 14pt; font-weight: 700; }
      .form-title { font-size: 12pt; font-weight: 650; margin-top: 0.1rem; }
      .instruction {
        margin: 0 0 0.65rem;
        font-size: 10pt;
        color: #000;
      }
      h2 {
        margin: 0 0 0.35rem;
        font-size: 11.5pt;
        border-bottom: 1px solid #000;
        padding-bottom: 0.15rem;
      }
      .person-note {
        margin: 0 0 0.4rem;
        font-size: 9.5pt;
        color: #000;
      }
      .shared, .person {
        margin-bottom: 0.7rem;
        padding-bottom: 0.15rem;
      }
      .field { margin: 0 0 0.42rem; min-width: 0; }
      .field-wide { grid-column: 1 / -1; }
      .label {
        font-size: 9.5pt;
        font-weight: 600;
        margin-bottom: 0.12rem;
        color: #000;
      }
      .line {
        height: 0.42in;
        border-bottom: 1.5px solid #000;
      }
      .grid-2, .grid-3 {
        display: grid;
        gap: 0.45rem 0.6rem;
        grid-template-columns: 1fr;
      }
      @media screen {
        body { background: #e8e8e8; }
        .sheet {
          box-shadow: 0 1px 4px rgba(0,0,0,0.18);
          margin: 0.6rem auto;
          min-height: 10.4in;
        }
      }
      @media (min-width: 640px) {
        .grid-2 { grid-template-columns: 1fr 1fr; }
        .grid-3 { grid-template-columns: 1.3fr 0.7fr 0.9fr; }
      }
      @media print {
        .toolbar { display: none !important; }
        body { background: #fff; }
        .sheet {
          box-shadow: none;
          margin: 0;
          width: auto;
          min-height: 0;
          padding: 0;
        }
        .grid-2 { grid-template-columns: 1fr 1fr; }
        .grid-3 { grid-template-columns: 1.3fr 0.7fr 0.9fr; }
      }
    `;
  }

  function buildBlankFormHtml(options) {
    const opts = options || {};
    const logoSrc = String(opts.logoSrc || 'tjc-logo.png');
    const extraPages = Math.max(0, Math.min(4, Number(opts.extraPages) || 0));
    // Page 1: shared + Person 1 + Person 2. Extra pages: two people each.
    let personNumber = 1;
    const pages = [];

    let page1 =
      '<section class="sheet">' +
        pageHeader(logoSrc) +
        sharedSection() +
        personSection(personNumber++, { firstPerson: true, includeAddress: true }) +
        personSection(personNumber++, { includeAddress: false }) +
      '</section>';
    pages.push(page1);

    for (let i = 0; i < extraPages; i++) {
      pages.push(
        '<section class="sheet">' +
          pageHeader(logoSrc) +
          '<p class="instruction">Additional family members — continue numbering from the first sheet.</p>' +
          personSection(personNumber++, { includeAddress: false }) +
          personSection(personNumber++, { includeAddress: false }) +
        '</section>'
      );
    }

    return (
      '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />' +
      '<meta name="viewport" content="width=device-width, initial-scale=1" />' +
      '<title>' + esc(FORM_TITLE) + '</title>' +
      '<style>' + sheetStyles() + '</style></head><body>' +
      '<div class="toolbar no-print">' +
        '<button type="button" id="btnPrintForm">Print / Save as PDF</button>' +
        '<button type="button" id="btnClosePreview">Close</button>' +
        '<span class="hint">Use your browser print dialog to print or save a blank PDF. This form does not submit online.</span>' +
      '</div>' +
      pages.join('') +
      '<script>(function(){var p=document.getElementById("btnPrintForm");var c=document.getElementById("btnClosePreview");if(p)p.onclick=function(){window.print();};if(c)c.onclick=function(){window.close();};}());<\/script>' +
      '</body></html>'
    );
  }

  function openPrintableBlankForm(options) {
    const html = buildBlankFormHtml(options);
    const win = root.open('', '_blank', 'noopener,noreferrer');
    if (!win) {
      throw new Error('Pop-up blocked. Allow pop-ups for this site to open the print preview.');
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    try { win.focus(); } catch (err) { /* preview is already open */ }
    return win;
  }

  const api = {
    CHURCH_NAME,
    FORM_TITLE,
    RETURN_INSTRUCTION,
    buildBlankFormHtml,
    openPrintableBlankForm
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MemberInfoPrint = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
