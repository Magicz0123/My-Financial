import { getConfig } from '../data/api';
import { dbBlocked, state } from '../data/store';
import { Icon, type IconName } from './Icon';
import { route } from './router';
import { configVersion } from './Setup';
import { t } from './strings';
import { theme } from './theme';

const isForm = (p: string) => /^#\/(add($|\?)|scan$|stocks\/(new$|edit\/))/.test(p);

/** หน้าย่อยของพอร์ตและเป้าหมายยังนับเป็นแท็บเดิม */
const tabOf = (p: string) => (/^#\/stocks\/(gain$|history$|hold\/)/.test(p) ? '#/stocks' : p.startsWith('#/goal/') ? '#/goal' : /^#\/budget($|\/)/.test(p) ? '#/tx' : /^#\/(tax\/|stocks\/tax$)/.test(p) ? '#/tax' : /^#\/close($|\/)/.test(p) ? '#/' : p);

/** เมนูล่าง เฉพาะธีมสีตามสัตว์ (ธีมเดิมใช้เมนูในหน้าแรก) หน้าฟอร์มไม่แสดง เพื่อไม่ให้กดพลาดระหว่างกรอก */
export function TabBar() {
  void configVersion.value;
  const path = route.value || '#/';
  if (theme.value !== 'animals' || !getConfig() || isForm(path) || (dbBlocked.value && !state.value)) return null;
  const tabs: [string, string, IconName][] = [
    ['#/', t('tabHome'), 'home'], ['#/tx', t('tabTx'), 'list'], ['#/stocks', t('tabStocks'), 'chart'],
    ['#/goal', t('tabGoal'), 'flag'], ['#/tax', t('tabTax'), 'acorn'],
  ];
  return (
    <nav class="tabs no-print" aria-label={t('tabsLabel')}>
      {tabs.map(([href, label, icon]) => (
        <a key={href} href={href} aria-current={tabOf(path) === href ? 'page' : undefined}><Icon name={icon} /><span>{label}</span></a>
      ))}
    </nav>
  );
}
