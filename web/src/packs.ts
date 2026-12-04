// The bundled specialization packs (presets/packs; PLAN.md §7, Presets): each a manifest (kinds,
// categories, defaults) and a built `.archimate` holding the specializations and their images.
// A pack's kinds are offered for creating before the model has them; creating one adds its
// specialization on first use and writes its defaults (`presetFor`). Importing copies chosen
// specializations into the model. A pack's images may come from icons the user brings (a
// folder or the vendor's ZIP, matched by file name; see packIcons.ts), for this session.
import { useSyncExternalStore } from 'react';
import { openModel, type OpenModel } from './core';
import type { Preset, ProfileData } from './model';

export interface PackDefaults {
  properties?: { key: string; value: string }[];
  fillColor?: string;
  labelExpression?: string;
}

/** A kind in a manifest (`presets/packs/<pack>/manifest.json`). */
export interface PackEntry {
  name: string;
  conceptType: string;
  category: string;
  /** Its icon file in the pack's `icons` folder. */
  icon: string;
  /** The vendor's file names for it, for icons the user brings. */
  vendorIcon?: string | string[];
  defaults?: PackDefaults;
}

export interface PackManifest {
  name: string;
  description: string;
  propertyKey?: string;
  iconSource?: { name: string; version: string; url: string; licence?: string };
  defaults?: PackDefaults;
  entries: PackEntry[];
}

export interface Pack {
  /** Its folder name (`azure`). */
  id: string;
  manifest: PackManifest;
  /** The built pack's bytes, the source of an import. */
  bytes: Uint8Array;
  /** The built pack, opened: its specializations' images. */
  model: OpenModel;
  kinds: PackKind[];
}

/** A pack's kind: a specialization of an element type, with its image and defaults. */
export interface PackKind {
  pack: Pack;
  entry: PackEntry;
  name: string;
  conceptType: string;
  /** Its image in the pack (`Pack.model`). */
  image: string | null;
}

const manifests = import.meta.glob<PackManifest>('../../presets/packs/*/manifest.json', { eager: true, import: 'default' });
const files = import.meta.glob<string>('../../presets/packs/*.archimate', { eager: true, query: '?url', import: 'default' });

/** Packs in this order; others after them. */
const ORDER = ['azure', 'aws', 'google-cloud', 'kubernetes', 'generic'];

let packs: Pack[] = [];
let loading: Promise<Pack[]> | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Icons the user brought, by pack id, then kind key: PNG bytes and a URL showing them. */
const userIcons = new Map<string, Map<string, { bytes: Uint8Array; url: string; file: string }>>();

const key = (name: string, conceptType: string) => `${conceptType}|${name.toLowerCase()}`;

/** Loads the bundled packs once (after `initCore`). */
export function loadPacks(): Promise<Pack[]> {
  loading ??= (async () => {
    const ids = Object.keys(manifests)
      .map((path) => /packs\/([^/]+)\/manifest\.json$/.exec(path)![1])
      .sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
    const loaded: Pack[] = [];
    for (const id of ids) {
      const url = Object.entries(files).find(([path]) => path.endsWith(`/${id}.archimate`))?.[1];
      if (!url) continue;
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const manifest = manifests[`../../presets/packs/${id}/manifest.json`];
      const model = openModel(bytes);
      const images = new Map(model.profiles().map((p) => [key(p.name, p.conceptType), p.image ?? null]));
      const pack: Pack = { id, manifest, bytes, model, kinds: [] };
      pack.kinds = manifest.entries.map((entry) => ({
        pack, entry, name: entry.name, conceptType: entry.conceptType, image: images.get(key(entry.name, entry.conceptType)) ?? null,
      }));
      loaded.push(pack);
    }
    packs = loaded;
    changed();
    return loaded;
  })();
  return loading;
}

/** The bundled packs; empty until loaded (`loadPacks`), then re-rendered. */
export function usePacks(): Pack[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      void loadPacks();
      return () => { listeners.delete(l); };
    },
    () => packs,
  );
}

/** Every pack's kinds, in pack order. */
const allKinds = (list: Pack[] = packs) => list.flatMap((p) => p.kinds);

