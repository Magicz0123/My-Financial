import { useEffect } from 'preact/hooks';
import { getConfig } from '../data/api';
import { loadLocal, startAutoSync, sync } from '../data/store';
import { Bills } from './Bills';
import { Friends } from './Friends';
import { Home } from './Home';
import { Pending } from './Pending';
import { QuickAdd } from './QuickAdd';
import { route } from './router';
import { t } from './strings';
import { Wallets } from './Wallets';

export function App() {
  useEffect(() => {
    void loadLocal().then(() => (getConfig() ? sync() : undefined)).catch(() => {});
    const stop = startAutoSync();
    return () => { if (typeof stop === 'function') stop(); };
  }, []);

  if (route.value === '#/' || route.value === '') return <Home />;
  if (route.value === '#/add') return <QuickAdd />;
  if (route.value === '#/wallets') return <Wallets />;
  if (route.value === '#/pending') return <Pending />;
  if (route.value === '#/friends') return <Friends />;
  if (route.value === '#/bills') return <Bills />;
  return (
    <main class="page">
      <p class="muted">{t('comingSoon')}</p>
      <a class="btn" href="#/">{t('backHome')}</a>
    </main>
  );
}
