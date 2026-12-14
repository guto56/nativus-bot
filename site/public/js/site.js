import { mountFilm } from './film.js';
import { mountHeader } from './header.js';

// O número do WhatsApp do robô, só dígitos com o 55 (ex.: 5513999990000). Vazio: os botões levam a "Como pedir".
const WHATSAPP = '';
// O vídeo do topo, quando chegar (convertido com video-rolagem.sh). Vazio: as duas fotos se trocam com a rolagem.
const VIDEO = { src: '', srcM: '' };

const clamp01 = v => Math.min(1, Math.max(0, v));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wa = msg => 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(msg);

document.getElementById('ano').textContent = String(new Date().getFullYear());

if (WHATSAPP) {
  const abrir = (a, msg) => { a.href = wa(msg); a.target = '_blank'; a.rel = 'noopener'; };
  document.querySelectorAll('a[data-wa]').forEach(a => abrir(a, a.dataset.wa));
  document.querySelectorAll('.dish').forEach(d => {
    const a = d.querySelector('[data-order]');
    if (a) abrir(a, `Olá, Maré Mansa! Quero pedir ${d.dataset.name}, por R$ ${d.dataset.price}.`);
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

// o topo: a câmera recua do pargo até o balcão. p (0→1) vem da rolagem da trilha.
const track = document.getElementById('topo');
const heroText = document.getElementById('hero-text');
const beats = [...document.querySelectorAll('.beat')];
const shotA = document.querySelector('.shot--a');
const shotB = document.querySelector('.shot--b');
const show = (el, o) => { el.style.opacity = String(o); el.style.visibility = o > 0.02 ? 'visible' : 'hidden'; };

function textos(p) {
  show(heroText, clamp01(1 - (p - 0.10) / 0.10));
  beats.forEach(b => {
    const a = +b.dataset.from, z = +b.dataset.to;
    show(b, clamp01(Math.min((p - a) / 0.05, (z - p) / 0.05)));
  });
}

// sem vídeo: o quadro A recua (escala 1.18 → 1) e se dissolve no quadro B entre 50% e 64% da trilha
function fotos(p) {
  const recuo = clamp01(p / 0.6);
  const troca = clamp01((p - 0.50) / 0.14);
  if (!reduced) {
    shotA.style.transform = `scale(${1.18 - 0.18 * recuo})`;
    shotB.style.transform = `scale(${1.06 - 0.06 * troca})`;
  }
  shotA.style.opacity = String(1 - troca);
  shotB.style.opacity = String(troca);
}

if (VIDEO.src) {
  const video = document.getElementById('film-topo');
  video.dataset.src = VIDEO.src;
  video.dataset.srcM = VIDEO.srcM || VIDEO.src;
  document.documentElement.classList.add('has-film');
  mountFilm({ track, video, near: '200% 0px', onP: textos }).start();
} else {
  let pedido = false;
  const medir = () => {
    pedido = false;
    const r = track.getBoundingClientRect();
    const p = clamp01(-r.top / Math.max(1, track.offsetHeight - innerHeight));
    fotos(p); textos(p);
  };
  const agendar = () => { if (!pedido) { pedido = true; requestAnimationFrame(medir); } };
  addEventListener('scroll', agendar, { passive: true });
  addEventListener('resize', agendar);
  medir();
}
