/* Picks the WebExtension namespace: `browser` in Safari/Firefox, `chrome` in Chromium.
   Both return promises for the APIs Sleeping Tabs uses under Manifest V3. */
(function (root) {
  'use strict';
  const hasBrowser = typeof root.browser !== 'undefined' && root.browser && root.browser.runtime;
  root.ext = hasBrowser ? root.browser : root.chrome;
})(typeof globalThis !== 'undefined' ? globalThis : this);
