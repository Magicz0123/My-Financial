/** HTTP ไปยัง Apps Script (text/plain เพื่อไม่ให้เกิด CORS preflight) — ใช้เฉพาะโทเคนของผู้ใช้เอง เก็บในเครื่อง */
export function getConfig(): { apiUrl: string; token: string } | null {
  const apiUrl = localStorage.getItem('fin.apiUrl');
  const token = localStorage.getItem('fin.token');
  return apiUrl && token ? { apiUrl, token } : null;
}

export type ApiAction = 'pull' | 'upsert' | 'prices' | 'readSlips';

export async function callApi(action: ApiAction, body: object = {}): Promise<any> {
  const cfg = getConfig();
  if (!cfg) throw new Error('not_configured');
  const res = await fetch(cfg.apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ token: cfg.token, action, ...body }),
  });
  if (!res.ok) throw new Error(`http_${res.status}`);
  const json = await res.json();
  if (!json || json.ok !== true) throw new Error(json?.error ?? 'server_error');
  return json;
}
