import { theme } from './theme';

/* ไอคอนเส้นจาก mockup */
const PATHS = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  list: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  chart: 'M4 19h16M6 15l4-5 4 3 5-7',
  bars: 'M4 20h16M7 20v-7M12 20V5M17 20v-11',
  cash: 'M3 6h18v12H3zM12 9a3 3 0 1 0 .01 0M6 9v.01M18 15v.01',
  bank: 'M4 9l8-5 8 5zM6 9v8M10 9v8M14 9v8M18 9v8M4 20h16',
  phone: 'M7 3h10v18H7zM11 18h2',
  card: 'M3 6h18v12H3zM3 10h18M6 15h4',
  star: 'M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.900-2.600-4.900 2.600.9-5.500-4-3.900 5.500-.8z',
  moon: 'M19 14a8 8 0 1 1-9-10 6.500 6.500 0 0 0 9 10z',
  check: 'M5 13l4 4L19 7',
  shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  heart: 'M12 20C4 14 4 6 9 6c2 0 3 2 3 2s1-2 3-2c5 0 5 8-3 14z',
  cam: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.500 3.500 0 1 0 .01 0',
  flag: 'M6 21V4M6 5c4-3 7 2 12 0v8c-5 2-8-3-12 0',
  acorn: 'M5 10a7 5 0 0 1 14 0zM7 10c0 6 3 8 5 10 2-2 5-4 5-10M12 5V3',
  plus: 'M12 5v14M5 12h14',
  gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  users: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M18 14a6 6 0 0 1 3 6',
  cal: 'M5 6h14v14H5zM5 11h14M9 3v4M15 3v4',
  case: 'M4 8h16v11H4zM9 8V5h6v3',
  inbox: 'M4 13l3-8h10l3 8v6H4zM4 13h5l1 3h4l1-3h5',
  wallet: 'M4 7h15v12H4zM4 7l11-3v3M19 11h-5v4h5',
  tag: 'M4 4h8l8 8-8 8-8-8zM8 8h.01',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  up: 'M12 16V4M7 9l5-5 5 5M5 20h14',
  pie: 'M12 3v9h9A9 9 0 1 1 12 3zM16 3.5A9 9 0 0 1 20.5 8H16z',
  clock: 'M12 3a9 9 0 1 0 .01 0M12 7v5l3 2',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 5v6h-6',
  warn: 'M12 4l9 16H3zM12 10v4M12 17v.01',
  palette: 'M12 3a9 9 0 1 0 0 18c2 0 2-2 1-3s0-3 2-3h3a3 3 0 0 0 3-3c0-5-4-9-9-9M8 11v.01M11 7.5v.01M16 9v.01',
  cloud: 'M7 18a4 4 0 0 1 0-8 5 5 0 0 1 10-1 4.5 4.5 0 0 1 0 9z',
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>;
}

/** ธีมเดิมใช้อีโมจิเหมือนเดิม ธีมสีตามสัตว์ใช้ไอคอนเส้น */
export function CardIcon({ emoji, name }: { emoji: string; name: IconName }) {
  return theme.value === 'animals' ? <span class="dot" aria-hidden="true"><Icon name={name} /></span> : <span aria-hidden="true">{emoji}</span>;
}
