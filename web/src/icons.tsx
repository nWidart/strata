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
/** Three boxes in a tree: auto-layout. */
export const LayoutIcon = () => <Svg><rect x="5.5" y="2" width="5" height="3.5" rx=".8" /><rect x="1.5" y="10.5" width="5" height="3.5" rx=".8" /><rect x="9.5" y="10.5" width="5" height="3.5" rx=".8" /><path d="M8 5.5V8M4 10.5V8h8v2.5" /></Svg>;
export const MoreIcon = () => <Svg><circle cx="3.5" cy="8" r=".6" fill="currentColor" /><circle cx="8" cy="8" r=".6" fill="currentColor" /><circle cx="12.5" cy="8" r=".6" fill="currentColor" /></Svg>;
export const DiagramIcon = () => <Svg><rect x="2" y="2.5" width="6" height="4.5" rx=".8" /><rect x="8" y="9" width="6" height="4.5" rx=".8" /><path d="M5 7v4h3" /></Svg>;
export const Chevron = ({ open }: { open: boolean }) => <Svg size={12}><path d={open ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'} /></Svg>;
export const ChevronUpIcon = () => <Svg size={12}><path d="m4 10 4-4 4 4" /></Svg>;
export const ChevronRightIcon = ({ size = 12 }: { size?: number }) => <Svg size={size}><path d="m6 3.5 4.5 4.5L6 12.5" /></Svg>;
export const BackIcon = () => <Svg size={14}><path d="m10 3-5 5 5 5" /></Svg>;
export const UndoIcon = () => <Svg><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6h7a4 4 0 0 1 0 8H7" /></Svg>;
export const RedoIcon = () => <Svg><path d="m10.5 3 3 3-3 3" /><path d="M13.5 6h-7a4 4 0 0 0 0 8H9" /></Svg>;
export const CloseIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="m4 4 8 8M12 4l-8 8" /></Svg>;
export const MinusIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M4 8h8" /></Svg>;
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
export const OpenIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M2 12.5V4c0-.6.4-1 1-1h3l1.5 1.5H12c.6 0 1 .4 1 1V7" /><path d="M2 12.5 4 7.5c.2-.4.5-.5.9-.5H14l-2.2 5.5H2z" /></Svg>;
export const FileIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M4 1.8h5l3.2 3.2v9.2H4z" /><path d="M9 1.8V5h3.2" /></Svg>;
export const SampleIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M2 6h12M6 6v7.5" /></Svg>;
export const WarningIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><path d="M8 2.2 14.3 13H1.7z" /><path d="M8 6.5v3M8 11.3v.01" /></Svg>;
export const CheckCircleIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><circle cx="8" cy="8" r="6" /><path d="m5.4 8.2 1.8 1.8 3.4-3.6" /></Svg>;
export const SidebarIcon = () => <Svg><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M6 2.5v11" /></Svg>;
export const InspectorIcon = () => <Svg><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M10 2.5v11" /></Svg>;
export const PaperIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M3.5 2h6l3 3v9h-9z" /><path d="M9.5 2v3h3" /><path d="M5.8 8.5h4.4M5.8 11h3" /></Svg>;
export const CopyIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><rect x="5" y="5" width="8.5" height="8.5" rx="1.2" /><path d="M11 5V3.5c0-.6-.4-1-1-1H3.5c-.6 0-1 .4-1 1V10c0 .6.4 1 1 1H5" /></Svg>;
export const RevealIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2.5M8 12v2.5M1.5 8H4M12 8h2.5" /></Svg>;
export const ArrowRightIcon = ({ size = 12 }: { size?: number }) => <Svg size={size}><path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" /></Svg>;
export const ArrowLeftIcon = ({ size = 12 }: { size?: number }) => <Svg size={size}><path d="M13 8H3M6.5 4.5 3 8l3.5 3.5" /></Svg>;
export const KeyboardIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><rect x="1.5" y="4" width="13" height="8" rx="1.5" /><path d="M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M5 9.5h6" /></Svg>;
export const DropIcon = ({ size = 20 }: { size?: number }) => <Svg size={size}><path d="M8 2v8M4.8 6.8 8 10l3.2-3.2" /><path d="M2.5 10.5v2c0 .6.4 1 1 1h9c.6 0 1-.4 1-1v-2" /></Svg>;
export const NoteIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M2.5 2.5h11v7.5l-3.5 3.5h-7.5z" /><path d="M13.5 10H10v3.5" /></Svg>;
export const GroupIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="M2 5.5h12v8H2zM2 5.5V3h5v2.5" /></Svg>;
export const ConnectIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><circle cx="3.5" cy="12.5" r="1.8" /><path d="M5 11 12 4M8.5 4H12v3.5" /></Svg>;
export const ErrorIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><circle cx="8" cy="8" r="6" /><path d="m5.8 5.8 4.4 4.4M10.2 5.8l-4.4 4.4" /></Svg>;
export const InfoIcon = ({ size = 14 }: { size?: number }) => <Svg size={size}><circle cx="8" cy="8" r="6" /><path d="M8 7.3v3.7M8 5v.01" /></Svg>;
export const ImageIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><circle cx="5.8" cy="6.2" r="1.2" /><path d="m2.5 12 3.8-3.8 2.7 2.7 1.8-1.8 2.7 2.7" /></Svg>;

// The library (umlaut's library icons).
export const LibraryIcon = () => <Svg><path d="M2.5 3h4v10h-4zM6.5 3h4v10h-4zM11 3.6l2.6-.6 1.9 9.5-2.6.6z" /></Svg>;
export const GridIcon = () => <Svg><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></Svg>;
export const ListIcon = () => <Svg><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></Svg>;
export const ImportIcon = () => <Svg><path d="M8 2.5v7.5m-3-3 3 3 3-3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" /></Svg>;
export const HomeIcon = () => <Svg><path d="M2.5 7 8 2.5 13.5 7v5.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" /><path d="M6.5 13.5V10h3v3.5" /></Svg>;
export const StarIcon = ({ filled }: { filled: boolean }) => (
  <Svg><path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill={filled ? 'currentColor' : 'none'} /></Svg>
);
