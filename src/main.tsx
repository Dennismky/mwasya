import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { RouteBar, Spotlight, Toaster } from './components/motion';
import './styles.css';
import { startFit } from './lib/fit';

startFit();

// A tab opened before a new deploy asks for page files that no longer exist (each deploy renames them). Instead of
// a loader that never ends, reload once to pick up the new version. At most once a minute, so it can never loop.
// EDIT HERE: how long to wait before the same tab may reload itself for this again.
const RELOAD_GAP_MS = 60_000;
const reloadForNewVersion = () => {
  try {
    const last = Number(sessionStorage.getItem('mw_chunk_reload') ?? 0);
    if (Date.now() - last < RELOAD_GAP_MS) return;
    sessionStorage.setItem('mw_chunk_reload', String(Date.now()));
  } catch { /* storage blocked: still reload once */ }
  window.location.reload();
};
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadForNewVersion(); });
window.addEventListener('unhandledrejection', (e) => {
  const m = String((e.reason as Error | undefined)?.message ?? e.reason ?? '');
  if (/dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch/i.test(m) && /module|import/i.test(m)) reloadForNewVersion();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <RouteBar />
      <Spotlight />
      <App />
      <Toaster />
    </BrowserRouter>
  </StrictMode>,
);
