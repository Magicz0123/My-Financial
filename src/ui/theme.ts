import { effect, signal } from '@preact/signals';
import { route } from './router';

export type ThemeId = 'wheat' | 'mist' | 'night' | 'lavender' | 'green' | 'animals';
export type Animal = 'otter' | 'beaver' | 'owl' | 'squirrel' | 'tortoise';

/** ธีม "สีตามสัตว์": --bg ของแต่ละตัว ต้องตรงกับ styles.css (มีเทสต์ตรวจ) */
export const ANIMALS: Readonly<Record<Animal, string>> = { otter: '#F4F8F9', beaver: '#F4F7F5', owl: '#1E2538', squirrel: '#FDF6F0', tortoise: '#F0F8F7' };

/** --sky ของแต่ละตัว: สีหัวหน้าจอ ใช้กับแถบสถานะของมือถือให้ต่อเป็นผืนเดียวกัน ต้องตรงกับ styles.css (มีเทสต์ตรวจ) */
export const SKIES: Readonly<Record<Animal, string>> = { otter: '#D3EEF5', beaver: '#DDEBDD', owl: '#171D2E', squirrel: '#F9E2D2', tortoise: '#D2EFEA' };

/** bg ต้องตรงกับ --bg ใน styles.css (มีเทสต์ตรวจ) — ใช้ตั้ง <meta name="theme-color"> */
export const THEMES: ReadonlyArray<{ id: ThemeId; bg: string; surface: string; accent: string; swatch?: readonly string[] }> = [
  { id: 'wheat', bg: '#F5EEDF', surface: '#FBF7EE', accent: '#2F5E43' },
  { id: 'mist', bg: '#EEF1F4', surface: '#F8F9FB', accent: '#386BAC' },
  { id: 'night', bg: '#1F2326', surface: '#2A2F33', accent: '#7EADE6' },
  { id: 'lavender', bg: '#F1EFF4', surface: '#FBFAFD', accent: '#6A5FB8' },
  { id: 'green', bg: '#EEF1EA', surface: '#F9FAF6', accent: '#487564' },
  { id: 'animals', bg: ANIMALS.otter, surface: '#FFFFFF', accent: '#28667A', swatch: ['#4A90A4', '#4A7C59', '#5C80BC', '#C86D51'] },
];

const KEY = 'fin.theme';
const isThemeId = (v: unknown): v is ThemeId => THEMES.some((x) => x.id === v);

export function loadTheme(): ThemeId {
  try {
    const v = localStorage.getItem(KEY);
    return isThemeId(v) ? v : 'wheat';
  } catch { return 'wheat'; }
}

/** หน้าไหนเป็นของสัตว์ตัวไหน: นาก = หน้าแรกและหน้าทั่วไป, บีเวอร์ = รายการ, นกฮูก = หุ้น, กระรอก = ภาษี, เต่า = เป้าหมาย */
export function animalFor(path: string): Animal {
  if (path === '#/stocks/tax' || path === '#/tax' || path.startsWith('#/tax/')) return 'squirrel';
  if (path === '#/goal' || path.startsWith('#/goal/')) return 'tortoise';
  if (path === '#/stocks' || path.startsWith('#/stocks/')) return 'owl';
  if (path === '#/close/flag') return 'beaver';
  if (path === '#/budget' || path.startsWith('#/budget/')) return 'beaver';
  if (path === '#/tx' || path === '#/categories' || path.startsWith('#/categories/') || path === '#/add' || path === '#/scan' || path.startsWith('#/add?')) return 'beaver';
  return 'otter';
}

/** ธีมที่ใช้อยู่ (หน้าใช้ดูว่าต้องแสดงฉากสัตว์ไหม) */
export const theme = signal<ThemeId>('wheat');
let stopFollowing: (() => void) | undefined;

function paint(id: ThemeId, path: string) {
  const root = document.documentElement;
  root.dataset.theme = id;
  let bg = THEMES.find((x) => x.id === id)!.bg;
  if (id === 'animals') {
    const animal = animalFor(path);
    root.dataset.animal = animal;
    bg = SKIES[animal];
  } else delete root.dataset.animal;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

/** เรียกก่อน render ครั้งแรก แล้วตามหน้าที่เปิดไปเรื่อย ๆ (มีผลเฉพาะธีมสีตามสัตว์) */
export function initTheme(): ThemeId {
  theme.value = loadTheme();
  stopFollowing?.();
  stopFollowing = effect(() => paint(theme.value, route.value));
  return theme.value;
}

export function applyTheme(id: ThemeId) {
  theme.value = id;
  paint(id, route.peek());
  try { localStorage.setItem(KEY, id); } catch { /* เก็บไม่ได้ก็ยังใช้ธีมในรอบนี้ */ }
}
