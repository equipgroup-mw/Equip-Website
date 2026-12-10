/* detail-page.js
   Small client-side helpers shared by the statically generated detail pages
   (case studies, articles, podcast series, webinars, opportunities).
   The content itself is already in the HTML; this only adds behaviour. */

const ROOT = document.documentElement.dataset.root || '';

/* "Trusted by the Best" logo marquee (same behaviour the pages had inline). */
export async function initLogoMarquee() {
  const logoWrapper = document.querySelector('[data-logos]');
  if (!logoWrapper) return;
  try {
    const { LogoMarquee } = await import('./logo-marquee.js');
    const res = await fetch(ROOT + 'data/logos.json');
    const { logos } = await res.json();
    const marqueeEl = logoWrapper.querySelector('.logo-marquee') || (() => {
      logoWrapper.innerHTML = `
        <div class="logo-marquee" role="region" aria-label="Trusted partners" tabindex="0"></div>
        <button class="marquee-arrow marquee-arrow--prev" aria-label="Previous partner">
          <svg viewBox="0 0 24 24" fill="none"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="1.5"/></svg>
        </button>
        <button class="marquee-arrow marquee-arrow--next" aria-label="Next partner">
          <svg viewBox="0 0 24 24" fill="none"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="1.5"/></svg>
        </button>
      `;
      return logoWrapper.querySelector('.logo-marquee');
    })();
    marqueeEl.innerHTML = logos.map(l => `
      <div class="logo-item" style="flex:0 0 auto;">
        <img src="${ROOT}${l.image}" alt="${l.name}"
             onerror="this.style.display='none'; this.nextElementSibling.style.display='block'">
        <span style="display:none; font-weight:600; color:var(--navy); font-size:.85rem;">${l.name}</span>
      </div>
    `).join('');
    new LogoMarquee(logoWrapper, { speed: 26, gap: 96 });
  } catch (err) {
    console.warn('[detail-page] logo marquee unavailable', err);
  }
}

/* Malawi calendar day (Africa/Blantyre is UTC+2 year-round, no DST). */
function malawiToday() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Blantyre', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch (e) {
    return new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

/* A generated page is frozen at build time, but a webinar flips from
   "upcoming" to "past" (and an opportunity from open to closed) as days go by.
   The page contains both versions; this shows the right one for today.
   [data-event-date] wraps webinar blocks, [data-deadline] opportunity blocks;
   children carry data-when="upcoming|past" or data-when="open|closed". */
export function initStatusToggles() {
  const today = malawiToday();
  document.querySelectorAll('[data-event-date]').forEach(el => {
    const state = el.getAttribute('data-event-date') >= today ? 'upcoming' : 'past';
    el.querySelectorAll('[data-when]').forEach(n => { n.hidden = n.getAttribute('data-when') !== state; });
  });
  document.querySelectorAll('[data-deadline]').forEach(el => {
    const state = el.getAttribute('data-deadline') < today ? 'closed' : 'open';
    el.querySelectorAll('[data-when]').forEach(n => { n.hidden = n.getAttribute('data-when') !== state; });
  });
}
