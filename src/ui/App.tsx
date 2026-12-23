import { useEffect } from 'preact/hooks';
import { getConfig } from '../data/api';
import { dbBlocked, loadLocal, startAutoSync, state, sync } from '../data/store';
import { Bills } from './Bills';
import { Budget } from './Budget';
import { Categories } from './Categories';
import { CloseDay } from './CloseDay';
import { CrashGuard } from './CrashGuard';
import { Flash } from './flash';
import { Friends } from './Friends';
import { Goal } from './Goal';
import { Home } from './Home';
import { Pending } from './Pending';
import { Portfolio } from './Portfolio';
import { QuickAdd } from './QuickAdd';
import { route } from './router';
import { StockEventForm } from './StockEventForm';
import { Scan } from './Scan';
import { StockInbox } from './StockInbox';
import { Tax } from './Tax';
import { TaxYear } from './TaxYear';
import { Summary } from './Summary';
import { Settings } from './Settings';
import { t } from './strings';
import { TabBar } from './TabBar';
import { Transactions } from './Transactions';
import { Wallets } from './Wallets';

export function App() {
  useEffect(() => {
    void loadLocal().then(() => (getConfig() ? sync() : undefined)).catch(() => {});
    const stop = startAutoSync();
    return () => { if (typeof stop === 'function') stop(); };
  }, []);

  // key: เปลี่ยนส่วนหลักของแอพแล้วเริ่มใหม่ หน้าที่พังไม่ติดไปหน้าอื่น (หน้าย่อยใช้ key เดียวกับหน้าหลัก ตำแหน่งที่เลื่อนไว้จึงไม่หาย)
  return <><CrashGuard key={section(route.value)} path={route.value}><Page /></CrashGuard><Flash /><TabBar /></>;
}

/** '#/stocks/history' → 'stocks' */
const section = (path: string) => path.replace(/^#\//, '').split(/[/?]/)[0] || 'home';

function Page() {
  // ฐานข้อมูลอัปเกรดไม่ได้เพราะแอพเปิดค้างอยู่ที่อื่น: บอกผู้ใช้แทนการค้างหน้าโหลด
  if (dbBlocked.value && !state.value) return <main class="page"><p class="error" role="alert">{t('dbBlocked')}</p></main>;
  if (route.value === '#/' || route.value === '') return <Home />;
  if (route.value === '#/add' || route.value.startsWith('#/add?')) {
    // key: เปลี่ยนรายการที่แก้ หรือข้อมูลเพิ่งโหลดเสร็จ → เริ่มฟอร์มใหม่ด้วยค่าที่ถูกต้อง
    return <QuickAdd key={`${route.value}|${state.value ? 1 : 0}`} />;
  }
  if (route.value === '#/tx') return <Transactions />;
  if (route.value === '#/categories' || route.value.startsWith('#/categories/')) return <Categories />;
  if (route.value === '#/settings' || route.value.startsWith('#/settings/')) return <Settings />;
  if (route.value === '#/wallets' || route.value.startsWith('#/wallets/')) return <Wallets />;
  if (route.value === '#/pending') return <Pending />;
  if (route.value === '#/friends') return <Friends />;
  if (route.value === '#/bills') return <Bills />;
  if (route.value === '#/stocks/inbox') return <StockInbox />;
  if (route.value === '#/stocks' || /^#\/stocks\/(gain$|history$|hold\/)/.test(route.value)) return <Portfolio />;
  if (route.value === '#/tax' || route.value.startsWith('#/tax/')) return <Tax />;
  if (route.value === '#/stocks/tax') return <TaxYear />;
  if (route.value === '#/stocks/new') return <StockEventForm key="new" />;
  if (route.value.startsWith('#/stocks/edit/')) {
    const id = decodeURIComponent(route.value.slice('#/stocks/edit/'.length));
    return <StockEventForm key={id} id={id} />;
  }
  if (route.value === '#/budget' || route.value.startsWith('#/budget/')) return <Budget />;
  if (route.value === '#/scan') return <Scan />;
  if (route.value === '#/close' || route.value.startsWith('#/close/')) return <CloseDay />;
  if (route.value === '#/goal' || route.value.startsWith('#/goal/')) return <Goal />;
  if (route.value === '#/summary') return <Summary />;
  return (
    <main class="page">
      <p class="muted">{t('comingSoon')}</p>
      <a class="btn" href="#/">{t('backHome')}</a>
    </main>
  );
}
