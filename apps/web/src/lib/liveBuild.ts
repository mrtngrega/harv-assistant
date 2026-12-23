/**
 * The built dashboard reloads itself when a new build is there (vite.config.ts `liveBuild`; the speed
 * round, 2026-12-13): `vite preview` sends the build's id on connect and after each build, and a
 * different id than the one this page loaded with means newer code. Only in the built dashboard: the
 * dev server (`npm run dev`) updates by itself.
 */
const BUILD_EVENTS = '/__harv/build';

/** Reloads at most this often, so a broken build that keeps changing can't loop the page. */
const MIN_RELOAD_MS = 10_000;
const KEY = 'harv.liveBuild.reloadedAt';

export function startLiveBuild(reload: () => void = () => location.reload()): () => void {
  if (typeof EventSource === 'undefined') return () => {};
  let loaded: string | null = null;
  let waiting = 0;
  const events = new EventSource(BUILD_EVENTS);
  events.onmessage = (e: MessageEvent<string>) => {
    const id = e.data.trim();
    if (!id) return;
    if (loaded === null) {
      loaded = id;
      return;
    }
    if (id === loaded || waiting) return;
    const wait = Math.max(0, Number(sessionStorage.getItem(KEY) ?? 0) + MIN_RELOAD_MS - Date.now());
    waiting = window.setTimeout(() => {
      sessionStorage.setItem(KEY, String(Date.now()));
      reload();
    }, wait);
  };
  return () => {
    events.close();
    window.clearTimeout(waiting);
  };
}
