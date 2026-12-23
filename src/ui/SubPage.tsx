import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Icon, type IconName } from './Icon';

/** หัวหน้าย่อย: ลูกศรย้อนกลับ + ชื่อหน้า */
export function SubHead({ title, back, backLabel }: { title: string; back: string; backLabel: string }) {
  return (
    <div class="qa-head sub-head">
      <a class="back" href={back} aria-label={backLabel}><Icon name="left" /></a>
      <h1 class="title">{title}</h1>
    </div>
  );
}

/** แถวเมนู: ไอคอน ชื่อ ค่าที่ใช้อยู่ตอนนี้ แตะเพื่อเข้าไปแก้ */
export function MenuRow({ href, icon, title, value }: { href: string; icon: IconName; title: string; value: string }) {
  return (
    <li>
      <a href={href}>
        <span class="dot" aria-hidden="true"><Icon name={icon} /></span>
        <span class="list-main">{title}<small>{value}</small></span>
        <Icon name="right" />
      </a>
    </li>
  );
}

/** หน้าย่อยเริ่มที่ด้านบนเสมอ กลับมาหน้าหลักแล้วอยู่ตำแหน่งเดิม */
export function useSubPageScroll(path: string, root: string): void {
  const kept = useRef(0);
  useLayoutEffect(() => {
    const el = document.documentElement;
    el.scrollTop = path === root ? kept.current : 0;
    if (path !== root) return;
    const keep = () => { kept.current = el.scrollTop; };
    window.addEventListener('scroll', keep, { passive: true });
    return () => window.removeEventListener('scroll', keep);
  }, [path]);
}

export function Kv({ k, children, total }: { k: string; children: ComponentChildren; total?: boolean }) {
  return <p class={`kv ${total ? 'kv-total' : ''}`}><span>{k}</span><span>{children}</span></p>;
}
