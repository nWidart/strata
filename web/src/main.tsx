import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@xyflow/react/dist/base.css';
import './styles.css';
import { App } from './App';
import { Tooltips } from './Tooltip';
import { initCore, metamodel, openModel, type OpenModel } from './core';
import { createHost } from './host';
import { initTheme } from './theme';

declare global {
  interface Window {
    /** Test hook (web/e2e). */
    __strata: {
      ready(): boolean;
      metamodel: typeof metamodel;
      openModel: typeof openModel;
      /** The open model, if any. */
      model?(): OpenModel | null;
      /** Opens bytes as if the user had picked a file. */
      openBytes?(name: string, bytes: number[], path?: string): Promise<void>;
      /** Delivers a host event, as the desktop app would (`changedOnDisk`, `command`). */
      hostEvent?(name: string, arg: string): void;
      /** Tabs, active view, selection and focused item of the open model. */
      state?(): { active: string | null; tabs: string[]; selection: string[]; subject: { id: string; kind: string; name: string } | null } | null;
    };
  }
}

initTheme();
// Labels wrap in the bundled fonts, so they load before the first render.
const fonts = Promise.all(['500 12px "Inter Variable"', '600 13px "Inter Variable"'].map((f) => document.fonts.load(f)));
Promise.all([initCore(), createHost(), fonts]).then(([, host]) => {
  window.__strata = { ready: () => true, metamodel, openModel };
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App host={host} />
      <Tooltips />
    </StrictMode>,
  );
});
