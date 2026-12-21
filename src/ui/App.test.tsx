import 'fake-indexeddb/auto';
import { cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('App', () => {
  it('ยังไม่ตั้งค่า → แสดงหน้าตั้งค่าครั้งแรก', async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    const { getByText } = render(<App />);
    await waitFor(() => expect(getByText('มาเริ่มกันเลย')).toBeTruthy());
  });
});
