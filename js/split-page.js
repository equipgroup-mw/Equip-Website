/* split-page.js
   Behaviour for the generated "split window" pages (Data Division items,
   podcasts, webinars, opportunities). These pages have no hero, so:
     - the header uses the navy logo and navy links (CSS in build.mjs), and
     - the header slides away as soon as the visitor scrolls down, and comes
       back when they return to the top. It stays put while a menu is open. */

const BLUE_LOGO = 'assets/logos/equip-main-logo(blue).png';

function addBlueLogo() {
  const light = document.querySelector('.site-header .brand-logo-light');
  if (!light || document.querySelector('.site-header .brand-logo-dark')) return;
  const dark = document.createElement('img');
  dark.className = 'brand-logo-dark';
  dark.alt = light.alt || 'Equip Group';
  dark.src = (window.ROOT || document.documentElement.dataset.root || '') + BLUE_LOGO;
  light.insertAdjacentElement('afterend', dark);
}

function wireHideOnScroll() {
  let ticking = false;
  function update() {
    ticking = false;
    const header = document.getElementById('siteHeader');
    if (!header) return;
    const menuOpen = document.body.classList.contains('nav-open') ||
                     document.body.classList.contains('services-menu-open');
    header.classList.toggle('is-hidden', window.scrollY > 8 && !menuOpen);
  }
  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
  update();
}

document.addEventListener('partials:ready', () => { addBlueLogo(); wireHideOnScroll(); });