/** The pack kind with this name (ignoring case) and type, if any (the first pack's). */
export function kindNamed(name: string, conceptType: string, list: Pack[] = packs): PackKind | undefined {
  const k = key(name, conceptType);
  return allKinds(list).find((kind) => key(kind.name, kind.conceptType) === k);
}

/** The pack kind a model's specialization is (same name and type), for its defaults. */
const kindOfProfile = (p: ProfileData | undefined, list: Pack[] = packs) => (p ? kindNamed(p.name, p.conceptType, list) : undefined);

/** Whether the model has a specialization of this kind's name and type. */
export const inModel = (kind: PackKind, profiles: ProfileData[]) =>
  profiles.some((p) => p.conceptType === kind.conceptType && p.name.toLowerCase() === kind.name.toLowerCase());

/** The icon the user brought for a kind, if any. */
const userIcon = (kind: PackKind) => userIcons.get(kind.pack.id)?.get(key(kind.name, kind.conceptType));

/** The PNG bytes of the icon the user brought for a kind, if any. */
export const userIconBytes = (kind: PackKind) => userIcon(kind)?.bytes ?? null;

/** A URL showing a kind's image: the user's icon, else the pack's. */
export function kindImageUrl(kind: PackKind): string | null {
  return userIcon(kind)?.url ?? (kind.image ? kind.pack.model.imageUrl(kind.image) : null);
}

/** A kind's image bytes, PNG: the user's icon, else the pack's. */
function kindImageBytes(kind: PackKind): Uint8Array | null {
  return userIconBytes(kind) ?? (kind.image ? kind.pack.model.imageBytes(kind.image) : null);
}

/** Uses icons the user brought for a pack (PNG bytes by kind), in this session: the dock, the
 *  picker, first use and imports take them. */
export function setUserIcons(pack: Pack, icons: { kind: PackKind; bytes: Uint8Array; file: string }[]) {
  const old = userIcons.get(pack.id);
  for (const i of old?.values() ?? []) URL.revokeObjectURL(i.url);
  userIcons.set(pack.id, new Map(icons.map((i) => [
    key(i.kind.name, i.kind.conceptType),
    { bytes: i.bytes, file: i.file, url: URL.createObjectURL(new Blob([i.bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })) },
  ])));
  // A new list, so what shows the kinds' images draws again.
  packs = [...packs];
  changed();
}

/** How many of a pack's kinds use an icon the user brought. */
export const userIconCount = (pack: Pack) => userIcons.get(pack.id)?.size ?? 0;

/** A kind's defaults: the pack's, then the kind's (its properties after the pack's). */
function kindDefaults(kind: PackKind): PackDefaults {
  const p = kind.pack.manifest.defaults ?? {}, e = kind.entry.defaults ?? {};
  return {
    properties: [...(p.properties ?? []), ...(e.properties ?? [])],
    fillColor: e.fillColor ?? p.fillColor,
    labelExpression: e.labelExpression ?? p.labelExpression,
  };
}

/** What creating a kind sends with `createElement` (or a connection's new end): its
 *  specialization, which the core finds in the model or adds with this image, and its
 *  defaults. The image is held by the model only when the model does not have the kind yet. */
export function presetFor(model: OpenModel, kind: PackKind): Preset {
  const d = kindDefaults(kind);
  const preset: Preset = { profile: kind.name, properties: d.properties, fillColor: d.fillColor, labelExpression: d.labelExpression };
  if (!inModel(kind, model.profiles())) {
    const bytes = kindImageBytes(kind);
    if (bytes) preset.image = model.addImage(bytes, kind.entry.icon.replace(/\.svg$/i, '.png'));
  }
  return preset;
}

/** What creating an element of a kind sends with `createElement` (or a new end), and the
 *  specialization's name (for the dock's recents): a pack kind's preset; a model's
 *  specialization by id, with its pack kind's defaults when it is one; else nothing. */
export function creationOf(model: OpenModel, profile?: string, pack?: PackKind): { profile?: string; preset?: Preset; name?: string } {
  if (pack) return { preset: presetFor(model, pack), name: pack.name };
  const p = profile ? model.profiles().find((x) => x.id === profile) : undefined;
  if (!p) return {};
  const kind = kindOfProfile(p);
  return kind ? { preset: { ...presetFor(model, kind), profile: p.name }, name: p.name } : { profile, name: p.name };
}
