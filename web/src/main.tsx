import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles.css';
import { App } from './App';
import { initCore, metamodel, openModel } from './core';
import { initTheme } from './theme';

declare global {
  interface Window {
    /** Test hook (web/e2e). */
    __strata: { ready(): boolean; metamodel: typeof metamodel; openModel: typeof openModel };
  }
}

initTheme();
// Labels wrap in the bundled fonts, so they load before the first render.
const fonts = Promise.all(['500 12px "Inter Variable"', '600 13px "Inter Variable"'].map((f) => document.fonts.load(f)));
Promise.all([initCore(), fonts]).then(() => {
  window.__strata = { ready: () => true, metamodel, openModel };
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
