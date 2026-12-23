import { useEffect, useState } from 'preact/hooks';
import { deductionsYear } from '../core/deductions';
import { formatBaht } from '../core/money';
import { bkkDate } from '../core/time';
import { costMethod, ledger, stockEvents } from '../data/stocks';
import { state } from '../data/store';
import { taxYear, type Remittance, type TaxYear as TaxYearData } from '../stocks/tax';
import type { Q } from '../stocks/types';
import { csvFilename, downloadCsv, taxCsvRows, toCsv } from './export';
import { Fig } from './Portfolio';
import { AnimalScene } from './AnimalScene';
import { squirrelMood } from './sceneMood';
import { strings, t } from './strings';
import { baht, signedBaht, thaiShort } from './stockFmt';

const SOURCE = { dividend: 'tx2SrcDividend', sale: 'tx2SrcSale', unused_usd: 'tx2SrcUnused' } as const;

/** บรรทัดสรุปหนึ่งบรรทัด: ค่าที่ปัดสำหรับแสดง (แตะดูค่าเต็ม); ไม่ครบ = ป้าย + คำอธิบายว่าขาดอะไร */
function Line({ label, a, incomplete, signed, note, testId }: { label: string; a: Q; incomplete: boolean; signed?: boolean; note?: string; testId?: string }) {
  return (
    <div class="tax-line" data-testid={testId}>
      <div class="row">
        <span>{label}{incomplete && <span class="badge badge-warn">{t('tx2Incomplete')}</span>}</span>
        <Fig a={a} text={signed ? signedBaht(a) : baht(a)} />
      </div>
      {note && <p class="small muted tax-note">{note}</p>}
      {incomplete && <p class="small tax-note" style={{ color: 'var(--warn)' }}>{t('tx2Missing')}</p>}
    </div>
  );
}

function RowList({ rows, open }: { rows: { key: string; left: string; a: Q | null }[]; open: boolean }) {
  if (rows.length === 0) return null;
  return (
    <details class="tax-rows" open={open || undefined}>
      <summary>{t('tx2Rows')} ({rows.length})</summary>
      <ul class="rows">
        {rows.map((r) => (
          <li key={r.key} class="row small"><span>{r.left}</span>{r.a ? <Fig a={r.a} text={signedBaht(r.a)} /> : <span class="badge badge-warn">{t('tx2Incomplete')}</span>}</li>
        ))}
      </ul>
    </details>
  );
}

