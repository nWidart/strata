// A pack's icons from a vendor's icon set (presets/packs/README.md, "Bring your own icons"):
// files are matched to a pack's kinds by name, and drawn at the pack's icon size as PNG, as
// Archi draws images at their pixel size. `scripts/vendor-icons.ts` makes the bundled packs'
// vendor icons the same way, so the two agree.

/** The size, in pixels, of every pack icon. */
export const ICON_SIZE = 24;

/** What a kind is matched by: its name, its icon's file name and the vendor's file names. */
export interface IconNames {
  name: string;
  icon: string;
  vendorIcon?: string | string[];
}

/** A file name reduced for matching: no folder or extension, no vendor numbering or size
 *  (`10021-icon-service-`, `Arch_`, `_32`, `_48_Dark`, `-512-color-rgb`, `-128`, `@5x`), lower case,
 *  letters and digits only. "10035-icon-service-App-Services.svg" gives "appservices". */
export function iconKey(file: string): string {
  return file
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .replace(/^\d+-icon-service-/, '')
    .replace(/^(arch|res)_/, '')
    .replace(/@\dx$/, '')
    .replace(/[_-](16|24|32|48|64|128|256)([_-](dark|light))?$/, '')
    .replace(/-\d+-color(-rgb)?$/, '')
    .replace(/[^a-z0-9]/g, '');
}

/** The keys a kind matches: its vendor file names, its icon's name and its own name. */
export function iconKeys(n: IconNames): string[] {
  const vendor = n.vendorIcon === undefined ? [] : Array.isArray(n.vendorIcon) ? n.vendorIcon : [n.vendorIcon];
  return [...new Set([...vendor, n.icon, n.name].map(iconKey).filter(Boolean))];
}

/** Whether a file can be an icon: SVG or a raster image, not macOS metadata. */
export const isIconFile = (file: string) => /\.(svg|png|jpe?g|gif)$/i.test(file) && !/(^|\/)(__MACOSX\/|\._)/.test(file);

/** How good a source a matching file is (lower is better): SVG before raster, a light variant
 *  before a dark one, and the size nearest 32 px (larger on a tie). */
function rank(file: string): number {
  const svg = /\.svg$/i.test(file) ? 0 : 1000;
  const dark = /[_-]dark\b/i.test(file) ? 500 : 0;
  const size = Number(/[_-](\d+)(?:[_-](?:dark|light))?(?:@\dx)?\.[a-z]+$/i.exec(file)?.[1] ?? 32);
  return svg + dark + Math.abs(size - 32) * 2 - (size > 32 ? 1 : 0);
}

/** The best file for a kind among `files` (paths in a folder or a ZIP), or null: one matching
 *  its vendor file names first, else its icon's name, else its own name. */
export function bestIcon(n: IconNames, files: string[]): string | null {
  const icons = files.filter(isIconFile).map((f) => ({ f, key: iconKey(f) }));
  for (const key of iconKeys(n)) {
    const hits = icons.filter((i) => i.key === key).map((i) => i.f);
    if (hits.length) return hits.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0];
  }
  return null;
}

/** Draws an image file (SVG or raster) at `size` x `size` px, keeping its aspect ratio and
 *  centred, as PNG bytes. Browser only. Self-contained, so a script can run it in a page. */
export async function renderIcon(bytes: Uint8Array, svg: boolean, size: number): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: svg ? 'image/svg+xml' : 'application/octet-stream' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let w = img.naturalWidth || size, h = img.naturalHeight || size;
    // A raster image is halved step by step, so a large one does not alias.
    let source: CanvasImageSource = img;
    while (!svg && Math.max(w, h) > size * 2) {
      const half = document.createElement('canvas');
      half.width = Math.ceil(w / 2);
      half.height = Math.ceil(h / 2);
      const c = half.getContext('2d')!;
      c.imageSmoothingQuality = 'high';
      c.drawImage(source, 0, 0, half.width, half.height);
      source = half;
      w = half.width;
      h = half.height;
    }
    const s = size / Math.max(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const dw = w * s, dh = h * s;
    ctx.drawImage(source, (size - dw) / 2, (size - dh) / 2, dw, dh);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('cannot draw the icon'))), 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
