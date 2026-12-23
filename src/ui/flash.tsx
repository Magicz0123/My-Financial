import { signal } from '@preact/signals';

const text = signal('');
let timer: ReturnType<typeof setTimeout> | undefined;

/** ข้อความสั้นๆ ด้านล่างจอ หายเองใน 3 วินาทีครึ่ง */
export function flash(msg: string) {
  text.value = msg;
  clearTimeout(timer);
  timer = setTimeout(() => { text.value = ''; }, 3500);
}
export function Flash() {
  return <p class="flash no-print" role="status">{text.value}</p>;
}
