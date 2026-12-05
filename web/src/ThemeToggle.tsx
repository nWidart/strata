import { ToggleChoice, type Choice } from './controls';
import { AutoIcon, MoonIcon, SunIcon } from './icons';
import { setThemeSetting, useTheme, type ThemeSetting } from './theme';

const CHOICES: Choice<ThemeSetting>[] = [
  { value: 'light', name: 'Light', label: <SunIcon />, tip: 'Light theme' },
  { value: 'dark', name: 'Dark', label: <MoonIcon />, tip: 'Dark theme' },
  { value: 'system', name: 'Auto', label: <AutoIcon />, tip: 'Auto: follow the system' },
];

/** Light / Dark / Auto (follow the system); `inToolbar` inside a Base UI Toolbar. */
export function ThemeToggle({ inToolbar }: { inToolbar?: boolean }) {
  const { setting } = useTheme();
  return <ToggleChoice className="theme-toggle" itemClassName="opt" label="Theme" value={setting} choices={CHOICES} onChange={setThemeSetting} inToolbar={inToolbar} />;
}
