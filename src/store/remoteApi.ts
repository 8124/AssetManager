/**
 * 本地后端（/api/ledger）的调用封装。
 *
 * - token 存 localStorage，随每个请求放在 x-auth-token 头里
 * - 401 统一处理：清 token + 抛 AuthError，由上层（登录页）接管
 * - 没有后端（静态部署 / 服务没起）时，ping 会 reject，调用方据此退回本地模式
 */

const API_BASE = '/api/ledger';
const TOKEN_KEY = '__app_auth_token';

/** 鉴权失败（需要重新输口令） */
export class AuthError extends Error {
  constructor(message = '登录已过期') {
    super(message);
    this.name = 'AuthError';
  }
}

export interface ILedgerMeta {
  id: string;
  name: string;
  fileName: string;
  createdAt: number;
  lastOpenedAt: number;
  updatedAt?: number;
}

export interface IFullLedger {
  meta: ILedgerMeta;
  data: unknown;
  updatedAt: number;
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* 隐私模式忽略 */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15000,
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { 'x-auth-token': token } : {}),
    ...((init.headers as Record<string, string>) || {}),
  };

  const res = await fetch(API_BASE + path, {
    ...init,
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 401) {
    clearToken();
    // 让登录页接管（token 过期 / 在别处被注销）
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('app:auth-expired'));
    }
    throw new AuthError();
  }

  const text = await res.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `请求失败（${res.status}）`;
    throw new Error(message);
  }

  return payload as T;
}

/* ============ 探测 / 鉴权 ============ */

export async function ping(): Promise<{ ok: boolean; storage?: string }> {
  return request<{ ok: boolean; storage?: string }>('/ping', { method: 'GET' }, 2000);
}

export async function login(passcode: string): Promise<string> {
  const res = await request<{ token: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ passcode }),
  });
  setToken(res.token);
  return res.token;
}

/**
 * 校验当前 token。
 * - ok：token 有效
 * - invalid：token 失效（要重新输口令）
 * - offline：后端连不上（网络问题，不是口令问题）
 *
 * 区分这两种情况很重要：后端临时连不上时不能把用户挡在口令页外面，
 * 否则「口令明明对却进不去」。
 */
export async function checkSession(): Promise<'ok' | 'invalid' | 'offline'> {
  try {
    await request<{ ok: boolean }>('/auth/session', { method: 'GET' }, 5000);
    return 'ok';
  } catch (err) {
    return err instanceof AuthError ? 'invalid' : 'offline';
  }
}

export async function logout(): Promise<void> {
  try {
    await request<{ ok: boolean }>('/auth/logout', { method: 'POST' }, 5000);
  } catch {
    // 网络异常也要清掉本地 token
  }
  clearToken();
}

/* ============ 账本 ============ */

export async function list(): Promise<ILedgerMeta[]> {
  const res = await request<{ ledgers: ILedgerMeta[] }>('/list', { method: 'GET' });
  return res.ledgers ?? [];
}

export async function create(name: string, data?: unknown): Promise<IFullLedger> {
  return request<IFullLedger>('/create', {
    method: 'POST',
    body: JSON.stringify({ name, data }),
  });
}

export async function get(id: string): Promise<IFullLedger> {
  return request<IFullLedger>(`/get?id=${encodeURIComponent(id)}`, { method: 'GET' });
}

export async function save(id: string, data: unknown): Promise<{ updatedAt: number }> {
  return request<{ updatedAt: number }>('/save', {
    method: 'PUT',
    body: JSON.stringify({ id, data }),
  });
}

export async function rename(id: string, name: string): Promise<ILedgerMeta> {
  const res = await request<{ meta: ILedgerMeta }>('/rename', {
    method: 'POST',
    body: JSON.stringify({ id, name }),
  });
  return res.meta;
}

export async function remove(id: string): Promise<void> {
  await request<{ ok: boolean }>('/delete', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });
}

export async function version(id: string): Promise<{ updatedAt: number }> {
  return request<{ updatedAt: number }>(`/version?id=${encodeURIComponent(id)}`, { method: 'GET' }, 5000);
}
