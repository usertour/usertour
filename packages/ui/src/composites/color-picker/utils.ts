import { TAILWINDCSS_COLORS } from '@usertour/constants';
import { firstLetterToUpperCase, parseColorInput, storage } from '@usertour/helpers';

export const MAX_RECENT_COLORS = 20;
export const SWATCHES_PER_ROW = 8;

export const getRecentColors = (storageKey: string): string[] => {
  try {
    const stored = storage.getLocalStorage(storageKey);
    if (!Array.isArray(stored)) return [];
    const colors = new Set<string>();
    for (const value of stored) {
      const color = typeof value === 'string' && parseColorInput(value);
      if (color) colors.add(color);
      if (colors.size === MAX_RECENT_COLORS) break;
    }
    return Array.from(colors);
  } catch {
    return [];
  }
};

export const saveRecentColor = (storageKey: string, color: string) => {
  const recent = getRecentColors(storageKey).filter((value) => value !== color);
  const updated = [color, ...recent].slice(0, MAX_RECENT_COLORS);
  storage.setLocalStorage(storageKey, updated, -1);
  return updated;
};

export const removeRecentColor = (storageKey: string, color: string) => {
  const updated = getRecentColors(storageKey).filter((value) => value !== color);
  storage.setLocalStorage(storageKey, updated, -1);
  return updated;
};

const series = [
  'slate',
  'neutral',
  'red',
  'orange',
  'yellow',
  'lime',
  'green',
  'blue',
  'purple',
  'pink',
] as const;
const levels = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export const tailwindColors = levels.flatMap((level) =>
  series.map((name) => ({
    name: `Tailwind ${firstLetterToUpperCase(name)} ${level}`,
    color: TAILWINDCSS_COLORS[name][level],
  })),
);
