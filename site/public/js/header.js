/* The header leaves the screen once the page is rolled (a clean screen) and one round button stays in the corner.
   The button brings the header back (on a phone it opens the menu at once); rolling on, Esc, or the button again
   send it away. At the very top of the page the header is always there. */
export function mountHeader({ away = 80 } = {}) {
  const html = document.documentElement, nav = document.querySelector('.nav');
  if (!nav) return () => {};
  const toggle = nav.querySelector('.nav__toggle');
  const phone = () => !window.matchMedia('(min-width: 1024px)').matches;
  const bars = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 5h14M2 13h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const cross = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4L4 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const fab = document.createElement('button');
  fab.type = 'button'; fab.className = 'nav-fab'; fab.setAttribute('aria-label', 'Mostrar o menu'); fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = bars;
  document.body.append(fab);
  let peekAt = 0;
  // while the button is not shown it is out of the Tab order too (a keyboard stop on an invisible button behind the header)
  const sync = () => { fab.inert = !html.classList.contains('nav-away') || html.classList.contains('nav-sheet'); };
  const peek = on => {
    html.classList.toggle('nav-peek', on);
    fab.setAttribute('aria-expanded', String(on));
    fab.setAttribute('aria-label', on ? 'Esconder o menu' : 'Mostrar o menu');
    fab.innerHTML = on ? cross : bars;
    peekAt = window.scrollY;
  };
  const update = () => {
    const isAway = window.scrollY > away;
    html.classList.toggle('nav-away', isAway);
    sync();
    if (!isAway && html.classList.contains('nav-peek')) peek(false);
    // rolled on a good way after opening it: it goes again (unless the phone's menu sheet is open)
    if (html.classList.contains('nav-peek') && !nav.classList.contains('is-open') && Math.abs(window.scrollY - peekAt) > 220) peek(false);
  };
  fab.addEventListener('click', () => {
    const on = !html.classList.contains('nav-peek');
    peek(on);
    if (phone() && toggle) {
      const open = nav.classList.contains('is-open');
      if (on !== open) toggle.click();
    }
  });
  // the phone's sheet closed (its own button, a link, Esc): the header goes too
  const mo = new MutationObserver(() => {
    html.classList.toggle('nav-sheet', nav.classList.contains('is-open'));
    sync();
    if (!nav.classList.contains('is-open') && phone() && html.classList.contains('nav-peek')) peek(false);
  });
  mo.observe(nav, { attributes: true, attributeFilter: ['class'] });
  const onNav = e => { if (e.target.closest('a[href^="#"]') && !phone()) peek(false); };
  const onKey = e => { if (e.key === 'Escape' && html.classList.contains('nav-peek')) { peek(false); fab.focus(); } };
  nav.addEventListener('click', onNav);
  document.addEventListener('keydown', onKey);
  window.addEventListener('scroll', update, { passive: true });
  update();
  // for frameworks: take everything away again (React StrictMode mounts twice in development)
  return () => {
    mo.disconnect(); nav.removeEventListener('click', onNav); document.removeEventListener('keydown', onKey);
    window.removeEventListener('scroll', update); fab.remove();
    html.classList.remove('nav-away', 'nav-peek', 'nav-sheet');
  };
}
