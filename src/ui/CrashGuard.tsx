import { Component, type ComponentChildren } from 'preact';
import { t } from './strings';

/**
 * หน้าไหนวาดไม่สำเร็จ แสดงข้อความพร้อมสาเหตุเฉพาะหน้านั้น
 * ไม่มีตัวนี้ Preact จะทิ้งหน้าที่วาดค้างไว้บนจอ แล้วหน้าถัดไปขึ้นมาซ้อน
 */
export class CrashGuard extends Component<{ path: string; children: ComponentChildren }, { error: unknown; at: string }> {
  state = { error: null as unknown, at: '' };
  componentDidCatch(error: unknown) { console.error(error); this.setState({ error: error ?? new Error('unknown'), at: this.props.path }); }
  render() {
    const { error, at } = this.state;
    if (error === null || at !== this.props.path) // ไปหน้าอื่นแล้ว: วาดตามปกติ
      return this.props.children;
    return (
      <main class="page">
        <section class="panel" role="alert">
          <h1 class="title">{t('crTitle')}</h1>
          <p>{t('crBody')}</p>
          <p class="muted small">{error instanceof Error ? error.message : String(error)}</p>
          <button type="button" class="btn" onClick={() => this.setState({ error: null })}>{t('crRetry')}</button>
          <a class="btn-quiet" href="#/">{t('backHome')}</a>
        </section>
      </main>
    );
  }
}
