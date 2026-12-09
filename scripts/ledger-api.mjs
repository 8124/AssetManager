/**
 * 账本本地后端（dev / preview 服务的中间件）。
 *
 * 目的：把账本数据从「浏览器 IndexedDB」搬到「Mac 上的 JSON 文件」，
 * 让同一局域网内的电脑和手机共用同一份数据，并且都能增删改。
 *
 * 存储：<项目根>/data/ledgers.json（原子写入 + .bak 备份）
 * 鉴权：<项目根>/data/auth.json（口令只存 sha256(salt:passcode)，不存明文）
 *      请求头 x-auth-token 携带登录后拿到的 token，30 天有效。
 *
 * 接口（挂载在 /api/ledger）：
 *   GET  /ping                 连通性探测（免鉴权，前端据此判断有没有后端）
 *   POST /auth/login           { passcode } → { token }
 *   GET  /auth/session         校验当前 token
 *   POST /auth/logout          注销当前 token
 *   GET  /list                 账本列表（不含数据）
 *   POST /create               { name, data? } → 完整账本
 *   GET  /get?id=              → { meta, data, updatedAt }
 *   PUT  /save                 { id, data } → { updatedAt }
 *   POST /rename               { id, name }
 *   POST /delete               { id }
 *   GET  /version?id=          → { updatedAt }（前端轮询，用来发现别的设备的改动）
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.LEDGER_DATA_DIR || path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'ledgers.json');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

/** 初始口令；之后以 data/auth.json 里的哈希为准，删掉该文件即可重置回这里 */
const DEFAULT_PASSCODE = process.env.LEDGER_PASSCODE || 'baisemianma123';
/**
 * 登录有效期：365 天，且是「滑动」的 —— 按最后一次使用时间算。
 * 也就是同一台设备只要一年内打开过一次，就永远不会再问口令；
 * 只有整整一年没碰过才需要重新输。
 */
const TOKEN_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024 * 1024;

/* ============ 通用工具 ============ */

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function writeJSON(file, value) {
  ensureDir();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function hashPasscode(passcode, salt) {
  return crypto.createHash('sha256').update(`${salt}:${passcode}`).digest('hex');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/* ============ 鉴权 ============ */

function loadAuth() {
  try {
    const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (parsed && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      if (!Array.isArray(parsed.tokens)) parsed.tokens = [];
      return parsed;
    }
  } catch {
    // 文件不存在或损坏 → 重新生成
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const auth = {
    version: 1,
    salt,
    hash: hashPasscode(DEFAULT_PASSCODE, salt),
    tokens: [],
  };
  writeJSON(AUTH_FILE, auth);
  return auth;
}

function saveAuth(auth) {
  writeJSON(AUTH_FILE, auth);
}

function pruneTokens(auth) {
  const now = Date.now();
  // 按最后活跃时间清理：一年没动过的 token 才作废
  auth.tokens = auth.tokens.filter((t) => t && now - (t.lastSeenAt || t.createdAt) < TOKEN_TTL_MS);
}

function tokenFromReq(req) {
  const header = req.headers['x-auth-token'] || req.headers.authorization || '';
  const raw = Array.isArray(header) ? header[0] : header;
  return String(raw || '').replace(/^Bearer\s+/i, '').trim();
}

function isAuthorized(auth, req) {
  const token = tokenFromReq(req);
  if (!token) return false;
  const hit = auth.tokens.find((t) => safeEqual(t.token, token));
  if (!hit) return false;
  // 滑动过期：一年内用过就续期
  if (Date.now() - (hit.lastSeenAt || hit.createdAt) >= TOKEN_TTL_MS) return false;
  hit.lastSeenAt = Date.now();
  return true;
}

/* ============ 账本库 ============ */

function loadDb() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (parsed && Array.isArray(parsed.ledgers)) return parsed;
  } catch {
    // 首次运行 / 文件损坏
  }
  return { version: 1, ledgers: [] };
}

function saveDb(db) {
  ensureDir();
  // 覆盖前留一份备份，避免写到一半断电丢全部数据
  try {
    if (fs.existsSync(DB_FILE)) fs.copyFileSync(DB_FILE, `${DB_FILE}.bak`);
  } catch {
    // 备份失败不阻塞主流程
  }
  writeJSON(DB_FILE, db);
}

function metaOf(ledger) {
  return {
    id: ledger.id,
    name: ledger.name,
    fileName: ledger.fileName || '',
    createdAt: ledger.createdAt,
    lastOpenedAt: ledger.lastOpenedAt,
    updatedAt: ledger.updatedAt,
  };
}

function emptyData() {
  return {
    version: 1,
    asset_records: [],
    asset_exchange_rate: { rate: 7.2, updatedAt: Date.now(), source: 'auto' },
    physical_items: [],
    recordline: [],
  };
}

function createLedgerRecord(name, data) {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name: String(name || '').trim() || '新账本',
    fileName: '',
    createdAt: now,
    lastOpenedAt: now,
    updatedAt: now,
    data: data && typeof data === 'object' ? data : emptyData(),
  };
}

/* ============ 登录失败限速（同一 IP 连续输错会被短暂锁定） ============ */

const loginAttempts = new Map();

function attemptState(ip) {
  const now = Date.now();
  const state = loginAttempts.get(ip) || { fails: 0, lockedUntil: 0 };
  if (state.lockedUntil && now > state.lockedUntil) {
    state.fails = 0;
    state.lockedUntil = 0;
  }
  return state;
}

/* ============ 请求处理 ============ */

