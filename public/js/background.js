// background.js: injects the Direct Drive background pattern as the first child of <body>.
// Used on the login page only. Decorative: aria-hidden, no focusable elements, fixed behind content.
// Pattern supplied by the site owner (direct-drive-background-classic.html); classes/ids prefixed dd-.

(function () {
  'use strict';

  const BACKGROUND_HTML = `<svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1672 941"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <symbol id="dd-whatsapp" viewBox="0 0 24 24">
          <path
            fill="currentColor"
            d="M20.52 3.449A11.807 11.807 0 0 0 12.04 0C5.484 0 .143 5.341.137 11.898c0 2.096.547 4.142 1.588 5.945L.04 24l6.304-1.654a11.882 11.882 0 0 0 5.69 1.448h.006c6.557 0 11.898-5.341 11.904-11.904a11.821 11.821 0 0 0-3.424-8.441ZM12.04 21.785h-.005a9.868 9.868 0 0 1-5.031-1.378l-.361-.214-3.741.981.998-3.648-.235-.374a9.86 9.86 0 0 1-1.512-5.254c.006-5.45 4.437-9.881 9.893-9.881a9.825 9.825 0 0 1 7.001 2.905 9.825 9.825 0 0 1 2.894 7.001c-.006 5.444-4.437 9.875-9.901 9.875Zm5.427-7.394c-.297-.149-1.758-.868-2.031-.968-.273-.099-.471-.149-.669.149-.198.298-.768.968-.941 1.167-.174.198-.347.223-.644.074-.297-.149-1.255-.462-2.391-1.475-.884-.788-1.481-1.761-1.655-2.059-.173-.298-.018-.459.131-.607.134-.133.297-.347.446-.521.149-.174.198-.298.297-.497.099-.198.05-.372-.025-.521-.074-.149-.669-1.613-.916-2.209-.242-.58-.487-.501-.669-.51l-.57-.01c-.198 0-.52.075-.792.373-.273.298-1.04 1.018-1.04 2.481 0 1.464 1.065 2.878 1.214 3.077.148.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.693.626.711.226 1.358.194 1.87.118.57-.085 1.758-.72 2.006-1.414.248-.695.248-1.291.173-1.415-.074-.124-.272-.198-.569-.347Z"
          />
        </symbol>

        <symbol id="dd-chat" viewBox="0 0 64 60">
          <path
            class="dd-stroke"
            d="M13 7h37a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8H25L14 56l-1-9a8 8 0 0 1-8-8V15a8 8 0 0 1 8-8Z"
          />
          <g fill="currentColor">
            <circle cx="20" cy="27" r="2.6" />
            <circle cx="32" cy="27" r="2.6" />
            <circle cx="44" cy="27" r="2.6" />
          </g>
        </symbol>

        <symbol id="dd-sms" viewBox="0 0 64 60">
          <path
            class="dd-stroke"
            d="M13 7h37a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8H25L14 56l-1-9a8 8 0 0 1-8-8V15a8 8 0 0 1 8-8Z"
          />
          <text
            x="32"
            y="33"
            text-anchor="middle"
            fill="currentColor"
            font-family="Arial, sans-serif"
            font-size="18"
            font-weight="700"
          >SMS</text>
        </symbol>

        <symbol id="dd-books-mark" viewBox="0 0 60 62">
          <g class="dd-stroke">
            <path d="M8 5h32c16 0 16 23 0 23H8Z" />
            <path d="M8 32h32c16 0 16 23 0 23H8Z" />
            <circle cx="23" cy="16.5" r="4" />
            <circle cx="38" cy="43.5" r="4" />
          </g>
        </symbol>

        <symbol id="dd-books" viewBox="0 0 145 62">
          <use href="#dd-books-mark" width="58" height="60" />
          <text class="dd-label" x="66" y="27">Zoho</text>
          <text class="dd-label" x="66" y="47">Books</text>
        </symbol>

        <symbol id="dd-crm-mark" viewBox="0 0 68 56">
          <g class="dd-stroke">
            <path d="M31 12 26 8C16 1 4 8 4 20c0 7 4 11 10 15l10 7c7 5 15 3 19-2" />
            <path d="m24 20 14 10c7 5 16 1 16-7 0-4-2-7-6-10l-8-6" />
            <path d="m37 40 5 4c10 7 22 0 22-12 0-7-4-11-10-15L44 10c-7-5-15-3-19 2" />
            <path d="M44 32 30 22c-7-5-16-1-16 7 0 4 2 7 6 10l8 6" />
          </g>
        </symbol>

        <symbol id="dd-crm" viewBox="0 0 145 60">
          <use href="#dd-crm-mark" y="3" width="65" height="52" />
          <text class="dd-label" x="73" y="26">Zoho</text>
          <text class="dd-label" x="73" y="47">CRM</text>
        </symbol>

        <g id="dd-wa">
          <use href="#dd-whatsapp" x="-26" y="-26" width="52" height="52" />
        </g>

        <g id="dd-bubble">
          <use href="#dd-chat" x="-30" y="-28" width="60" height="56" />
        </g>

        <g id="dd-message">
          <use href="#dd-sms" x="-30" y="-28" width="60" height="56" />
        </g>

        <g id="dd-book">
          <use href="#dd-books-mark" x="-26" y="-27" width="52" height="54" />
        </g>

        <g id="dd-book-label">
          <use href="#dd-books" x="-62" y="-27" width="124" height="54" />
        </g>

        <g id="dd-link">
          <use href="#dd-crm-mark" x="-29" y="-24" width="58" height="48" />
        </g>

        <g id="dd-crm-label">
          <use href="#dd-crm" x="-61" y="-25" width="122" height="50" />
        </g>
      </defs>

      <g class="dd-icons">
        <use class="dd-accent" href="#dd-wa" transform="translate(85 70)" />
        <use href="#dd-bubble" transform="translate(336 58) rotate(-14)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(596 52) scale(.82)" />
        <use href="#dd-bubble" transform="translate(851 54) rotate(-5) scale(.95)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1159 52) scale(.83)" />
        <use href="#dd-bubble" transform="translate(1367 51) rotate(-13)" />
        <use href="#dd-bubble" transform="translate(1590 62) rotate(-11)" />

        <use href="#dd-message" transform="translate(207 125) rotate(-17)" />
        <use href="#dd-book-label" transform="translate(497 129) rotate(13)" />
        <use href="#dd-message" transform="translate(731 132) rotate(-17)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(999 130) scale(.96)" />
        <use href="#dd-bubble" transform="translate(1238 145) rotate(-17) scale(.8)" />
        <use href="#dd-book-label" transform="translate(1505 136) rotate(18)" />

        <use href="#dd-bubble" transform="translate(70 215) rotate(-17)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(331 214) scale(.95)" />
        <use href="#dd-bubble" transform="translate(594 234) rotate(-15)" />
        <use href="#dd-book" transform="translate(876 213) rotate(-17)" />
        <use href="#dd-message" transform="translate(1118 182) rotate(17)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1351 202)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1618 229) scale(.72)" />

        <use class="dd-accent" href="#dd-wa" transform="translate(189 269) scale(.73)" />
        <use href="#dd-link" transform="translate(437 292) rotate(-10)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(726 312) scale(1.18)" />
        <use href="#dd-bubble" transform="translate(1015 283) rotate(-17)" />
        <use href="#dd-book-label" transform="translate(1209 292)" />
        <use href="#dd-message" transform="translate(1454 290) rotate(-16)" />

        <use href="#dd-crm-label" transform="translate(104 365) rotate(-17)" />
        <use href="#dd-bubble" transform="translate(284 351) rotate(17) scale(.88)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(572 385) scale(.86)" />
        <use href="#dd-bubble" transform="translate(886 370) rotate(-12) scale(1.06)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1101 399) scale(.96)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1323 389) scale(.85)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1564 356)" />

        <use href="#dd-bubble" transform="translate(207 469) rotate(-19)" />
        <use href="#dd-book" transform="translate(390 450) rotate(-18)" />
        <use href="#dd-crm-label" transform="translate(717 460) rotate(-2) scale(.93)" />
        <use href="#dd-book" transform="translate(978 475) rotate(7)" />
        <use href="#dd-bubble" transform="translate(1238 486) rotate(-18)" />
        <use href="#dd-link" transform="translate(1426 459)" />
        <use href="#dd-bubble" transform="translate(1599 469) rotate(21)" />

        <use class="dd-accent" href="#dd-wa" transform="translate(58 533) scale(.7)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(281 565) scale(.95)" />
        <use href="#dd-bubble" transform="translate(524 511) rotate(9) scale(.93)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(843 549) scale(.95)" />
        <use href="#dd-message" transform="translate(1103 552) rotate(-17)" />
        <use href="#dd-message" transform="translate(1483 548) rotate(-20) scale(.9)" />

        <use href="#dd-message" transform="translate(130 631) rotate(20) scale(.88)" />
        <use href="#dd-bubble" transform="translate(418 618) rotate(-21) scale(.95)" />
        <use href="#dd-book-label" transform="translate(660 619) rotate(-16)" />
        <use href="#dd-link" transform="translate(970 642) rotate(-8)" />
        <use href="#dd-book-label" transform="translate(1347 597) rotate(8)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1605 611) scale(.97)" />

        <use href="#dd-bubble" transform="translate(59 734) rotate(-12) scale(.9)" />
        <use href="#dd-crm-label" transform="translate(291 715) rotate(17)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(546 712) scale(.95)" />
        <use href="#dd-bubble" transform="translate(789 687) rotate(-22)" />
        <use href="#dd-message" transform="translate(1024 750) rotate(20)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1157 670) scale(.83)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1274 735) scale(.85)" />
        <use href="#dd-bubble" transform="translate(1441 703) rotate(9) scale(.88)" />
        <use href="#dd-crm-label" transform="translate(1576 746) rotate(-20) scale(.96)" />

        <use class="dd-accent" href="#dd-wa" transform="translate(119 826) scale(.97)" />
        <use href="#dd-book" transform="translate(415 793) rotate(-17)" />
        <use href="#dd-bubble" transform="translate(663 798) rotate(-13)" />
        <use href="#dd-book" transform="translate(876 792) rotate(-17)" />
        <use href="#dd-book-label" transform="translate(1179 844) rotate(21)" />
        <use href="#dd-bubble" transform="translate(1370 828) rotate(-18)" />

        <use href="#dd-bubble" transform="translate(277 864) rotate(-20)" />
        <use href="#dd-message" transform="translate(528 876) rotate(-20) scale(.93)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(768 873) scale(.9)" />
        <use href="#dd-bubble" transform="translate(993 882) rotate(-10) scale(.95)" />
        <use class="dd-accent" href="#dd-wa" transform="translate(1487 877) scale(.84)" />
        <use href="#dd-bubble" transform="translate(1607 863) rotate(20) scale(.92)" />
      </g>
    </svg>`;

  if (document.querySelector('.background')) return;
  const bg = document.createElement('div');
  bg.className = 'background';
  bg.setAttribute('aria-hidden', 'true');
  bg.innerHTML = BACKGROUND_HTML;
  document.body.insertBefore(bg, document.body.firstChild);

  // Gentle floating: wrap each icon in its own <g> so its position, rotation and scale stay intact.
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const random = (min, max) => Math.random() * (max - min) + min;

  bg.querySelectorAll('.dd-icons > use').forEach((icon) => {
    const wrapper = document.createElementNS(svgNamespace, 'g');
    wrapper.classList.add('dd-float');

    const duration = random(14, 26);
    wrapper.style.setProperty('--duration', duration.toFixed(2) + 's');
    wrapper.style.setProperty('--delay', -random(0, duration).toFixed(2) + 's');
    for (let point = 1; point <= 3; point++) {
      wrapper.style.setProperty('--x' + point, random(-18, 18).toFixed(2) + 'px');
      wrapper.style.setProperty('--y' + point, random(-16, 16).toFixed(2) + 'px');
    }

    icon.parentNode.insertBefore(wrapper, icon);
    wrapper.appendChild(icon);
  });
})();
