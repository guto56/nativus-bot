/*
  film.js — a video bound to the scroll (Scroll Cinema).
  The track is tall (400–620vh); its first child, the stage, is sticky and one screen tall; the video fills the stage.
  p (0→1) comes from how far the track has scrolled; video.currentTime = p × duration. The same p drives everything
  else on the stage (titles, counters, colours): pass onP.

  The file must have every frame as a keyframe (scripts/video-rolagem.sh), or seeking stutters.

  pickSrc(video)                       data-src (16:9) or data-src-m (portrait), by the screen
  loadFilm(video, url, onProgress)     fetches the whole file with byte progress (for a loader), then plays from a blob
  bindFilm({ track, video, onP, onReady, lead, tail, map })
                                       lead/tail: px at the start/end of the track that do not move the film (while the
                                       stage is being revealed, or while the next section slides over it); map: p → time
  mountFilm({ track, video, onP, onProgress, near = '120% 0px', lead, tail, map })
                                       pickSrc + bindFilm + loadFilm when the track comes near; returns the binding
  Both return { destroy() } for frameworks: call it when the component unmounts.
*/
const clamp01 = v => Math.min(1, Math.max(0, v));

export const isPortraitPhone = () => matchMedia('(max-width: 1023px) and (orientation: portrait)').matches;

export function pickSrc(video) {
  return isPortraitPhone() && video.dataset.srcM ? video.dataset.srcM : video.dataset.src;
}

export async function loadFilm(video, url, onProgress = () => {}) {
  try {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error('fetch ' + res.status);
    const total = Number(res.headers.get('Content-Length')) || 0;
    const reader = res.body.getReader();
    const parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (total) onProgress(got / total);
    }
    video.src = URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
  } catch (e) {
    video.src = url;                 // a server without CORS or streaming: plain src still works
  }
  onProgress(1);
  video.load();
}

export function bindFilm({ track, video, onP = () => {}, onReady, lead = () => 0, tail = () => 0, map = p => p }) {
  let duration = 0, ready = false, target = 0, ticking = false;
  // read the state now: on a local server loadedmetadata can fire before this listener exists
  if (video.readyState >= 1 && video.duration) duration = video.duration;
  function apply() {
    ticking = false;
    if (duration && ready) {
      const t = Math.min(duration - 0.001, map(target) * duration);
      if (Math.abs(video.currentTime - t) > 0.0005) video.currentTime = t;
    }
    onP(target);
  }
  function onScroll() {
    const rect = track.getBoundingClientRect();
    const L = lead(), T = tail();
    const scrollable = track.offsetHeight - window.innerHeight - L - T;
    target = clamp01(scrollable > 0 ? (-rect.top - L) / scrollable : 0);
    // embedded previews give no requestAnimationFrame while hidden: apply at once
    if (document.hidden) apply();
    else if (!ticking) { ticking = true; requestAnimationFrame(apply); }
  }
  function markReady() {
    if (ready) return;
    if (!duration && video.duration) duration = video.duration;
    ready = true;
    video.classList.add('is-ready');
    if (onReady) onReady();
    apply();
  }
  const onMeta = () => { duration = video.duration; };
  const onData = () => { if (video.readyState >= 3) markReady(); };
  video.addEventListener('loadedmetadata', onMeta);
  video.addEventListener('canplaythrough', markReady);
  video.addEventListener('loadeddata', onData);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();
  const destroy = () => {
    video.removeEventListener('loadedmetadata', onMeta); video.removeEventListener('canplaythrough', markReady); video.removeEventListener('loadeddata', onData);
    window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll);
  };
  return { onScroll, markReady, isReady: () => ready, destroy };
}

export function mountFilm({ track, video, onP, onReady, onProgress, near = '120% 0px', lead, tail, map, fallbackMs = 8000 }) {
  const film = bindFilm({ track, video, onP, onReady, lead, tail, map });
  let started = false, timer = 0, io = null;
  const go = () => {
    if (started) return; started = true;
    loadFilm(video, pickSrc(video), onProgress);
    timer = setTimeout(film.markReady, fallbackMs);      // a slow network: show what there is
  };
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((es, o) => { if (es.some(e => e.isIntersecting)) { go(); o.disconnect(); } }, { rootMargin: near });
    io.observe(track);
  } else go();
  const unbind = film.destroy;
  return Object.assign(film, { start: go, destroy: () => { unbind(); clearTimeout(timer); if (io) io.disconnect(); } });
}
