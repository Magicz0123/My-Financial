import { signal } from '@preact/signals';

export type RoutePath = '#/' | '#/add' | '#/wallets' | '#/pending' | '#/friends' | '#/bills' | '#/tx' | '#/categories' | '#/settings' | '#/stocks/inbox' | '#/stocks' | '#/stocks/new' | '#/stocks/tax' | '#/summary' | '#/budget' | '#/scan' | '#/tax' | '#/close' | '#/goal';

const read = () => (typeof location === 'undefined' || !location.hash ? '#/' : location.hash);

export const route = signal<string>(read());

if (typeof window !== 'undefined') window.addEventListener('hashchange', () => { route.value = read(); });

export function navigate(path: string): void {
  if (location.hash === path) route.value = path;
  else location.hash = path; // hashchange จะอัปเดต route
  route.value = path;
}
