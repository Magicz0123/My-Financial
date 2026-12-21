# เฟส 2 — ส่วนหุ้น: แผนการสร้าง

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ติดตามหุ้นไทย/อเมริกาจาก Dime! — ป้อนสลิปผ่านรอตรวจ, เห็นกำไรที่แท้จริงเป็นบาท, ปันผล, สรุปภาษีรายปี/ลดหย่อน และส่งออก

**Architecture:** รายการดิบ (`StockEvent`) เก็บใน IndexedDB + ชีต ผ่าน outbox/sync เดิม ตัวเลขทั้งหมดคำนวณใหม่จากรายการดิบด้วยฟังก์ชันบริสุทธิ์ใน `src/stocks/` (ก้อนดอลลาร์ FIFO + ต้นทุนหุ้นเฉลี่ย) Apps Script เพิ่ม 2 action: อ่านรูปสลิปด้วย Gemini (ผลไปกล่องรอตรวจ ไม่ลงบัญชีเอง) และอ่านแท็บราคา (`GOOGLEFINANCE`)

**Tech Stack:** เหมือนเฟส 1 (Vite 5, TS, Preact 10, @preact/signals v1, idb, Vitest + jsdom + fake-indexeddb, Apps Script V8) + Gemini API (key ใน Script Properties) + `BigInt` สำหรับทศนิยม/เศษส่วนแบบตรงเป๊ะ (ไม่เพิ่มไลบรารี)

**Spec:** `docs/superpowers/specs/2026-12-21-stocks-design.md` (ต่อยอดจาก `2026-12-21-finance-pwa-design.md` — อ่านทั้งคู่)

**ต้องทำหลังเฟส 1 เสร็จ** (ใช้ store/outbox/router/strings/styles/สลับหน้า Dashboard ของเฟส 1)

## Global Constraints

- ทุกข้อใน Global Constraints ของ `docs/superpowers/plans/2026-12-21-phase1-core.md` ยังใช้ (เวลาไทย, สตางค์, ไม่มี API key ใน PWA, UI ไทยผ่าน strings, ธีมป่าและทุ่งข้าวสาลี)
- **ตัวเลขหุ้นตรงเป๊ะ ไม่ปัด** (สเปกหุ้นข้อ 2.4): จำนวนหุ้น ราคา ดอลลาร์ ค่าธรรมเนียม เรท เก็บเป็นสตริงทศนิยมตามสลิปทุกหลัก (`Dec`); ค่าที่คำนวณเป็นเศษส่วนแบบตรงเป๊ะ (`Q` = BigInt num/den) ห้าม float; **ปัดเฉพาะตอนแสดงผล** (`fmtQ`) — ต้นทุนเป็นดอลลาร์และบาทไม่ปัดเลย; เงินบาทของแอพหลักยังเป็นสตางค์
- AI ไม่เขียน `stock_events` เอง — ผลอ่านสลิปไปที่ `stock_inbox` เท่านั้น ผู้ใช้ยืนยันแล้วจึงสร้าง event
- ไม่มีสูตรในแท็บข้อมูลของชีต (ยกเว้นแท็บ `prices`)
- หน้าภาษีแสดงตัวเลขอย่างเดียว ไม่คำนวณภาษีที่ต้องจ่าย มีข้อความ "ใช้ประกอบการยื่นภาษี ควรตรวจกับสรรพากรหรือนักบัญชี"
- ปันผล/เงินเข้าออก Dime! **ไม่กระทบงบรายวัน** และไม่สร้างรอโอนออม 15%

## Review Focus

