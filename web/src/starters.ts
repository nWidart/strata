// New models (PLAN.md §7, S4): Archi's empty model, a copy of a bundled starter model
// (presets/starters, built with their thumbnails by scripts/build-starters) and the model of an
// Archi template, each with new ids as Archi makes a model from a template. The New model dialog
// and the library's import add them to the library; the bundled Archisurance sample stays apart.
import { newModel, openModel, type OpenModel } from './core';
import type { Cover } from './model';

interface Card {
  id: string;
  name: string;
  description: string;
}

export interface Starter extends Card {
  /** Its thumbnail: the card's view as the library draws a model's cover. */
  cover: Cover;
  url: string;
}

const [cards] = Object.values(import.meta.glob<Card[]>('../../presets/starters/starters.json', { eager: true, import: 'default' }));
const built = import.meta.glob<string>('../../presets/starters/*.archimate', { eager: true, query: '?url', import: 'default' });
const covers = import.meta.glob<Cover>('../../presets/starters/*.cover.json', { eager: true, import: 'default' });

export const STARTERS: Starter[] = cards.map((c) => ({
  ...c,
  cover: covers[`../../presets/starters/${c.id}.cover.json`],
  url: built[`../../presets/starters/${c.id}.archimate`],
}));

async function fetchBytes(url: string, what: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${what} could not be loaded (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

/** A new model's name and bytes. */
export interface NewModel {
  name: string;
  bytes: Uint8Array;
}

function saved(model: OpenModel): NewModel {
  try {
    return { name: model.summary.name, bytes: model.save() };
  } finally {
    model.close();
  }
}

/** Archi's empty model (null), or a copy of a starter with new ids. */
export async function makeModel(starter: Starter | null): Promise<NewModel> {
  return saved(starter ? openModel(await fetchBytes(starter.url, `The starter “${starter.name}”`), 'copy') : newModel());
}

/** The model of an Archi template (`.architemplate`), as Archi makes one from it. */
export const templateModel = (bytes: Uint8Array): NewModel => saved(openModel(bytes, 'template'));
