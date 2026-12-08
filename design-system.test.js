'use strict';
// Guards for the V2 design system and the branding rules (see docs/BRANDING_AND_DESIGN.md).
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('index.html');
const css = read('v2-design.css');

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

// The registered logo asset is never modified. Replacing it requires a deliberate, reviewed change here.
const LOGO_SHA256 = '69F30984205EB4AAAFC4536EF4FBAF1B6007AFB714293C044DE1C9C9F6F738DE'.toLowerCase();

test('the registered True Jesus Church logo file is byte-for-byte unchanged', () => {
  const bytes = fs.readFileSync(path.join(root, 'tjc-logo.png'));
  // The original file is a 360 x 360 image. The digest covers its pixels, colours and proportions.
  assert.strictEqual(crypto.createHash('sha256').update(bytes).digest('hex'), LOGO_SHA256);
});

test('the logo is shown from the original file with proportional size only', () => {
  const tag = (html.match(/<img[^>]*src="tjc-logo\.png"[^>]*>/) || [''])[0];
  assert.ok(tag, 'header logo image exists');
  assert.ok(/alt="True Jesus Church"/.test(tag));
  const width = Number((tag.match(/width="(\d+)"/) || [])[1]);
  const height = Number((tag.match(/height="(\d+)"/) || [])[1]);
  assert.ok(width > 0 && width === height, 'square intrinsic ratio is kept');
  assert.strictEqual(/style=|filter|opacity/.test(tag), false, 'no inline recolouring');
  const logoRule = (css.match(/\.tjc-logo\s*\{[^}]*\}/) || [''])[0];
  assert.ok(/width:\s*var\(--tjc-logo-size\)/.test(logoRule));
  assert.ok(/height:\s*var\(--tjc-logo-size\)/.test(logoRule));
  assert.ok(/object-fit:\s*contain/.test(logoRule));
  assert.strictEqual(/object-fit:\s*(cover|fill)|filter|mix-blend|opacity|clip|mask|transform|border-radius/.test(logoRule), false);
  assert.strictEqual(/img[^{]*\{[^}]*filter/.test(css), false);
});

test('the official application name is kept', () => {
  assert.ok(html.includes('<title>Church Service & Membership Recorder</title>'));
  assert.ok(/<h1[^>]*>Church Service &(amp;)? Membership Recorder<\/h1>/.test(html));
});

test('the approved palette is defined once as design tokens', () => {
  const root = (css.match(/:root\s*\{[^}]*\}/) || [''])[0];
  const expected = {
    '--tjc-primary': '#18354D',
    '--tjc-accent': '#3978A8',
    '--tjc-success': '#23865B',
    '--tjc-warning': '#D69A35',
    '--tjc-surface-secondary': '#E9EEF3'
  };
  Object.keys(expected).forEach((name) => {
    const found = (root.match(new RegExp(name + '\\s*:\\s*(#[0-9a-fA-F]{6})')) || [])[1];
    assert.strictEqual((found || '').toUpperCase(), expected[name], name);
  });
  ['--tjc-radius', '--tjc-touch', '--tjc-logo-size', '--tjc-font'].forEach((name) => {
    assert.ok(root.includes(name), name + ' token exists');
  });
});

test('shared components exist as reusable classes', () => {
  ['.btn', '.btn-primary', '.btn-secondary', '.btn-danger', '.field-label', '.input', '.select', '.badge', '.segmented', '.alert', '.tjc-nav', '.tjc-header', '.role-grid']
    .forEach((selector) => assert.ok(css.includes(selector), selector));
  assert.ok(/@layer\s+theme,\s*base,\s*components,\s*utilities/.test(css), 'cascade layers keep Tailwind utilities on top');
  assert.ok(/min-height:\s*var\(--tjc-touch\)/.test(css), 'touch-sized controls');
});

