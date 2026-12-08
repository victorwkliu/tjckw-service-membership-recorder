/**
 * Shared public app configuration (not credentials).
 * Canonical live URL is the church-branded Firebase Hosting site.
 * The older GitHub Pages address remains available until Hosting is verified; do not redirect or delete it from here.
 */
(function (root) {
  'use strict';

  const api = {
    CANONICAL_LIVE_APP_URL: 'https://tjckw-service-membership-recorder.web.app/',
    // Legacy Pages URL kept for rollback / coexistence notes only — invitations use CANONICAL_LIVE_APP_URL.
    LEGACY_PAGES_APP_URL: 'https://victorwkliu.github.io/tjckw-service-membership-recorder/'
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AppConfig = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
