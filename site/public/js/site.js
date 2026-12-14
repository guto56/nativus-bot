import { mountHeader } from './header.js';

// O número do WhatsApp do robô, só dígitos com o 55 (ex.: 5569999990000). Vazio: os itens de WhatsApp ficam escondidos.
const WHATSAPP = '';

document.getElementById('ano').textContent = String(new Date().getFullYear());

if (WHATSAPP) {
  document.querySelectorAll('.wa-only').forEach(el => { el.hidden = false; });
  document.querySelectorAll('a[data-wa]').forEach(a => {
    a.href = 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(a.dataset.wa);
    a.target = '_blank'; a.rel = 'noopener';
  });
}

// menu do celular
const nav = document.querySelector('.nav');
const toggle = nav.querySelector('.nav__toggle');
toggle.addEventListener('click', () => {
  const open = !nav.classList.contains('is-open');
  nav.classList.toggle('is-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  document.body.style.overflow = open ? 'hidden' : '';
});
nav.addEventListener('click', e => { if (e.target.closest('.nav__links a') && nav.classList.contains('is-open')) toggle.click(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('is-open')) { toggle.click(); toggle.focus(); } });
mountHeader();