1. **ป้อนสลิปไม่เรียงวัน / ป้อนซ้ำ** → ผลคำนวณต้องเท่ากับป้อนเรียงวัน และสลิปซ้ำต้องถูกเตือน — Task 2 (`order-independent`), Task 7 (`duplicate warning`)
2. **สลิปแลกเงินหายบางใบ** (ซื้อหุ้นเกินดอลลาร์ที่มี) → ไม่ติดลบเงียบ ใช้เรทรายวันชั่วคราวพร้อมเตือน — Task 2
3. **เศษหุ้น ~7 ตำแหน่ง × ราคา** สะสมหลายร้อยรายการต้องตรงเป๊ะ และขายครบทุกหุ้นแล้วต้นทุนที่ตัดออกรวม = ต้นทุนจริงพอดี — Task 1, Task 2
4. **แตกหุ้นแล้วขายบางส่วน** ต้นทุนเฉลี่ยต้องถูก — Task 2
5. **ราคา/เรทดึงไม่ได้ (#N/A)** → หน้าพอร์ตยังแสดงด้วยราคาล่าสุด + เวลา ไม่พัง — Task 8

---

### Task 1: ชนิดข้อมูลและเลขแบบตรงเป๊ะ

**Files:** Create `src/stocks/types.ts`, `src/stocks/num.ts`, `src/stocks/num.test.ts`

**Interfaces:**
- Produces:
  - `type Dec = string` — ทศนิยมตามสลิป เช่น `'0.0153334'` (ตรวจรูปแบบด้วย `parseDec`); `type Market = 'US'|'TH'`
  - `interface Q { n: bigint; d: bigint }` — เศษส่วนแบบตรงเป๊ะ (d > 0, ทอนเป็นอย่างต่ำเสมอ)
  - `parseDec(text: string): Dec | null` — ตัด comma/ช่องว่าง, รับเลขทศนิยมได้ไม่จำกัดหลัก, ไม่ใช่ตัวเลข → null
  - `q(x: Dec | number | bigint): Q`, `add/sub/mul/div(a: Q, b: Q): Q`, `cmp(a: Q, b: Q): -1|0|1`, `isZero(a: Q)`
  - `fmtQ(a: Q, places: number): string` — ปัด half-up **เพื่อแสดงผลเท่านั้น**; `qToDecExact(a: Q): Dec | null` (คืน null ถ้าไม่ใช่ทศนิยมจำกัด)
  - `toSatangForBudget(a: Q): Satang` — ใช้เฉพาะตอนส่งยอดเข้าแอพหลัก (เช่นโอนเข้า Dime!) ปัด half-up
  - `type StockEventKind = 'fx_buy'|'fx_sell'|'deposit'|'withdraw'|'buy'|'sell'|'dividend'|'split'|'free_share'`
  - `interface StockEvent { id; date: DateStr; kind; market?: Market; symbol?: string /* 'NASDAQ:AAPL' | 'PTT' */; shares?: Dec; price?: Dec; amount?: Dec /* ยอดที่ Dime! หักจริง/ได้จริงในสกุลของรายการ ถ้าสลิปมี */; thb?: Dec; usd?: Dec; rate?: Dec /* บาทต่อ 1 ดอลลาร์ */; rateSource?: 'slip'|'daily'; commission?: Dec; vat?: Dec; otherFee?: Dec; feeCurrency?: 'USD'|'THB'; promoFree?: boolean; gross?: Dec; whtRate?: Dec /* '0.15' */; wht?: Dec; net?: Dec; companyTaxRate?: Dec; ratioFrom?: Dec; ratioTo?: Dec; walletId?: string; orderRef?: string; estimated?: boolean; note?: string; createdAt: string; deleted?: boolean }`
  - `interface InboxItem { id; createdAt; status: 'review'|'confirmed'|'discarded'; draft: Partial<StockEvent>; warnings: string[]; imageHash: string }`

- [ ] **Step 1: เทสต์ที่ล้ม** `num.test.ts`
```ts
expect(fmtQ(mul(q('0.0153334'), q('186.52')), 9)).toBe('2.859985768')   // ตรงทุกหลัก
expect(qToDecExact(mul(q('0.0153334'), q('186.52')))).toBe('2.859985768')
expect(qToDecExact(mul(q('2.859985768'), q('34.88')))).toBe('99.75630358784')   // ต้นทุนบาทไม่ปัด
expect(fmtQ(q('99.75630358784'), 2)).toBe('99.76')                       // ปัดเฉพาะแสดงผล
expect(parseDec('1,234.5')).toBe('1234.5'); expect(parseDec('abc')).toBeNull()
// แบ่งต้นทุน 3 ส่วนเท่ากันแล้วรวมกลับ = เท่าเดิมพอดี
const c = q('10'); const third = div(c, q(3)); expect(cmp(add(add(third, third), third), c)).toBe(0)
// รวม 0.0000001 จำนวน 1,000,000 ครั้ง = 0.1 พอดี
```
- [ ] **Step 2:** `npx vitest run src/stocks/num.test.ts` → FAIL (module not found) · **Step 3:** เขียน · **Step 4:** PASS
- [ ] **Step 5: Commit** `feat(stocks): types and exact decimal math`

---

### Task 2: เครื่องคำนวณบัญชีหุ้น (ก้อนดอลลาร์ FIFO + ต้นทุนเฉลี่ย)

**Files:** Create `src/stocks/ledger.ts`, `src/stocks/ledger.test.ts`

**Interfaces:**
- Consumes: Task 1
- Produces: `computeLedger(events: StockEvent[], dailyRate: (date: DateStr) => Dec | null): Ledger`
  - `interface UsdLot { sourceId; date; usdLeft: Q; thbCostLeft: Q; estimated: boolean }`
  - `interface Holding { market; symbol; shares: Q; costNative: Q; costThb: Q; freeShares: Q }` (ต้นทุนเฉลี่ย = cost ÷ shares — แสดงผลเท่านั้น)
  - `interface Realized { eventId; date; market; symbol; proceedsNative: Q; costNative: Q; gainNative: Q; proceedsThb: Q; costThb: Q; gainThb: Q }`
  - `interface FxRealized { eventId; date; usd: Q; thbCost: Q; thbReceived: Q; gainThb: Q; lots: { sourceId; usd: Q; thbCost: Q }[] }`
  - `interface DividendRow { eventId; date; market; symbol; gross: Q; wht: Q; net: Q; grossThb: Q; whtThb: Q; netThb: Q; estimated }`
  - `interface Ledger { holdings: Holding[]; usdLots: UsdLot[]; realized: Realized[]; fx: FxRealized[]; dividends: DividendRow[]; feesThb: { date; thb: Q }[]; warnings: { eventId; code: 'missing_fx'|'oversell'|'rate_estimated'|'amount_mismatch' }[] }`
- กติกา (สเปกหุ้นข้อ 5): เรียงตาม (date, createdAt) ข้าม `deleted`; buy US ใช้ก้อนเก่าสุดก่อน — ขาดดอลลาร์ → ส่วนที่ขาดคิดเรทรายวัน + warning `missing_fx`; sell/dividend US → ก้อนใหม่ต้นทุน = เงินสุทธิ × (rate ?? dailyRate(date)) แบบตรงเป๊ะ; ต้นทุนการซื้อ = `amount` จากสลิปถ้ามี (ต่างจาก price×shares เกิน 0.01 → warning `amount_mismatch`) ไม่งั้น price×shares; ขายบางส่วนตัดต้นทุน = ต้นทุนรวม × หุ้นที่ขาย ÷ หุ้นทั้งหมด (เศษส่วน) ขายครบ = ตัดต้นทุนที่เหลือทั้งหมด; fx_sell ใช้ก้อนเก่าสุดก่อน; buy fee = commission+vat+otherFee (แปลงเป็นสกุลรายการถ้า feeCurrency ต่าง) บวกต้นทุน; sell fee หักจากเงินขาย; split คูณจำนวนหุ้น ต้นทุนเท่าเดิม; free_share ต้นทุน 0; sell เกินที่ถือ → ขายเท่าที่มี + warning `oversell`

- [ ] **Step 1: เทสต์ที่ล้ม** `ledger.test.ts` (ตัวเลขชุดเล็กคิดมือได้)
```ts
it('buy uses the oldest USD lot first', ...)        // fx_buy $100@32, fx_buy $100@35, buy $150 → costThb = 3200+1750 = ฿4,950.00
it('average cost and realized gain', ...)           // buy 10@$10, buy 10@$20, sell 10@$30 fee $1 → gainNative = $299 - $150 = $149
it('sale proceeds become a new lot at that day rate', ...)
it('fx_sell splits cost and fx gain FIFO', ...)     // lot $100@32 → fx_sell $100 for ฿3,400 → gainThb ฿200
it('split keeps total cost', ...)                   // 2 shares cost $100, split 1→10, sell 10 → cost $50
it('free share has zero cost', ...)
it('missing fx lot warns and uses daily rate', ...)
it('oversell warns and never goes negative', ...)
it('order-independent', ...)                        // shuffle events → same Ledger
it('selling all shares in 3 parts removes exactly the total cost', ...)  // 0.0153334 หุ้น ขาย 3 ครั้ง → Σ costNative = ต้นทุนรวมพอดี
it('slip amount wins over price x shares and warns on mismatch', ...)
it('TH trades need no fx', ...)                     // buy PTT 100@33.50 + commission/vat → costThb includes fees
it('dividend net-only slip is marked estimated', ...)
```
- [ ] **Step 2:** FAIL · **Step 3:** เขียน · **Step 4:** PASS
- [ ] **Step 5: Commit** `feat(stocks): ledger with FIFO USD lots and average cost`

---

### Task 3: พอร์ตและกำไรที่แท้จริง

**Files:** Create `src/stocks/portfolio.ts`, `src/stocks/portfolio.test.ts`

**Interfaces:**
- Consumes: `Ledger`
- Produces: `portfolioSummary(ledger: Ledger, prices: Record<string, { price: Dec; at: string } | undefined>, usdThbNow: Dec | null): Portfolio`
  - `interface Part { valueThb: Q; costThb: Q; gainThb: Q; pct: Q /* gain ÷ cost */ }`
  - `interface Portfolio { total: Part & { fromPriceThb: Q; fromFxThb: Q; realizedThb: Q; dividendsNetThb: Q }; th: Part; us: Part; usdCash: Part; rows: { symbol; market; shares: Q; avgCostNative: Q; lastPrice?: Dec; priceAt?; valueThb?: Q; gainThb?: Q; pct?: Q }[]; stale: string[] }`
- สูตร: สเปกหุ้นข้อ 5.3; ราคาไม่มี → แถวนั้นไม่มี value และอยู่ใน `stale`, total คิดเฉพาะที่มีราคา (ระบุใน UI ภายหลัง)

- [ ] **Step 1: เทสต์ที่ล้ม**
```ts
it('true profit includes realized, dividends and fx', ...)
it('splits gain into price part and fx part', ...)   // หุ้นราคาเท่าเดิม เรทขึ้น 32→35 → fromPrice 0, fromFx > 0
it('usd cash is its own part valued at the current rate', ...)
it('missing price lists the symbol as stale', ...)
```
- [ ] **Step 2–4:** FAIL → เขียน → PASS · **Step 5: Commit** `feat(stocks): portfolio and true profit`

---

### Task 4: สรุปภาษีรายปี, เงินเข้าไทย และลดหย่อน

**Files:** Create `src/stocks/tax.ts`, `src/stocks/tax.test.ts`, `src/core/deductions.ts`, `src/core/deductions.test.ts`; Modify `src/core/types.ts` (Category: `deductionType?: string`; Settings: `deductionCaps?: Record<string, Satang>`)

**Interfaces:**
- Consumes: `Ledger`, phase-1 `Tx`, `Category`
- Produces:
  - `taxYear(ledger: Ledger, events: StockEvent[], year: number): TaxYear` — `{ dividendsUS, dividendsTH: {grossThb, whtThb, netThb, rows}, realizedUS, realizedTH /* note 'generally_exempt' */, fxGainThb, freeSharesThb, feesThb, remittances: { eventId; date; thb: Q; parts: { source: 'dividend'|'sale'|'unused_usd'; principalThb: Q; gainThb: Q; from: string[] }[] }[] }`
  - `deductionsYear(txs: Tx[], categories: Category[], caps: Record<string, Satang>, year: number): { type; total: Satang; cap?: Satang }[]`
- กติกาเงินเข้าไทย (สเปกหุ้นข้อ 9): ดอลลาร์ใน `fx_sell` จับที่มาตามลำดับ — ปันผล = gain ทั้งก้อน, เงินจากการขาย = แยกตาม Realized ตามลำดับวันที่, ดอลลาร์ไม่เคยลงทุน = principal + fx gain; `withdraw` เข้าธนาคารในปีนั้นคือเงินที่นำเข้า

- [ ] **Step 1: เทสต์ที่ล้ม**
```ts
it('year totals split US and TH dividends with WHT', ...)
it('remittance of sale money splits principal and gain', ...)
it('remittance of unused usd is principal plus fx gain', ...)
it('only the chosen tax year is counted', ...)
it('deductions sum tagged expense categories and show caps', ...)
```
- [ ] **Step 2–4** · **Step 5: Commit** `feat(stocks): tax year summary and deductions`

---

### Task 5: Apps Script — ตารางใหม่, ราคา, อ่านสลิปด้วย Gemini

**Files:** Modify `apps-script/Repo.js` (LIST_TABLES + `stock_events`, `stock_inbox`), `apps-script/Code.js` (actions `prices`, `readSlips`); Create `apps-script/Gemini.js`, `apps-script/Prices.js`; Test `tests/apps-script/stocks.test.ts`

**Interfaces:**
- `{action:'prices', symbols: string[], dates: DateStr[]}` → `{ok:true, prices: Record<symbol,{price, at}>, usdThb: {now: Dec|null, at}, daily: Record<DateStr, Dec|null>}` — เขียนสูตร `GOOGLEFINANCE` ลงแท็บ `prices` (แถวละสัญลักษณ์/วันที่) แล้วอ่านค่า; `#N/A` → null
- `{action:'readSlips', images: {name, mime, base64}[]}` (สูงสุด 10 รูป/คำขอ) → สร้างแถว `stock_inbox` ต่อรูป `{ok:true, items: InboxItem[]}`; Gemini key จาก `PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY')`; ใช้ JSON schema output; รูปเดิม (imageHash = SHA-256) → คืนรายการเดิม ไม่สร้างซ้ำ; Gemini ล้มเหลว → item `status:'review'`, warnings `['ai_failed']`, draft ว่าง
- prompt ระบุ: ชนิดสลิป Dime! (ซื้อ/ขาย/ปันผล/แลกเงิน/ฝาก/ถอน), ฟิลด์ตาม `StockEvent`, ช่องที่อ่านไม่ออกให้เป็น null (ห้ามเดา 0)

- [ ] **Step 1: เทสต์ที่ล้ม** (mock `UrlFetchApp`, `SpreadsheetApp` แบบ fake ที่มีใน `tests/apps-script/`)
```ts
it('prices returns null for #N/A instead of failing', ...)
it('readSlips stores AI output only in stock_inbox', ...)
it('same image twice returns the existing inbox item', ...)
it('gemini error yields a review item with ai_failed', ...)
it('unreadable fee stays null and adds fee_unread warning', ...)
```
- [ ] **Step 2–4** · **Step 5: Commit** `feat(backend): stock tables, prices and slip reading`

---

### Task 6: ชั้นข้อมูลหุ้น

**Files:** Modify `src/data/store.ts` (TABLES + `stock_events`, `stock_inbox`; IDB version +1), `src/data/api.ts` (action union + `prices`, `readSlips`), `src/core/types.ts` (`WalletRole` + `'investment'`); Create `src/data/stocks.ts`, `src/data/stocks.test.ts`

**Interfaces:**
- Produces: `saveStockEvent(e: StockEvent)`, `confirmInbox(item: InboxItem, edited: StockEvent)` (สร้าง event id = `se-<inboxId>` แล้ว inbox `confirmed` — ทำซ้ำได้ไม่ซ้ำ), `discardInbox(id)`, `uploadSlips(files: File[]): Promise<InboxItem[]>` (แบ่งชุดละ 10), `refreshPrices(): Promise<void>` → signal `prices`, `ledger = computed(() => computeLedger(...))`, `isDuplicate(draft): StockEvent | null` (orderRef หรือ hash สำรอง)
- `deposit`/`withdraw` ที่ยืนยันแล้วสร้าง phase-1 `transfer` tx ระหว่างกระเป๋าธนาคารกับกระเป๋า `investment` ด้วย id `st-<eventId>` (ไม่ใช่รายจ่าย/รายรับ)

- [ ] **Step 1: เทสต์ที่ล้ม**
```ts
it('confirm twice creates one event', ...)
it('deposit confirm creates a transfer, not an expense', ...)
it('dividend does not create savings15 pending', ...)
it('duplicate orderRef is detected', ...)
it('old IDB version upgrades without losing phase-1 data', ...)
```
- [ ] **Step 2–4** · **Step 5: Commit** `feat(data): stock events, inbox and prices`

---

### Task 7: หน้ารอตรวจหุ้น (อัปโหลดหลายรูป)

**Files:** Create `src/ui/StockInbox.tsx`, `src/ui/StockInbox.test.tsx`; Modify `src/ui/App.tsx` (route `#/stocks/inbox`), `src/ui/strings/th.ts`, `src/ui/styles.css`

พฤติกรรม: ปุ่มเลือกรูป (`multiple`, `accept="image/*"`) → แสดงความคืบหน้า → รายการแต่ละใบแสดงฟิลด์ตามชนิด แก้ได้ทุกช่อง (ตัวเลขด้วย `parseDec` เก็บทุกหลักตามที่พิมพ์), ป้าย "ประมาณ"/"ไม่มีค่าธรรมเนียม"/"อ่านค่าธรรมเนียมไม่ออก"/"ซ้ำกับรายการวันที่ …", ปุ่ม "ยืนยันทั้งหมดที่ไม่มีเตือน", ยืนยันทีละรายการ, ทิ้ง; useRef กันกดซ้ำ

- [ ] **Step 1: เทสต์ที่ล้ม**
```ts
it('confirm all skips items with warnings', ...)
it('editing a field before confirm saves the edited value', ...)
it('duplicate is shown and not confirmed by confirm all', ...)
it('unreadable fee blocks confirm until filled (0 allowed when typed)', ...)
```
- [ ] **Step 2–4** · **Step 5: Commit** `feat(ui): stock inbox`

---

### Task 8: หน้าพอร์ต + การ์ดหน้าสรุป + เพิ่ม/แก้รายการเอง

**Files:** Create `src/ui/Portfolio.tsx`, `src/ui/StockEventForm.tsx`, tests; Modify Dashboard (การ์ดหุ้น), `App.tsx` (`#/stocks`, `#/stocks/new`, `#/stocks/edit/:id`)

พฤติกรรม: ตามแบบ `W_Stocks` บน canvas (ธีมเดิม): มูลค่ารวม, กำไรที่แท้จริง + % (เครื่องหมาย +/− ไม่ใช้สีอย่างเดียว), แยกส่วนราคา/ค่าเงิน, 3 ส่วน (ไทย/อเมริกา/ดอลลาร์), รายการถือ, แท็บประวัติ, "ราคา ณ HH:MM", refresh ตอนเปิด + ทุก 15 นาที (ยกเลิกเมื่อออกจากหน้า), ราคาเก่ากว่า 1 วันทำการ → ปุ่มกรอกราคาเอง, เตือน `missing_fx`/`oversell`; ฟอร์มเพิ่ม/แก้ทุกชนิดรวม split; การ์ดหน้าสรุป: มูลค่า + กำไรที่แท้จริง + % แตะเข้า `#/stocks`; **ไม่แสดงบนหน้าแรก**

- [ ] **Step 1: เทสต์ที่ล้ม**
```ts
it('shows true profit with sign and percent', ...)
it('price failure keeps last price with its time', ...)
it('refresh timer stops after leaving the page', ...)
it('home screen has no stock card', ...)
it('split form updates shares and keeps cost', ...)
```
- [ ] **Step 2–4** · **Step 5: Commit** `feat(ui): portfolio and dashboard card`

---

### Task 9: หน้าภาษี, ลดหย่อน, ส่งออก CSV/PDF

**Files:** Create `src/ui/TaxYear.tsx`, `src/ui/export.ts`, tests; Modify Categories (ป้ายลดหย่อน), Settings (เพดานลดหย่อน), `styles.css` (`@media print`)

พฤติกรรม: เลือกปี/เดือน, แสดงทุกบรรทัดของ `taxYear` + `deductionsYear` พร้อมข้อความกำกับ (TH realized "โดยทั่วไปได้รับยกเว้นสำหรับบุคคลธรรมดา", ข้อความปรึกษาผู้รู้), เงินเข้าไทยกดดูที่มาแต่ละก้อนได้; ปุ่ม **ส่งออก CSV** (`toCsv(rows)` → Blob ดาวน์โหลด, UTF-8 BOM ให้ Excel อ่านไทยได้) และ **พิมพ์ / บันทึก PDF** (`window.print()` บนหน้าจัดพิมพ์)

- [ ] **Step 1: เทสต์ที่ล้ม**
```ts
it('csv has BOM, header row and Thai text', ...)
it('month filter limits rows to that month', ...)
it('remittance row expands to its sources', ...)
it('deduction shows used of cap', ...)
it('csv exports full-precision values, screen shows rounded', ...)
```
- [ ] **Step 2–4** · **Step 5: Commit** `feat(ui): tax year, deductions and export`

---

### Task 10: คู่มือตั้งค่าภาษาไทย + ทดสอบจริง

**Files:** Create `docs/guide-phase2-stocks-th.md`

- [ ] **Step 1:** เขียนคู่มือ: ตั้ง `GEMINI_API_KEY` ใน Script Properties, deploy เวอร์ชันใหม่ของ Apps Script, สร้างกระเป๋า Dime! (ลงทุน), ป้อนสลิปเก่าเป็นชุด (เรียงอัลบั้ม, ชุดละไม่เกิน 10), ตรวจรายการที่มีเตือน, ทดสอบ `=GOOGLEFINANCE("PTT:BKK")` และ `=GOOGLEFINANCE("CURRENCY:USDTHB")` ในชีต
- [ ] **Step 2: ส่งต่อผู้ใช้ (ทำเองไม่ได้)** — ผู้ใช้ทำตามคู่มือบนบัญชีจริง; ผลทดสอบหุ้นไทยบันทึกในคู่มือ (ใช้ได้ / ใช้ไม่ได้ → ใช้ราคากรอกเอง)
- [ ] **Step 3: Commit** `docs: phase 2 stocks guide`
