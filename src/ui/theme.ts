export type ThemeId = 'wheat' | 'mist' | 'night' | 'lavender' | 'green';

/** bg ต้องตรงกับ --bg ใน styles.css (มีเทสต์ตรวจ) — ใช้ตั้ง <meta name="theme-color"> */
export const THEMES: ReadonlyArray<{ id: ThemeId; bg: string; surface: string; accent: string }> = [
  { id: 'wheat', bg: '#F5EEDF', surface: '#FBF7EE', accent: '#2F5E43' },
  { id: 'mist', bg: '#EEF1F4', surface: '#F8F9FB', accent: '#386BAC' },
  { id: 'night', bg: '#1F2326', surface: '#2A2F33', accent: '#7EADE6' },
  { id: 'lavender', bg: '#F1EFF4', surface: '#FBFAFD', accent: '#6A5FB8' },
  { id: 'green', bg: '#EEF1EA', surface: '#F9FAF6', accent: '#487564' },
];

const KEY = 'fin.theme';
const isThemeId = (v: unknown): v is ThemeId => THEMES.some((x) => x.id === v);

export function loadTheme(): ThemeId {
  try {
    const v = localStorage.getItem(KEY);
    return isThemeId(v) ? v : 'wheat';
  } catch { return 'wheat'; }
}

function paint(id: ThemeId) {
  document.documentElement.dataset.theme = id;
  const bg = THEMES.find((x) => x.id === id)!.bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

/** เรียกก่อน render ครั้งแรก */
export function initTheme(): ThemeId {
  const id = loadTheme();
  paint(id);
  return id;
}

export function applyTheme(id: ThemeId) {
  paint(id);
  try { localStorage.setItem(KEY, id); } catch { /* เก็บไม่ได้ก็ยังใช้ธีมในรอบนี้ */ }
}
