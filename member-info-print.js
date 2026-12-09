/**
 * Blank printable membership information form (Letter portrait).
 * Compact handwriting-friendly tables: shared household + family members.
 * Individuals complete Person 1 only. Typical family of four fits one page;
 * optional continuation pages add more people with repeated headings.
 */
(function (root) {
  'use strict';

  const CHURCH_NAME = 'True Jesus Church — Kitchener-Waterloo';
  const FORM_TITLE = 'Membership Information Form';
  const RETURN_INSTRUCTION =
    'Complete this form and return it to the church administrator. ' +
    'Individuals: fill Person 1 only. Families: enter shared household contact once, then one row-group per person.';
  const PEOPLE_PER_FIRST_PAGE = 4;
  const PEOPLE_PER_CONTINUATION = 4;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pageHeader(logoSrc, options) {
    const opts = options || {};
    const continuation = !!opts.continuation;
    return (
      '<header class="sheet-header">' +
        '<img class="logo" src="' + esc(logoSrc) + '" alt="True Jesus Church" width="48" height="48" />' +
        '<div class="header-text">' +
          '<div class="church-name">' + esc(CHURCH_NAME) + '</div>' +
          '<div class="form-title">' + esc(FORM_TITLE) +
            (continuation ? ' <span class="cont-label">(continued)</span>' : '') +
          '</div>' +
        '</div>' +
      '</header>' +
      (continuation
        ? '<p class="instruction">Additional family members — continue numbering from the first page. Table headings repeat for clarity.</p>'
        : '<p class="instruction">' + esc(RETURN_INSTRUCTION) + '</p>')
    );
  }

  function sharedHouseholdTable() {
    // Use separate tables so Phone/Email columns do not cast vertical rules
    // through the Family name and Address writing areas.
    return (
      '<section class="shared-block" aria-label="Shared household contact">' +
        '<h2>Shared household contact</h2>' +
        '<table class="shared-table shared-table-main">' +
          '<tbody>' +
            '<tr>' +
              '<th scope="row">Family / household name</th>' +
              '<td class="write"></td>' +
            '</tr>' +
            '<tr>' +
              '<th scope="row">Address</th>' +
              '<td class="write"></td>' +
            '</tr>' +
          '</tbody>' +
        '</table>' +
        '<table class="shared-table shared-table-contact">' +
          '<tbody>' +
            '<tr>' +
              '<th scope="row">Phone</th>' +
              '<td class="write"></td>' +
              '<th scope="row" class="sub">Email</th>' +
              '<td class="write"></td>' +
            '</tr>' +
          '</tbody>' +
        '</table>' +
      '</section>'
    );
  }

  function membersTableHead() {
    return (
      '<thead>' +
        '<tr>' +
          '<th scope="col" class="col-num">#</th>' +
          '<th scope="col" class="col-name">Name <span class="subhead">(English / Chinese)</span></th>' +
          '<th scope="col" class="col-dob">Date of birth</th>' +
          '<th scope="col" class="col-rel">Relationship</th>' +
          '<th scope="col" class="col-date">Baptism date</th>' +
          '<th scope="col" class="col-date">Holy Spirit date</th>' +
          '<th scope="col" class="col-joined">Joined <span class="subhead">(month / year)</span></th>' +
        '</tr>' +
      '</thead>'
    );
  }

  function personRowGroup(personNumber) {
    return (
      '<tbody class="person-group">' +
        '<tr class="person-main">' +
          '<th scope="rowgroup" class="col-num" rowspan="2">' + personNumber + '</th>' +
          '<td class="col-name write-cell">' +
            '<div class="name-stack">' +
              '<div class="name-line"><span class="mini-label">English</span><span class="write-line" aria-hidden="true"></span></div>' +
              '<div class="name-line"><span class="mini-label">Chinese</span><span class="write-line" aria-hidden="true"></span></div>' +
            '</div>' +
          '</td>' +
          '<td class="write-cell col-dob"><span class="cell-hint">YYYY-MM-DD</span></td>' +
          '<td class="write-cell col-rel"></td>' +
          '<td class="write-cell col-date"><span class="cell-hint">YYYY-MM-DD</span></td>' +
          '<td class="write-cell col-date"><span class="cell-hint">YYYY-MM-DD</span></td>' +
          '<td class="write-cell col-joined">' +
            '<div class="joined-stack">' +
              '<span class="write-line" aria-hidden="true"></span>' +
              '<span class="joined-sep">/</span>' +
              '<span class="write-line" aria-hidden="true"></span>' +
            '</div>' +
          '</td>' +
        '</tr>' +
        '<tr class="person-detail">' +
          '<td colspan="6" class="detail-cell">' +
            '<div class="detail-grid">' +
              '<div class="detail-field">' +
                '<span class="mini-label">Phone / email if different from shared</span>' +
                '<span class="write-line tall" aria-hidden="true"></span>' +
              '</div>' +
              '<div class="detail-field">' +
                '<span class="mini-label">Address if different from shared</span>' +
                '<span class="write-line tall" aria-hidden="true"></span>' +
              '</div>' +
              '<div class="detail-field detail-notes">' +
                '<span class="mini-label">Notes for administrator</span>' +
                '<span class="write-line tall" aria-hidden="true"></span>' +
              '</div>' +
            '</div>' +
          '</td>' +
        '</tr>' +
      '</tbody>'
    );
  }

  function membersTable(startPerson, count) {
    const bodies = [];
    for (let i = 0; i < count; i++) {
      bodies.push(personRowGroup(startPerson + i));
    }
    return (
      '<section class="members-block" aria-label="Family members">' +
        '<h2>Family members</h2>' +
        '<table class="members-table">' +
          membersTableHead() +
          bodies.join('') +
        '</table>' +
      '</section>'
    );
  }

  function sheetStyles() {
    // @page margin 0 + .sheet padding 0.5in keeps a true 0.5in inset even when the
    // print dialog is set to Minimum margins, and avoids stacking a second browser margin.
    return `
      @page { size: letter portrait; margin: 0; }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        background: #fff;
        color: #000;
        font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
        font-size: 9.5pt;
        line-height: 1.25;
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
        padding: 0.5in;
        background: #fff;
        color: #000;
        page-break-after: always;
        break-after: page;
      }
      .sheet:last-child {
        page-break-after: auto;
        break-after: auto;
        min-height: 0;
      }
      .sheet-header {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        padding-bottom: 0.28rem;
        border-bottom: 1.75px solid #000;
        margin-bottom: 0.28rem;
      }
      .logo {
        width: 0.48in;
        height: 0.48in;
        object-fit: contain;
        flex: 0 0 auto;
      }
      .church-name { font-size: 11.5pt; font-weight: 700; letter-spacing: 0.01em; }
      .form-title { font-size: 10pt; font-weight: 650; margin-top: 0.05rem; }
      .cont-label { font-weight: 600; font-size: 9pt; }
      .instruction {
        margin: 0 0 0.35rem;
        font-size: 8.5pt;
        color: #000;
      }
      h2 {
        margin: 0 0 0.2rem;
        font-size: 9.5pt;
        font-weight: 700;
      }
      .shared-block { margin-bottom: 0.4rem; }
      .members-block { margin-bottom: 0; }
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .shared-table th,
      .shared-table td,
      .members-table th,
      .members-table td {
        border: 1.25px solid #000;
        vertical-align: top;
        padding: 0.12rem 0.18rem;
      }
      .shared-table th {
        width: 1.55in;
        text-align: left;
        font-size: 8.5pt;
        font-weight: 700;
        background: #fff;
      }
      .shared-table-contact {
        margin-top: -1.25px;
      }
      .shared-table-contact th.sub { width: 0.7in; }
      .shared-table td.write {
        height: 0.42in;
      }
      .cell-hint {
        display: block;
        font-size: 6.5pt;
        font-weight: 600;
        color: #444;
        margin-bottom: 0.08rem;
      }
      .members-table thead {
        display: table-header-group;
      }
      .members-table thead th {
        font-size: 7.75pt;
        font-weight: 700;
        text-align: left;
        background: #fff;
        vertical-align: bottom;
        padding: 0.14rem 0.12rem;
      }
      .members-table .subhead {
        display: block;
        font-weight: 600;
        font-size: 7pt;
      }
      .col-num { width: 0.28in; text-align: center !important; }
      .col-name { width: 2.15in; }
      .col-dob { width: 0.95in; }
      .col-rel { width: 0.95in; }
      .col-date { width: 0.95in; }
      .col-joined { width: 0.95in; }
      .person-group {
        page-break-inside: avoid;
        break-inside: avoid;
      }
      .person-main th.col-num {
        font-size: 10pt;
        font-weight: 700;
        text-align: center;
        vertical-align: middle;
      }
      .write-cell {
        height: 0.72in;
      }
      .name-stack {
        display: flex;
        flex-direction: column;
        gap: 0.18rem;
        min-height: 0.62in;
      }
      .name-line {
        display: flex;
        flex-direction: column;
        gap: 0.05rem;
        min-width: 0;
      }
      .mini-label {
        font-size: 6.75pt;
        font-weight: 650;
        color: #000;
        line-height: 1.1;
      }
      .write-line {
        display: block;
        width: 100%;
        border-bottom: 1px solid #000;
        height: 0.26in;
      }
      .write-line.tall { height: 0.32in; }
      .joined-stack {
        display: flex;
        align-items: flex-end;
        gap: 0.12rem;
        min-height: 0.5in;
        padding-top: 0.12rem;
      }
      .joined-stack .write-line { flex: 1 1 auto; }
      .joined-sep { font-size: 9pt; font-weight: 700; padding-bottom: 0.02in; }
      .person-detail .detail-cell {
        height: 0.66in;
        padding: 0;
      }
      .detail-grid {
        display: grid;
        /* Align Address | with Relationship; Notes | with Joined (name+dob | rel+dates | joined). */
        grid-template-columns: 170fr 192fr 162fr;
        gap: 0;
        column-gap: 0;
      }
      .detail-field {
        display: flex;
        flex-direction: column;
        gap: 0.05rem;
        min-width: 0;
        border-left: 1.25px solid #000;
        padding: 0.1rem 0.18rem 0.12rem;
      }
      .detail-field:first-child { border-left: 0; }
      @media screen {
        body { background: #e8e8e8; }
        .sheet {
          box-shadow: 0 1px 4px rgba(0,0,0,0.18);
          margin: 0.6rem auto;
        }
      }
      @media print {
        .toolbar { display: none !important; }
        html, body {
          background: #fff;
          width: 8.5in;
        }
        .sheet {
          box-shadow: none;
          margin: 0;
          width: 8.5in;
          min-height: 11in;
          padding: 0.5in;
          page-break-after: always;
          break-after: page;
        }
        .sheet:last-child {
          page-break-after: auto;
          break-after: auto;
        }
      }
    `;
  }

  function buildBlankFormHtml(options) {
    const opts = options || {};
    const logoSrc = String(opts.logoSrc || 'tjc-logo.png');
    const extraPages = Math.max(0, Math.min(4, Number(opts.extraPages) || 0));
    const pages = [];

    let personNumber = 1;
    pages.push(
      '<section class="sheet">' +
        pageHeader(logoSrc) +
        sharedHouseholdTable() +
        membersTable(personNumber, PEOPLE_PER_FIRST_PAGE) +
      '</section>'
    );
    personNumber += PEOPLE_PER_FIRST_PAGE;

    for (let i = 0; i < extraPages; i++) {
      pages.push(
        '<section class="sheet">' +
          pageHeader(logoSrc, { continuation: true }) +
          membersTable(personNumber, PEOPLE_PER_CONTINUATION) +
        '</section>'
      );
      personNumber += PEOPLE_PER_CONTINUATION;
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
      '<script>(function(){var p=document.getElementById("btnPrintForm");var c=document.getElementById("btnClosePreview");' +
      'function closePreview(){try{if(window.frameElement&&window.parent&&window.parent.MemberInfoPrint&&' +
      'typeof window.parent.MemberInfoPrint.closePrintPreview==="function"){window.parent.MemberInfoPrint.closePrintPreview();return;}}catch(e){}' +
      'try{window.close();}catch(e2){}}' +
      'if(p)p.onclick=function(){window.print();};if(c)c.onclick=closePreview;}());<\/script>' +
      '</body></html>'
    );
  }

  function createMemberInfoPrintApi(env) {
    const host = env || root;
    const openWindow = typeof host.open === 'function' ? host.open.bind(host) : null;
    const schedule = typeof host.setTimeout === 'function'
      ? host.setTimeout.bind(host)
      : function (fn) { fn(); return 0; };
    const BlobCtor = host.Blob || root.Blob;
    const URLApi = host.URL || root.URL;
    const OVERLAY_ID = 'micPrintPreviewOverlay';

    function writeHtmlToDocument(doc, html) {
      doc.open();
      doc.write(html);
      doc.close();
      if (!doc.body || doc.body.childNodes.length === 0) {
        throw new Error('Print preview opened but stayed empty. Reload the page and try again.');
      }
      if (doc.title !== FORM_TITLE && (doc.body.innerHTML || '').indexOf(FORM_TITLE) < 0) {
        throw new Error('Print preview opened but the membership form did not render. Reload the page and try again.');
      }
    }

    function closePrintPreview() {
      const doc = host.document || (root && root.document);
      if (!doc) return;
      const overlay = doc.getElementById(OVERLAY_ID);
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }

    function openInPagePreview(html) {
      const doc = host.document || (root && root.document);
      if (!doc || !doc.body) return null;

      closePrintPreview();

      const overlay = doc.createElement('div');
      overlay.id = OVERLAY_ID;
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', FORM_TITLE);
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:100000;background:rgba(32,32,32,0.55);' +
        'display:flex;flex-direction:column;padding:0.75rem;box-sizing:border-box;';

      const frame = doc.createElement('iframe');
      frame.title = FORM_TITLE;
      frame.setAttribute('aria-label', FORM_TITLE + ' print preview');
      frame.style.cssText =
        'flex:1 1 auto;width:100%;height:100%;border:0;border-radius:0.5rem;' +
        'background:#fff;box-shadow:0 8px 28px rgba(0,0,0,0.35);';

      overlay.appendChild(frame);
      doc.body.appendChild(overlay);

      const frameDoc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
      if (!frameDoc) {
        closePrintPreview();
        throw new Error('Could not create an in-page print preview. Reload the page and try again.');
      }
      writeHtmlToDocument(frameDoc, html);

      try {
        if (frame.contentWindow) frame.contentWindow.focus();
      } catch (focusErr) { /* preview is visible */ }

      return frame.contentWindow || frame;
    }

    function openPopupPreview(html) {
      if (!openWindow) return null;

      // Never use noopener/noreferrer: Chromium can open a blank tab and return null,
      // so document.write never runs and the user is left on about:blank.
      let win = null;
      try {
        win = openWindow('about:blank', '_blank');
      } catch (openErr) {
        win = null;
      }
      if (win) {
        try {
          writeHtmlToDocument(win.document, html);
          try { win.focus(); } catch (focusErr) { /* preview is already open */ }
          return win;
        } catch (err) {
          try { win.close(); } catch (closeErr) { /* ignore */ }
        }
      }

      let objectUrl = '';
      if (typeof BlobCtor === 'function' && URLApi && typeof URLApi.createObjectURL === 'function') {
        try {
          const blob = new BlobCtor([html], { type: 'text/html;charset=utf-8' });
          objectUrl = URLApi.createObjectURL(blob);
        } catch (blobErr) {
          objectUrl = '';
        }
      }
      if (!objectUrl) return null;

      const blobWin = openWindow(objectUrl, '_blank');
      if (!blobWin) {
        try {
          if (typeof URLApi.revokeObjectURL === 'function') URLApi.revokeObjectURL(objectUrl);
        } catch (revokeErr) { /* ignore */ }
        return null;
      }
      try {
        blobWin.addEventListener('unload', function () {
          try {
            if (typeof URLApi.revokeObjectURL === 'function') URLApi.revokeObjectURL(objectUrl);
          } catch (revokeErr) { /* ignore */ }
        });
      } catch (listenErr) {
        schedule(function () {
          try {
            if (typeof URLApi.revokeObjectURL === 'function') URLApi.revokeObjectURL(objectUrl);
          } catch (revokeErr) { /* ignore */ }
        }, 600000);
      }
      try { blobWin.focus(); } catch (focusErr) { /* preview is already open */ }
      return blobWin;
    }

    function openPrintableBlankForm(options) {
      const opts = options || {};
      const html = buildBlankFormHtml(opts);
      if (!html || html.indexOf(FORM_TITLE) < 0 || html.indexOf('sheet-header') < 0) {
        throw new Error('Printable form HTML was empty. Reload the page and try again.');
      }

      // Prefer an in-page iframe preview. Pop-up blockers often open a blank tab
      // and return null, which left users on empty about:blank with no form.
      if (!opts.forcePopup) {
        try {
          const inPage = openInPagePreview(html);
          if (inPage) return inPage;
        } catch (inPageErr) {
          if (opts.preferInPageOnly) throw inPageErr;
          // Fall through to pop-up paths.
        }
      }

      const popup = openPopupPreview(html);
      if (popup) return popup;

      throw new Error(
        'Could not open the print preview. If a blank tab appeared, close it, allow pop-ups for this site, and try again—or reload the page.'
      );
    }

    return {
      CHURCH_NAME,
      FORM_TITLE,
      RETURN_INSTRUCTION,
      PEOPLE_PER_FIRST_PAGE,
      PEOPLE_PER_CONTINUATION,
      buildBlankFormHtml,
      openPrintableBlankForm,
      closePrintPreview,
      createMemberInfoPrintApi
    };
  }

  const api = createMemberInfoPrintApi(root);

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MemberInfoPrint = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
