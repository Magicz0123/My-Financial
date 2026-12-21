import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { formatBaht, parseBaht } from '../core/money';
import { bkkDate } from '../core/time';
import type { Wallet, WalletRole, WalletType } from '../core/types';
import { callApi } from '../data/api';
import { discardLocal, newId, save, saveSetting, sync } from '../data/store';
import { strings, t } from './strings';

/** เพิ่มค่าเมื่อ Setup เสร็จ เพื่อให้ Home วาดใหม่ (config อยู่ใน localStorage ซึ่งไม่ใช่ signal) */
export const configVersion = signal(0);

interface Row { key: string; name: string; type: WalletType; role: WalletRole; opening: string }
const d = strings.walletDefaults;
const defaultRows = (): Row[] => [
  { key: newId(), name: d.cash, type: 'cash', role: 'normal', opening: '' },
  { key: newId(), name: d.bank, type: 'bank', role: 'normal', opening: '' },
  { key: newId(), name: d.savings, type: 'bank', role: 'savings', opening: '' },
  { key: newId(), name: d.extra, type: 'ewallet', role: 'extra', opening: '' },
];

export function Setup() {
  const [apiUrl, setApiUrl] = useState('');
  const [token, setToken] = useState('');
  const [ceiling, setCeiling] = useState('');
  const [salary, setSalary] = useState('');
  const [rows, setRows] = useState<Row[]>(defaultRows);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const today = bkkDate(new Date());

  const patch = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  async function submit(e: Event) {
    e.preventDefault();
    const fail = (m: string) => setError(m);
    if (!/^https:\/\/\S+$/.test(apiUrl.trim())) return fail(t('errUrl'));
    if (!token.trim()) return fail(t('errToken'));
    const weekly = parseBaht(ceiling);
    if (weekly === null) return fail(t('errCeiling'));
    const sal = parseBaht(salary, { allowZero: true });
    if (sal === null) return fail(t('errSalary'));
    if (rows.some((r) => !r.name.trim())) return fail(t('errWalletName'));
    const wallets: Wallet[] = [];
    for (const r of rows) {
      const opening = r.opening.trim() === '' ? 0 : parseBaht(r.opening, { allowZero: true });
      if (opening === null) return fail(t('errOpening'));
      // setup() ของ Apps Script วางกระเป๋าเงินออม/รายได้เสริมไว้แล้ว (w-savings / w-extra): ใช้ id เดิมเพื่อเขียนทับ ไม่ให้ซ้ำ
      const id = r.role === 'savings' ? 'w-savings' : r.role === 'extra' ? 'w-extra' : r.key;
      wallets.push({ id, name: r.name.trim(), type: r.type, role: r.role, openingBalance: opening }); // id คงที่ตลอดอายุหน้านี้ ลองซ้ำได้ไม่ซ้ำซ้อน
    }
    if (!wallets.some((w) => w.role === 'normal')) return fail(t('errNoNormal'));
    const sav = wallets.filter((w) => w.role === 'savings');
    const ext = wallets.filter((w) => w.role === 'extra');
    if (sav.length !== 1 || ext.length !== 1) return fail(t('errRoles'));

    setBusy(true); setError('');
    const prevUrl = localStorage.getItem('fin.apiUrl'), prevToken = localStorage.getItem('fin.token');
    const restore = () => {
      if (prevUrl === null) localStorage.removeItem('fin.apiUrl'); else localStorage.setItem('fin.apiUrl', prevUrl);
      if (prevToken === null) localStorage.removeItem('fin.token'); else localStorage.setItem('fin.token', prevToken);
    };
    try {
      // config ชั่วคราวเพื่อ pull ตรวจว่าเซิร์ฟเวอร์มีข้อมูลอยู่แล้วหรือไม่
      localStorage.setItem('fin.apiUrl', apiUrl.trim());
      localStorage.setItem('fin.token', token.trim());
      let data: any;
      try { data = (await callApi('pull')).data; } catch { restore(); setError(t('errConnect')); return; }
      // รับช่วงเฉพาะเมื่อมี settings แล้ว (กระเป๋าที่ setup() วางไว้ล่วงหน้าไม่นับ)
      if (Object.keys(data?.settings ?? {}).length > 0) {
        await discardLocal(); // ทิ้งเศษจากความพยายามก่อนหน้า ไม่ให้ถูกส่งทับของเดิม
        // มีข้อมูลเดิม: คง config ไว้ (ตัดสินแล้ว) แล้วส่งต่อให้ sync เบื้องหลัง ไม่เขียนทับ และไม่ restore แม้ sync ล้ม
        localStorage.setItem('fin.apiUrl', apiUrl.trim());
        localStorage.setItem('fin.token', token.trim());
        configVersion.value += 1;
        void sync().catch(() => {});
        return;
      }
      restore();
      await discardLocal(); // ทิ้งเศษจากความพยายามก่อนหน้า
      // บันทึกข้อมูลก่อน แล้วค่อยตั้ง config เป็นขั้นสุดท้าย
      await saveSetting('weeklyCeiling', weekly);
      await saveSetting('expectedSalary', sal);
      await saveSetting('startDate', today);
      await saveSetting('savingsWalletId', sav[0].id);
      await saveSetting('extraWalletId', ext[0].id);
      for (const w of wallets) await save('wallets', w);
      localStorage.setItem('fin.apiUrl', apiUrl.trim());
      localStorage.setItem('fin.token', token.trim());
      configVersion.value += 1;
      void sync().catch(() => {});
    } catch {
      restore();
      await discardLocal().catch(() => {});
      setError(t('errSave'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main class="page setup">
      <h1 class="title">{t('setupTitle')}</h1>
      <p class="muted">{t('setupIntro')}</p>
      <form onSubmit={submit} noValidate>
        <fieldset>
          <legend>{t('setupConnect')}</legend>
          <label class="field">{t('apiUrl')}
            <input type="url" inputMode="url" autoComplete="off" value={apiUrl} onInput={(e) => setApiUrl((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('token')}
            <input type="password" autoComplete="off" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
          </label>
        </fieldset>

        <fieldset>
          <legend>{t('setupBudget')}</legend>
          <label class="field">{t('weeklyCeiling')}
            <input inputMode="decimal" value={ceiling} onInput={(e) => setCeiling((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">{t('expectedSalary')}
            <input inputMode="decimal" value={salary} onInput={(e) => setSalary((e.target as HTMLInputElement).value)} />
          </label>
          <p class="muted small">{t('startDate', today)}</p>
        </fieldset>

        <fieldset>
          <legend>{t('setupWallets')}</legend>
          {rows.map((r) => (
            <div class="wallet-row" key={r.key}>
              <label class="field">{t('walletName')}
                <input value={r.name} onInput={(e) => patch(r.key, { name: (e.target as HTMLInputElement).value })} />
              </label>
              <label class="field">{t('walletType')}
                <select value={r.type} onChange={(e) => patch(r.key, { type: (e.target as HTMLSelectElement).value as WalletType })}>
                  {(Object.keys(strings.walletTypes) as WalletType[]).map((k) => <option value={k} key={k}>{strings.walletTypes[k]}</option>)}
                </select>
              </label>
              <label class="field">{t('walletRole')}
                <select value={r.role} onChange={(e) => patch(r.key, { role: (e.target as HTMLSelectElement).value as WalletRole })}>
                  {(Object.keys(strings.walletRoles) as WalletRole[]).map((k) => <option value={k} key={k}>{strings.walletRoles[k]}</option>)}
                </select>
              </label>
              <label class="field">{t('walletOpening')}
                <input inputMode="decimal" placeholder={formatBaht(0)} value={r.opening} onInput={(e) => patch(r.key, { opening: (e.target as HTMLInputElement).value })} />
              </label>
              <button type="button" class="btn-quiet" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>{t('walletRemove', r.name || '')}</button>
            </div>
          ))}
          <button type="button" class="btn-quiet" onClick={() => setRows((rs) => [...rs, { key: newId(), name: '', type: 'cash', role: 'normal', opening: '' }])}>{t('walletAdd')}</button>
        </fieldset>

        {error && <p class="error" role="alert">{error}</p>}
        <button type="submit" class="btn" disabled={busy}>{busy ? t('setupSaving') : t('setupSubmit')}</button>
      </form>
    </main>
  );
}
