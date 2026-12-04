// background.js: injects the decorative page background as the first child of <body>.
// The pattern itself is supplied by the site owner: paste it into BACKGROUND_HTML below.
// Keep it decorative only: no links, buttons or other focusable elements.

(function () {
  'use strict';

  const BACKGROUND_HTML = ''; // <- paste your background HTML here

  if (document.querySelector('.background')) return;
  const bg = document.createElement('div');
  bg.className = 'background';
  bg.setAttribute('aria-hidden', 'true');
  bg.innerHTML = BACKGROUND_HTML;
  document.body.insertBefore(bg, document.body.firstChild);
})();