function RemittanceItem({ r, dateOf, force }: { r: Remittance; dateOf: (id: string) => string; force: boolean }) {
  const [open, setOpen] = useState(false);
  const [id] = useState(() => `tax-rem-${r.eventId}`);
  const shown = open || force;
  return (
    <li class="tax-rem" data-testid="tax-remit">
      <div class="row">
        <span>{thaiShort(r.date)}{r.incomplete && <span class="badge badge-warn">{t('tx2Incomplete')}</span>}</span>
        {r.thb ? <Fig a={r.thb} text={baht(r.thb)} /> : <span class="muted">—</span>}
      </div>
      <button type="button" class="btn-quiet no-print" aria-expanded={shown} aria-controls={id} onClick={() => setOpen((v) => !v)}>{shown ? t('tx2Collapse') : t('tx2Expand')}</button>
      <div id={id}>
        {shown && (
          <ul class="rows">
            {r.parts.map((p) => (
              <li key={p.source} class="pf-row" data-testid="tax-part">
                <span class="pf-part-name">{t(SOURCE[p.source])}{p.incomplete && <span class="badge badge-warn">{t('tx2Incomplete')}</span>}</span>
                <span class="small">{t('tx2Principal')} {p.principalThb ? <Fig a={p.principalThb} text={baht(p.principalThb)} /> : '—'}</span>
                <span class="small">{t('tx2Gain')} {p.gainThb ? <Fig a={p.gainThb} text={signedBaht(p.gainThb)} /> : '—'}</span>
                <span class="small muted">{t('tx2From', p.from.map(dateOf).join(', '))}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

export function TaxYear() {
  const s = state.value;
  const events = stockEvents.value;
  const nowYear = Number(bkkDate(new Date()).slice(0, 4));
  const [year, setYear] = useState(nowYear);
  const [month, setMonth] = useState(0); // 0 = ทั้งปี
  const [printing, setPrinting] = useState(false);
  const [err, setErr] = useState('');

  // ตอนพิมพ์: เปิดทุกส่วนที่พับไว้ให้ออกกระดาษครบ
  useEffect(() => {
    const on = () => setPrinting(true), off = () => setPrinting(false);
    window.addEventListener('beforeprint', on); window.addEventListener('afterprint', off);
    return () => { window.removeEventListener('beforeprint', on); window.removeEventListener('afterprint', off); };
  }, []);

  const live = events.filter((e) => !e.deleted);
  const cats = s?.categories ?? [];
  const catById = new Map(cats.map((c) => [c.id, c]));
  const deductible = (id?: string) => { const seen = new Set<string>(); let c = id ? catById.get(id) : undefined; while (c && !seen.has(c.id)) { if (c.deductionType) return true; seen.add(c.id); c = c.parentId ? catById.get(c.parentId) : undefined; } return false; };
  const years = [...new Set<number>([
    nowYear,
    ...live.map((e) => Number(e.date.slice(0, 4))),
    ...(s?.txs ?? []).filter((x) => !x.deleted && deductible(x.categoryId)).map((x) => Number(x.date.slice(0, 4))),
  ].filter((y) => Number.isInteger(y)))].sort((a, b) => b - a);

  const m = month || undefined;
  const method = costMethod.value; // ตามสวิตช์ในหน้าพอร์ต
  const ty: TaxYearData = taxYear(ledger.value, events, year, m, method);
  const methodLabel = `${t(method === 'fifo' ? 'pfMethodNoteFifo' : 'pfMethodNoteAvg')} · ${t('pfMethodChange')}`;
  const deds = deductionsYear(s?.txs ?? [], cats, s?.settings.deductionCaps ?? {}, year, m);
  const yearDeds = m ? deductionsYear(s?.txs ?? [], cats, s?.settings.deductionCaps ?? {}, year) : deds; // เพดานเป็นรายปี
  const dateOf = (id: string) => { const e = events.find((x) => x.id === id); return e ? thaiShort(e.date) : id; };
  const heading = m ? t('tx2HeadMonth', strings.monthShort[m - 1], year) : t('tx2HeadYear', year);

  const exportCsv = () => {
    try { setErr(''); downloadCsv(csvFilename(year, m), toCsv(taxCsvRows(ty, deds, dateOf))); } catch { setErr(t('tx2CsvErr')); }
  };

  const divRows = (b: TaxYearData['dividendsUS']) => b.rows.map((r) => ({ key: r.eventId, left: `${thaiShort(r.date)} ${r.symbol}`, a: r.netThb }));
  const realRows = (b: TaxYearData['realizedUS']) => b.rows.map((r) => ({ key: r.eventId, left: `${thaiShort(r.date)} ${r.symbol}`, a: r.gainThb }));
  const th = ty.realizedTH;

  return (
    <main class="page tax-page">
      <div class="qa-head">
        <h1 class="title">{t('tx2Title')}</h1>
        <a class="btn-quiet no-print" href="#/stocks" aria-label={t('tx2Back')}>✕</a>
      </div>
      <AnimalScene animal="squirrel" mood={squirrelMood(yearDeds)} />
      <p class="muted small tax-disclaimer" role="note">{t('tx2Disclaimer')}</p>

      <div class="qa-panel no-print">
        <label class="field">{t('tx2Year')}
          <select value={String(year)} onChange={(e) => setYear(Number((e.currentTarget as HTMLSelectElement).value))}>
            {years.map((y) => <option key={y} value={String(y)}>{t('tx2YearOpt', y + 543, y)}</option>)}
          </select>
        </label>
        <label class="field">{t('tx2Month')}
          <select value={String(month)} onChange={(e) => setMonth(Number((e.currentTarget as HTMLSelectElement).value))}>
            <option value="0">{t('tx2AllYear')}</option>
            {strings.monthShort.map((n, i) => <option key={n} value={String(i + 1)}>{n}</option>)}
          </select>
        </label>
      </div>

      <h2 class="section-title" data-testid="tax-heading">{heading}</h2>

      <section aria-label={heading}>
        <Line label={t('tx2DivUS')} a={ty.dividendsUS.netThb} incomplete={ty.dividendsUS.incomplete} testId="tax-div-us"
          note={`${t('tx2Gross')} ${baht(ty.dividendsUS.grossThb)} · ${t('tx2Wht')} ${baht(ty.dividendsUS.whtThb)}`} />
        <RowList rows={divRows(ty.dividendsUS)} open={printing} />
        <Line label={t('tx2DivTH')} a={ty.dividendsTH.netThb} incomplete={ty.dividendsTH.incomplete} testId="tax-div-th"
          note={`${t('tx2Gross')} ${baht(ty.dividendsTH.grossThb)} · ${t('tx2Wht')} ${baht(ty.dividendsTH.whtThb)}`} />
        <RowList rows={divRows(ty.dividendsTH)} open={printing} />
        <Line label={t('tx2RealUS')} a={ty.realizedUS.gainThb} incomplete={ty.realizedUS.incomplete} signed note={methodLabel} testId="tax-real-us" />
        <RowList rows={realRows(ty.realizedUS)} open={printing} />
        <Line label={t('tx2RealTH')} a={th.gainThb} incomplete={th.incomplete} signed note={`${methodLabel} · ${t('tx2ThExempt')}`} testId="tax-real-th" />
        <RowList rows={realRows(th)} open={printing} />
        <Line label={t('tx2Free')} a={ty.freeSharesThb.total} incomplete={ty.freeSharesThb.incomplete} testId="tax-free" />
        <Line label={t('tx2Fx')} a={ty.fxGainThb.total} incomplete={ty.fxGainThb.incomplete} signed testId="tax-fx" />
        <Line label={t('tx2Fees')} a={ty.feesThb.total} incomplete={ty.feesThb.incomplete} testId="tax-fees" />
      </section>

      <section aria-labelledby="tax-rem-h">
        <h2 id="tax-rem-h" class="section-title">{t('tx2RemitTitle')}</h2>
        {ty.remittances.length === 0 ? <p class="muted">{t('tx2RemitNone')}</p> : (
          <ul class="rows">{ty.remittances.map((r) => <RemittanceItem key={r.eventId} r={r} dateOf={dateOf} force={printing} />)}</ul>
        )}
        {ty.withdrawals.length > 0 && (
          <>
            <h3 class="section-title">{t('tx2WdTitle')}</h3>
            <ul class="rows">
              {ty.withdrawals.map((w) => (
                <li key={w.eventId} class="row small"><span>{thaiShort(w.date)}{w.incomplete && <span class="badge badge-warn">{t('tx2Incomplete')}</span>}</span>{w.thb ? <Fig a={w.thb} text={baht(w.thb)} /> : <span>—</span>}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="tax-ded-h">
        <h2 id="tax-ded-h" class="section-title">{t('tx2DedTitle')}</h2>
        {deds.length === 0 ? <p class="muted">{t('tx2DedEmpty')}</p> : (
          <ul class="rows">
            {deds.map((d) => (
              <li key={d.type} class="row tax-ded" data-testid={`tax-ded-${d.type}`}>
                <strong>{strings.tx2Types[d.type] ?? d.type}</strong>
                <span>{d.cap === undefined ? `${t('tx2DedUsedOnly', formatBaht(d.total))} · ${t('tx2DedNoCap')}` : t('tx2DedUsed', formatBaht(d.total), formatBaht(d.cap))}</span>
              </li>
            ))}
          </ul>
        )}
        {m && deds.length > 0 && <p class="muted small">{t('tx2DedCapYear')}</p>}
        <a class="btn-quiet no-print" href="#/categories">{t('tx2DedSetup')}</a>
      </section>

      {err && <p class="error" role="alert">{err}</p>}
      <div class="qa-chips no-print">
        <button type="button" class="btn" onClick={exportCsv}>{t('tx2Csv')}</button>
        <button type="button" class="btn-quiet" onClick={() => window.print()}>{t('tx2Print')}</button>
      </div>
      <p class="no-print"><a class="btn-quiet" href="#/stocks">{t('tx2Back')}</a></p>
    </main>
  );
}
