import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './index.css';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { startSocket } from './lib/socket.ts';
import './lib/layout.ts';
import './lib/desktop.ts';
import { startNotices } from './lib/noticeFeed.ts';
import { startLiveBuild } from './lib/liveBuild.ts';

// Every import loaded: index.html's watchdog won't reload the page.
document.documentElement.dataset.ran = '1';

startSocket();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary whole>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Harv's notices (docs/PLAN.md §6ad): server messages become the bubble, Recent and the sounds.
startNotices();

// The checks in scripts/ui-check reach the page's own stores through this (the built dashboard has no source files).
const libs = import.meta.glob('./lib/{chatStore,drafts,noticeFeed,notices,speak,talk,voice}.ts');
Object.assign(window, { __harvLib: (name: string) => libs[`./lib/${name}.ts`]!() });

// The built dashboard (`npm run harv`) reloads itself after a new build.
if (import.meta.env.PROD) startLiveBuild();
