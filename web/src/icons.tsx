// Chrome icons: 16px, monoline, drawn with the current text colour (umlaut's icon style).
// ArchiMate element glyphs live in archimateIcons.tsx.
import type { ReactNode } from 'react';

export const Svg = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const FolderIcon = ({ size }: { size?: number }) => <Svg size={size}><path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1V12c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" /></Svg>;
export const PlusIcon = () => <Svg><path d="M8 3v10M3 8h10" /></Svg>;
export const SearchIcon = () => <Svg><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></Svg>;
export const ZoomInIcon = () => <Svg><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3M5 7h4M7 5v4" /></Svg>;
export const ZoomOutIcon = () => <Svg><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3M5 7h4" /></Svg>;
export const FitIcon = () => <Svg><path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10" /><rect x="5.5" y="5.5" width="5" height="5" rx=".8" /></Svg>;
export const MoreIcon = () => <Svg><circle cx="3.5" cy="8" r=".6" fill="currentColor" /><circle cx="8" cy="8" r=".6" fill="currentColor" /><circle cx="12.5" cy="8" r=".6" fill="currentColor" /></Svg>;
export const DiagramIcon = () => <Svg><rect x="2" y="2.5" width="6" height="4.5" rx=".8" /><rect x="8" y="9" width="6" height="4.5" rx=".8" /><path d="M5 7v4h3" /></Svg>;
export const Chevron = ({ open }: { open: boolean }) => <Svg size={12}><path d={open ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'} /></Svg>;
export const ChevronRightIcon = ({ size = 12 }: { size?: number }) => <Svg size={size}><path d="m6 3.5 4.5 4.5L6 12.5" /></Svg>;
export const BackIcon = () => <Svg size={14}><path d="m10 3-5 5 5 5" /></Svg>;
export const UndoIcon = () => <Svg><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6h7a4 4 0 0 1 0 8H7" /></Svg>;
export const RedoIcon = () => <Svg><path d="m10.5 3 3 3-3 3" /><path d="M13.5 6h-7a4 4 0 0 0 0 8H9" /></Svg>;
export const CloseIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="m4 4 8 8M12 4l-8 8" /></Svg>;
export const CheckIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="m3 8.5 3.5 3.5L13 4.5" /></Svg>;
export const SunIcon = () => <Svg size={14}><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" /></Svg>;
export const MoonIcon = () => <Svg size={14}><path d="M13.5 9.5A5.5 5.5 0 1 1 6.5 2.5a4.5 4.5 0 0 0 7 7z" /></Svg>;
export const AutoIcon = () => <Svg size={14}><rect x="2" y="3" width="12" height="8.5" rx="1.5" /><path d="M5.5 14h5M8 11.5V14" /></Svg>;
export const LinkIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" /></Svg>;

/** The app's mark: three offset strata, in fixed brand colours (tokens in styles.css). */
export const LogoMark = ({ size = 22 }: { size?: number }) => (
  <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="var(--logo-bg)" stroke="var(--logo-line)" />
    <rect x="7" y="7.5" width="15" height="4.5" rx="1.5" fill="var(--logo-accent)" />
    <rect x="10" y="13.75" width="15" height="4.5" rx="1.5" fill="var(--logo-fg)" />
    <rect x="7" y="20" width="18" height="4.5" rx="1.5" fill="var(--logo-fg)" opacity="0.55" />
  </svg>
);
