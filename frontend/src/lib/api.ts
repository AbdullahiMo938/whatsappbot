// Tiny API client. Adds the saved API token and turns failures into friendly errors.

const TOKEN_KEY = 'wabot.token';

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY),
  set(token: string, remember: boolean) {
    this.clear();
    (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
  },
};

/** Fired when the API says the token is missing or wrong; the app shows the sign-in screen. */
export const AUTH_EVENT = 'wabot:auth-required';

export async function api<T>(path: string, init: RequestInit & { json?: unknown; token?: string } = {}): Promise<T> {
  const { json, token, ...rest } = init;
  const headers = new Headers(rest.headers);
  const t = token ?? tokenStore.get();
  if (t) headers.set('Authorization', `Bearer ${t}`);
  if (json !== undefined) headers.set('Content-Type', 'application/json');

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body });
  } catch {
    throw new ApiError('Cannot reach the bot. Is it running?', 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token === undefined) window.dispatchEvent(new Event(AUTH_EVENT));
    throw new ApiError(body?.error || `Request failed (${res.status})`, res.status, body?.details);
  }
  return body as T;
}

/** Download an API file (e.g. a CSV export) with the saved token. */
export async function downloadFile(path: string, fallbackName: string) {
  const headers = new Headers();
  const t = tokenStore.get();
  if (t) headers.set('Authorization', `Bearer ${t}`);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { headers });
  } catch {
    throw new ApiError('Cannot reach the bot. Is it running?', 0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (res.status === 401) window.dispatchEvent(new Event(AUTH_EVENT));
    throw new ApiError(body?.error || `Download failed (${res.status})`, res.status);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
