import { useEffect } from 'preact/hooks';
import { getConfig } from '../data/api';
import { loadLocal, startAutoSync, sync } from '../data/store';
import { Home } from './Home';
import { route } from './router';
import { t } from './strings';

export function App() {
  useEffect(() => {
    void loadLocal().then(() => (getConfig() ? sync() : undefined)).catch(() => {});
    const stop = startAutoSync();
    return () => { if (typeof stop === 'function') stop(); };
  }, []);

  if (route.value === '#/' || route.value === '') return <Home />;
  return (
    <main class="page">
      <p class="muted">{t('comingSoon')}</p>
      <a class="btn" href="#/">{t('backHome')}</a>
    </main>
  );
}