export default function ledgerApi() {
  const handler = async (req, res, next) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const route = url.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();

    try {
      /* ---- 连通性探测（前端用来判断有没有后端，不需要鉴权） ---- */
      if (route === '/ping' && method === 'GET') {
        return json(res, 200, { ok: true, service: 'ledger', storage: DB_FILE });
      }

      /* ---- 登录 ---- */
      if (route === '/auth/login' && method === 'POST') {
        const ip = req.socket?.remoteAddress || 'unknown';
        const state = attemptState(ip);
        if (state.lockedUntil > Date.now()) {
          const wait = Math.ceil((state.lockedUntil - Date.now()) / 1000);
          return json(res, 429, { error: `尝试次数过多，请 ${wait} 秒后再试` });
        }
        const body = await readBody(req);
        const passcode = typeof body.passcode === 'string' ? body.passcode : '';
        const auth = loadAuth();
        const expected = hashPasscode(passcode, auth.salt);
        if (!passcode || !safeEqual(expected, auth.hash)) {
          state.fails += 1;
          if (state.fails >= 5) {
            state.lockedUntil = Date.now() + 60_000;
            state.fails = 0;
            loginAttempts.set(ip, state);
            return json(res, 429, { error: '口令错误次数过多，请 1 分钟后再试' });
          }
          loginAttempts.set(ip, state);
          return json(res, 401, { error: '口令不正确', remaining: 5 - state.fails });
        }
        loginAttempts.delete(ip);
        pruneTokens(auth);
        const token = crypto.randomBytes(24).toString('hex');
        auth.tokens.push({ token, createdAt: Date.now(), lastSeenAt: Date.now() });
        saveAuth(auth);
        return json(res, 200, { token, expiresIn: TOKEN_TTL_MS });
      }

      /* ---- 以下接口都需要登录 ---- */
      const auth = loadAuth();
      if (!isAuthorized(auth, req)) {
        return json(res, 401, { error: '未登录或登录已过期' });
      }
      saveAuth(auth); // 顺带刷新 lastSeenAt

      if (route === '/auth/session' && method === 'GET') {
        return json(res, 200, { ok: true });
      }

      if (route === '/auth/logout' && method === 'POST') {
        const token = tokenFromReq(req);
        auth.tokens = auth.tokens.filter((t) => !safeEqual(t.token, token));
        saveAuth(auth);
        return json(res, 200, { ok: true });
      }

      if (route === '/list' && method === 'GET') {
        const db = loadDb();
        const list = db.ledgers
          .map(metaOf)
          .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
        return json(res, 200, { ledgers: list });
      }

      if (route === '/create' && method === 'POST') {
        const body = await readBody(req);
        const db = loadDb();
        const ledger = createLedgerRecord(body.name, body.data);
        db.ledgers.push(ledger);
        saveDb(db);
        return json(res, 200, { meta: metaOf(ledger), data: ledger.data, updatedAt: ledger.updatedAt });
      }

      if (route === '/get' && method === 'GET') {
        const id = url.searchParams.get('id');
        const db = loadDb();
        const ledger = db.ledgers.find((l) => l.id === id);
        if (!ledger) return json(res, 404, { error: '账本不存在' });
        ledger.lastOpenedAt = Date.now();
        saveDb(db);
        return json(res, 200, { meta: metaOf(ledger), data: ledger.data, updatedAt: ledger.updatedAt });
      }

      if (route === '/save' && method === 'PUT') {
        const body = await readBody(req);
        const db = loadDb();
        const ledger = db.ledgers.find((l) => l.id === body.id);
        if (!ledger) return json(res, 404, { error: '账本不存在' });
        if (!body.data || typeof body.data !== 'object') {
          return json(res, 400, { error: '数据格式不正确' });
        }
        ledger.data = body.data;
        ledger.updatedAt = Date.now();
        ledger.lastOpenedAt = ledger.updatedAt;
        saveDb(db);
        return json(res, 200, { ok: true, updatedAt: ledger.updatedAt });
      }

      if (route === '/rename' && method === 'POST') {
        const body = await readBody(req);
        const db = loadDb();
        const ledger = db.ledgers.find((l) => l.id === body.id);
        if (!ledger) return json(res, 404, { error: '账本不存在' });
        const name = String(body.name || '').trim();
        if (name) ledger.name = name;
        ledger.updatedAt = Date.now();
        saveDb(db);
        return json(res, 200, { meta: metaOf(ledger) });
      }

      if (route === '/delete' && method === 'POST') {
        const body = await readBody(req);
        const db = loadDb();
        const before = db.ledgers.length;
        db.ledgers = db.ledgers.filter((l) => l.id !== body.id);
        if (db.ledgers.length === before) return json(res, 404, { error: '账本不存在' });
        saveDb(db);
        return json(res, 200, { ok: true });
      }

      if (route === '/version' && method === 'GET') {
        const id = url.searchParams.get('id');
        const db = loadDb();
        const ledger = db.ledgers.find((l) => l.id === id);
        if (!ledger) return json(res, 404, { error: '账本不存在' });
        return json(res, 200, { updatedAt: ledger.updatedAt });
      }

      return json(res, 404, { error: '接口不存在' });
    } catch (err) {
      return json(res, 500, { error: err instanceof Error ? err.message : '服务端错误' });
    } finally {
      // next 只在不匹配任何路由时才会被调用，这里不需要额外处理
      void next;
    }
  };

  return {
    name: 'ledger-api',
    configureServer(server) {
      ensureDir();
      server.middlewares.use('/api/ledger', handler);
    },
    configurePreviewServer(server) {
      ensureDir();
      server.middlewares.use('/api/ledger', handler);
    },
  };
}
