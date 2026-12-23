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
  tortoise: () => import('./scenes/tortoise.svg?raw'),
};

const WALK_MS = 1100;
/** ช่วงที่เต่ายืนได้โดยตัวไม่หลุดขอบภาพและไม่ทับธง */
const START = 7;
const FINISH = 88;
/** ครั้งก่อนเต่าอยู่ตรงไหน: กลับมาหลังเติมเงินจะเห็นเต่าเดินต่อจากจุดเดิม */
let lastWalk: number | null = null;

/** short = ฉากเตี้ย สำหรับหน้าที่ต้องเหลือที่ให้รายการข้างล่าง */
export function AnimalScene(props: { animal: Animal; mood: Mood; short?: boolean }) {
  return theme.value === 'animals' ? <Scene {...props} /> : null;
}

function Scene({ animal, mood, short }: { animal: Animal; mood: Mood; short?: boolean }) {
  const [svg, setSvg] = useState('');
  const [away, setAway] = useState(false);
  const [walking, setWalking] = useState(false);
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

  // เต่า: ป้ายที่ผ่านแล้ว คอมที่เส้นชัย และตำแหน่งบนทาง
  useLayoutEffect(() => {
    const root = art.current, walk = mood.walk;
    if (!root || walk === undefined) return;
    root.querySelectorAll<SVGElement>('.pin').forEach((p) => p.classList.toggle('on', walk >= Number(p.dataset.pct)));
    const pc = root.querySelector<SVGElement>('.pc');
    if (pc) pc.style.display = mood.computer ? '' : 'none';
    const road = root.querySelector<SVGPathElement>('.road'), walker = root.querySelector<SVGElement>('.walker');
    if (!road?.getPointAtLength || !walker) return;
    const len = road.getTotalLength();
    const at = (p: number) => { const q = road.getPointAtLength((len * Math.max(START, Math.min(FINISH, p))) / 100); return `translate(${q.x - 14}px, ${q.y + 4}px)`; };
    const from = lastWalk ?? walk;
    lastWalk = walk;
    walker.style.transform = at(walk);
    if (from === walk || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setWalking(true);
    const move = walker.animate(Array.from({ length: 9 }, (_, i) => ({ transform: at(from + ((walk - from) * i) / 8) })), { duration: WALK_MS, easing: 'ease-in-out' });
    move.onfinish = () => setWalking(false);
    return () => { move.cancel(); setWalking(false); };
  }, [svg, mood.walk, mood.computer]);

  return (
    <div ref={box} class={`scene no-print ${mood.cls} ${away ? 'away' : ''} ${short ? 'short' : ''} ${walking ? 'walking' : ''}`} data-animal-scene={animal} style={{ '--drop': String(1 - (mood.water ?? 1)), '--walk': String(mood.walk ?? 0) }}>
      <div ref={art} class="scene-art" dangerouslySetInnerHTML={{ __html: svg }} />
      <p class="scene-say">{mood.text}</p>
    </div>
  );
}
