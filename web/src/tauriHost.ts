// The desktop app's host: files are read and watched by the Rust side (desktop/src-tauri), which
// also keeps the recent files list, the menus and the window title; this side decides what to do
// and asks the user. Loaded only inside the desktop app.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { ask, open, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { baseName, EXTENSIONS, type Host, type HostEvents, type OpenedFile } from './host';

const FILTERS = [{ name: 'Archi model', extensions: EXTENSIONS }];

/** Reads a file as bytes (a raw IPC response, not JSON). Errors arrive worded for the user. */
async function read(path: string): Promise<OpenedFile> {
  const buffer = await invoke<ArrayBuffer>('read_file', { path });
  return { name: baseName(path), path, bytes: new Uint8Array(buffer) };
}

export async function createTauriHost(): Promise<Host> {
  let events: HostEvents | null = null;
  /** Events that arrived before the app connected (a file given at launch). */
  const early: ((e: HostEvents) => void)[] = [];
  const emit = (f: (e: HostEvents) => void) => (events ? f(events) : early.push(f));
  let current: string | null = null;
  let dirty = false;

  // One thing at a time: a dialog waits for the previous one.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = (task: () => Promise<unknown>) => {
    queue = queue.then(task).catch((e) => emit((ev) => ev.error(String(e))));
  };

  const openPath = (path: string) => serial(async () => {
    const file = await read(path);
    emit((e) => e.open(file));
  });

  const pickFile = async (): Promise<OpenedFile | null> => {
    const path = await open({ multiple: false, directory: false, filters: FILTERS });
    return path ? read(path) : null;
  };

  await Promise.all([
    listen<string>('open-path', (e) => openPath(e.payload)),
    listen<string>('menu', (e) => {
      if (e.payload === 'open') serial(async () => {
        const file = await pickFile();
        if (file) emit((ev) => ev.open(file));
      });
      else emit((ev) => ev.command(e.payload));
    }),
    // Another program changed the open file (our own saves are not reported). Reloading loses
    // unsaved changes, so the question says so when there are some.
    listen<string>('file-changed', (e) => serial(async () => {
      if (e.payload !== current) return;
      const name = baseName(e.payload);
      const reload = await ask(
        dirty ? `“${name}” changed on disk. Reload it and lose your unsaved changes?` : `“${name}” changed on disk. Reload it?`,
        { title: 'strata', kind: dirty ? 'warning' : 'info', okLabel: 'Reload', cancelLabel: 'Keep Current' },
      );
      if (reload) {
        const file = await read(e.payload);
        emit((ev) => ev.reload(file));
      }
    })),
    listen<'close' | 'quit'>('close-requested', (e) => emit((ev) => ev.closeRequested(e.payload))),
    getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === 'drop' && e.payload.paths.length) openPath(e.payload.paths[0]);
    }),
  ]);

  // Listeners first: a file handed over by the OS after this point arrives as 'open-path'.
  const initial = await invoke<string | null>('startup').catch(() => null);
  if (initial) openPath(initial);

  return {
    kind: 'desktop',
    pickFile,
    openPath: read,
    recents: () => invoke<string[]>('recent_files'),
    showing: (file) => {
      current = file?.path ?? null;
      void invoke('show_file', { path: current });
    },
    connect: (e) => {
      events = e;
      early.splice(0).forEach((f) => f(e));
      return () => { if (events === e) events = null; };
    },
    save: async (file, bytes, saveAs) => {
      let path = saveAs ? null : file.path;
      if (!path) {
        path = await saveDialog({ defaultPath: file.path ?? file.name, filters: FILTERS });
        if (!path) return null;
      }
      // Raw bytes in the body (not JSON); the path in a header, which must be ASCII.
      await invoke('save_file', bytes, { headers: { path: encodeURIComponent(path) } });
      current = path;
      return { name: baseName(path), path };
    },
    setDirty: (d) => {
      if (d === dirty) return;
      dirty = d;
      void invoke('set_dirty', { dirty: d });
    },
    setTitle: (title) => void invoke('set_title', { title }),
    close: (kind) => void invoke(kind === 'quit' ? 'quit_app' : 'close_window'),
  };
}