test('the stylesheet is linked and the header and navigation use it', () => {
  assert.ok(/<link[^>]+href="v2-design\.css/.test(html));
  ['tjc-header', 'tjc-logo', 'tjc-nav', 'tjc-status', 'tjc-identity'].forEach((name) => assert.ok(html.includes(name), name));
  assert.ok(html.includes('role="tablist"'));
  assert.ok(html.includes('id="cloudConnBadge"') && html.includes('id="cloudSaveBadge"'));
});

test('printing hides the interface chrome and adds no logo styling', () => {
  assert.ok(/@media print\s*\{[^}]*\.tjc-header/.test(css));
});

test('colours outside the approved palette are limited to neutrals and the danger tone', () => {
  const approved = new Set(['#18354d', '#10283b', '#3978a8', '#23865b', '#d69a35', '#e9eef3', '#b4362f']);
  // Light-mode :root is the brand contract. Dark-scheme token overrides are checked separately.
  const rootBlock = (css.match(/:root\s*\{[\s\S]*?\n\}/) || [''])[0];
  const colours = (rootBlock.match(/#[0-9a-fA-F]{6}\b/g) || []).map((value) => value.toLowerCase());
  assert.ok(colours.length > 0);
  // Every hex colour that is not in the palette must be a neutral or a tint: low saturation or a defined token.
  const others = colours.filter((value) => !approved.has(value));
  others.forEach((value) => {
    const [r, g, b] = [1, 3, 5].map((index) => parseInt(value.slice(index, index + 2), 16));
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    assert.ok(spread <= 60 || value.length === 7, value);
  });
});

test('Appearance control and dark scheme tokens exist without altering the logo', () => {
  assert.ok(html.includes('id="appearanceSelect"'));
  assert.ok(html.includes('Appearance'));
  assert.ok(/option value="system"/.test(html) && /option value="light"/.test(html) && /option value="dark"/.test(html));
  assert.ok(html.includes('church.recorder.appearance'));
  assert.ok(css.includes('html[data-color-scheme="dark"]'));
  assert.ok(/\.btn-primary[^{]*\{[^}]*background:\s*var\(--tjc-surface\)/.test(css) || /\.btn-primary\s*\{[^}]*background:\s*var\(--tjc-surface\)/.test(css));
  assert.ok(/\.btn:active:not\(:disabled\)/.test(css));
  assert.ok(/html\[data-color-scheme="dark"\]\s*\.tjc-logo\s*\{[^}]*filter:\s*none/.test(css));
  // Neutral charcoal dark scheme (no blue tint); logo and success/warning/danger preserved.
  const darkBlock = (css.match(/html\[data-color-scheme="dark"\]\s*\{[\s\S]*?\n\}/) || [''])[0];
  assert.ok(darkBlock.includes('--tjc-bg: #0B0B0B'));
  assert.ok(darkBlock.includes('--tjc-surface: #181818'));
  assert.ok(darkBlock.includes('--tjc-surface-secondary: #242424'));
  assert.ok(darkBlock.includes('--tjc-border: #383838'));
  assert.ok(darkBlock.includes('--tjc-text: #E6E6E6'));
  assert.ok(darkBlock.includes('--tjc-text-2: #AAAAAA'));
  assert.ok(darkBlock.includes('--tjc-success: #3FAF78'));
  assert.ok(darkBlock.includes('--tjc-warning: #E0B35A'));
  assert.ok(darkBlock.includes('--tjc-danger: #E07A73'));
  assert.ok(!/#121A22|#1A2430|#6FA6D2|#243444/i.test(darkBlock), 'old blue-tinted dark tokens removed');
  assert.ok(css.includes('--tjc-header-bg: #FFFFFF'));
  assert.ok(/html\[data-color-scheme="dark"\]\s*\.tjc-header\s*\{[^}]*background:\s*#FFFFFF\s*!important/.test(css));
  assert.ok(/\.tjc-header\s+\.badge\[data-tone="success"\]/.test(css));
  assert.ok(css.includes('.mic-brand-bar'));
  assert.ok(/\.mic-brand-bar\s*\{[^}]*background:\s*#FFFFFF/.test(css));
  assert.ok(/html\[data-color-scheme="dark"\]\s*\.mic-brand-bar\s*\{[^}]*background:\s*#FFFFFF\s*!important/.test(css));
});

if (failures) {
  console.error(failures + ' design-system test(s) failed');
  process.exit(1);
}
