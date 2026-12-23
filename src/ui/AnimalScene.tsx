import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import './scene.css';
import type { Mood } from './sceneMood';
import { theme, type Animal } from './theme';

/* ภาพส่งออกจาก mockups/my-financial-mascots.html: โหลดเฉพาะฉากที่ใช้ และเฉพาะธีมสีตามสัตว์ */
const DRAWINGS: Record<Animal, () => Promise<{ default: string }>> = {
  otter: () => import('./scenes/otter.svg?raw'),
  beaver: () => import('./scenes/beaver.svg?raw'),
  owl: () => import('./scenes/owl.svg?raw'),
  squirrel: () => import('./scenes/squirrel.svg?raw'),
};

/** short = ฉากเตี้ย สำหรับหน้าที่ต้องเหลือที่ให้รายการข้างล่าง */
export function AnimalScene(props: { animal: Animal; mood: Mood; short?: boolean }) {
  return theme.value === 'animals' ? <Scene {...props} /> : null;
}

function Scene({ animal, mood, short }: { animal: Animal; mood: Mood; short?: boolean }) {
  const [svg, setSvg] = useState('');
  const [away, setAway] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    DRAWINGS[animal]().then((m) => { if (alive) setSvg(m.default); }, () => { /* โหลดภาพไม่ได้: เหลือข้อความ ตัวเลขในหน้าไม่กระทบ */ });
    return () => { alive = false; };
  }, [animal]);

  // เลื่อนพ้นจอแล้วหยุดเคลื่อนไหว ประหยัดแบต
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !box.current) return;
    const io = new IntersectionObserver(([e]) => setAway(!e.isIntersecting));
    io.observe(box.current);
    return () => io.disconnect();
  }, []);

  useLayoutEffect(() => {
    art.current?.querySelectorAll<SVGElement>('.pile > g').forEach((g, i) => { g.style.display = i < (mood.acorns ?? 0) ? '' : 'none'; });
  }, [svg, mood.acorns]);

  return (
    <div ref={box} class={`scene no-print ${mood.cls} ${away ? 'away' : ''} ${short ? 'short' : ''}`} data-animal-scene={animal} style={{ '--drop': String(1 - (mood.water ?? 1)) }}>
      <div ref={art} class="scene-art" dangerouslySetInnerHTML={{ __html: svg }} />
      <p class="scene-say">{mood.text}</p>
    </div>
  );
}
