import { render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('แสดงข้อความ วันนี้ใช้ได้อีก', () => {
    const { getByText } = render(<App />);
    expect(getByText('วันนี้ใช้ได้อีก')).toBeTruthy();
  });
});
