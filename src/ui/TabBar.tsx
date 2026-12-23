import { getConfig } from '../data/api';
import { dbBlocked, state } from '../data/store';
import { Icon, type IconName } from './Icon';
import { route } from './router';
import { configVersion } from './Setup';
import { t } from './strings';
import { theme } from './theme';

const isForm = (p: string) => /^#\/(add($|\?)|stocks\/(new$|edit\/))/.test(p);

/** เมนูล่าง เฉพาะธีมสีตามสัตว์ (ธีมเดิมใช้เมนูในหน้าแรก) หน้าฟอร์มไม่แสดง เพื่อไม่ให้กดพลาดระหว่างกรอก */
export function TabBar() {
  void configVersion.value;
  const path = route.value || '#/';
  if (theme.value !== 'animals' || !getConfig() || isForm(path) || (dbBlocked.value && !state.value)) return null;
  const tabs: [string, string, IconName][] = [
    ['#/', t('tabHome'), 'home'], ['#/tx', t('tabTx'), 'list'], ['#/stocks', t('tabStocks'), 'chart'],
    ['#/summary', t('menuSummary'), 'bars'], ['#/stocks/tax', t('tabTax'), 'acorn'],
  ];
  return (
    <nav class="tabs no-print" aria-label={t('tabsLabel')}>
      {tabs.map(([href, label, icon]) => (
        <a key={href} href={href} aria-current={path === href ? 'page' : undefined}><Icon name={icon} /><span>{label}</span></a>
      ))}
    </nav>
  );
}
