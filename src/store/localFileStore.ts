/**
 * 账本存储（服务端优先，本地兜底）
 *
 * 两种模式：
 * 1. server —— 有本地后端（`npm run dev` 起的 vite 中间件 `/api/ledger`）时，
 *    数据存在 Mac 上的 `data/ledgers.json`，同一局域网的电脑和手机共用同一份账本，
 *    都能改。写操作防抖 400ms 落盘，另外每 5 秒轮询一次版本号，别的设备改完这里自动刷新。
 * 2. local  —— 没有后端（例如把 dist 静态部署到网上）时，退回浏览器 localStorage 快照，
 *    行为和以前一致，只是数据不再跨设备。
 *
 * 对外接口保持和旧版一致（组件都按 `localFileStore.xxx` 调用），内部换成后端实现。
 */

import { genId } from '@/lib/id';
import {
  computeAmountCNY,
  summarizeRecords,
  todayString,
  type IAssetRecord,
  type IExchangeRate,
  type IRecordLineEntry,
} from '@/domain/asset';
import {
  inferIconFromName,
  type IPhysicalItem,
  type IPhysicalIcon,
} from '@/domain/physical';
import * as api from './remoteApi';
import { AuthError, type ILedgerMeta } from './remoteApi';

export type { ILedgerMeta };

/* ============ 数据结构 ============ */

export interface AppData {
  version: number;
  asset_records: IAssetRecord[];
  asset_exchange_rate: IExchangeRate;
  physical_items: IPhysicalItem[];
  recordline: IRecordLineEntry[];
}

type DataKey = keyof Omit<AppData, 'version'>;

const DATA_VERSION = 1;

const DEFAULT_RATE: IExchangeRate = {
  rate: 7.2,
  updatedAt: Date.now(),
  source: 'auto',
};

export function createEmptyData(): AppData {
  return {
    version: DATA_VERSION,
    asset_records: [],
    asset_exchange_rate: { ...DEFAULT_RATE, updatedAt: Date.now() },
    physical_items: [],
    recordline: [],
  };
}

/* ============ 存储键 ============ */

/** 当前打开的账本 id */
const ACTIVE_KEY = '__app_active_ledger_id';
/** 每个账本的本地快照（读盘加速 + 后端挂掉时的兜底） */
const SNAPSHOT_PREFIX = '__app_ledger_snapshot_';
/** local 模式的账本列表 */
const LOCAL_LIST_KEY = '__app_local_ledgers';
/** 旧数据是否已迁移到后端 */
const MIGRATED_KEY = '__app_legacy_migrated_v1';
/** 旧版（IndexedDB 账本）库名，仅迁移时读取 */
const LEGACY_DB = 'asset-manager-db';
const LEGACY_STORE = 'ledgers';

/* ============ 导入格式解析（沿用旧逻辑，保证老 JSON 都能读） ============ */

/**
 * 规范化历史快照（recordline）。
 * 旧文件 / 手改过的 JSON 里字段可能对不上（例如写成 totalCNY），
 * 图表里会直接 Object.entries(undefined) 崩掉，所以这里统一兜底。
 */
function normalizeRecordLine(input: unknown): IRecordLineEntry[] {
  if (!Array.isArray(input)) return [];
  const result: IRecordLineEntry[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.date !== 'string' || !entry.date) continue;
    const rawCategories = entry.categories;
    const categories: Record<string, number> = {};
    if (rawCategories && typeof rawCategories === 'object') {
      for (const [key, value] of Object.entries(rawCategories as Record<string, unknown>)) {
        const num = typeof value === 'number' ? value : Number(value);
        if (Number.isFinite(num)) categories[key] = num;
      }
    }
    const tolamount = Number.isFinite(Number(entry.tolamount))
      ? Number(entry.tolamount)
      : +Object.values(categories).reduce((sum, v) => sum + v, 0).toFixed(2);
    result.push({ date: entry.date, categories, tolamount });
  }
  return result;
}

/**
 * 保证快照存在：导入的 JSON 若不带 recordline（或为空的旧文件），
 * 用当前持仓生成「今天」这一条快照，否则柱状图会整块空白。
 */
function ensureRecordLine(data: AppData): AppData {
  const line = normalizeRecordLine(data.recordline);
  if (line.length > 0) return { ...data, recordline: line };
  const entry = summarizeRecords(data.asset_records ?? [], todayString());
  return { ...data, recordline: entry ? [entry] : [] };
}

function parseImportJSON(raw: string, rate: number): AppData {
  const parsed = JSON.parse(raw);
  const base = createEmptyData();

  if (Array.isArray(parsed)) {
    base.asset_records = normalizeRecords(parsed, rate);
    base.recordline = [];
    return ensureRecordLine(base);
  }

  if (parsed.version != null || Array.isArray(parsed.asset_records)) {
    const hasRecordsField = Array.isArray(parsed.records) && parsed.records.length > 0;
    const assetRecordsEmpty = !Array.isArray(parsed.asset_records) || parsed.asset_records.length === 0;
    const recordsSource = hasRecordsField && assetRecordsEmpty ? parsed.records : (parsed.asset_records ?? []);
    return ensureRecordLine({
      ...base,
      ...parsed,
      version: DATA_VERSION,
      asset_records: normalizeRecords(recordsSource, rate),
      asset_exchange_rate: parsed.asset_exchange_rate ?? base.asset_exchange_rate,
      physical_items: normalizePhysicalItems(parsed.physical_items ?? []),
      recordline: Array.isArray(parsed.recordline) ? parsed.recordline : [],
    });
  }

  if (parsed.records || parsed.physical_items) {
    base.asset_records = normalizeRecords(parsed.records ?? [], rate);
    base.physical_items = normalizePhysicalItems(parsed.physical_items ?? []);
    base.recordline = Array.isArray(parsed.recordline) ? parsed.recordline : [];
    return ensureRecordLine(base);
  }

  throw new Error('无法识别的 JSON 格式');
}

function resolveCurrency(r: Record<string, unknown>): 'CNY' | 'USD' {
  const raw = r.currency;
  if (typeof raw === 'string' && raw.trim()) {
    if (/^(USD|US|美元|美金|\$)$/i.test(raw.trim())) return 'USD';
    return 'CNY';
  }
  const category = typeof r.category === 'string' ? r.category : '';
  if (/(美元|USD)/i.test(category)) return 'USD';
  return 'CNY';
}

function normalizeRecords(input: unknown[], rate: number): IAssetRecord[] {
  if (!Array.isArray(input)) return [];
  const now = Date.now();
  return input
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const name = typeof r.name === 'string' ? r.name : `资产${idx + 1}`;
      const category = typeof r.category === 'string' ? r.category : '其他';
      const amount = typeof r.amount === 'number' ? r.amount : Number(r.amount) || 0;
      const currency = resolveCurrency(r);
      const date = typeof r.date === 'string' && r.date ? r.date : new Date().toISOString().slice(0, 10);
      return {
        id: typeof r.id === 'string' ? r.id : genId(),
        name,
        category,
        amount,
        currency,
        amountCNY: computeAmountCNY(amount, currency, rate),
        date,
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : now,
        source: (r.source as 'user' | 'mock') ?? 'user',
      } as IAssetRecord;
    })
    .filter((r): r is IAssetRecord => r !== null);
}

function isPhysicalIcon(value: unknown): value is IPhysicalIcon {
  if (!value || typeof value !== 'object') return false;
  const v = value as { type?: unknown; presetKey?: unknown };
  if (v.type === 'preset') return typeof v.presetKey === 'string';
  return false;
}

function normalizePhysicalItems(input: unknown[]): IPhysicalItem[] {
  if (!Array.isArray(input)) return [];
  const now = Date.now();
  return input
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const p = item as Record<string, unknown>;
      const name = typeof p.name === 'string' ? p.name : `物品${idx + 1}`;
      const price = typeof p.price === 'number' ? p.price : Number(p.price) || 0;
      const purchaseDate = typeof p.purchaseDate === 'string' && p.purchaseDate ? p.purchaseDate : new Date().toISOString().slice(0, 10);
      const icon = isPhysicalIcon(p.icon) ? p.icon : inferIconFromName(name);
      return {
        id: typeof p.id === 'string' ? p.id : genId(),
        name,
        price,
        purchaseDate,
        icon,
        createdAt: typeof p.createdAt === 'number' ? p.createdAt : now,
      } as IPhysicalItem;
    })
    .filter((p): p is IPhysicalItem => p !== null);
}

/** 把任意来源（后端 / 快照 / 导入）的数据规范成 AppData */
function normalizeAppData(input: unknown): AppData {
  const raw = input && typeof input === 'object' ? input : {};
  const rate =
    raw && typeof (raw as AppData).asset_exchange_rate?.rate === 'number'
      ? (raw as AppData).asset_exchange_rate.rate
      : DEFAULT_RATE.rate;
  try {
    return parseImportJSON(JSON.stringify(raw), rate);
  } catch {
    return createEmptyData();
  }
}

/* ============ localStorage 小工具 ============ */

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 容量满 / 隐私模式忽略 */
  }
}

function lsRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function lsKeys(): string[] {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
}

/* ============ 文件选择（电脑用 File System Access，手机用 input） ============ */

async function pickJsonFile(): Promise<{ name: string; text: string }> {
  const w = window as Window & {
    showOpenFilePicker?: (opts: unknown) => Promise<Array<{ name: string; getFile(): Promise<File> }>>;
  };

  if (typeof w.showOpenFilePicker === 'function') {
    const [handle] = await w.showOpenFilePicker({
      multiple: false,
      types: [{ description: 'JSON 数据文件', accept: { 'application/json': ['.json'] } }],
    });
    const file = await handle.getFile();
    return { name: handle.name, text: await file.text() };
  }

  // iOS Safari / Android Chrome 没有 showOpenFilePicker，用隐藏 input 兜底
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        reject(Object.assign(new Error('未选择文件'), { name: 'AbortError' }));
        return;
      }
      resolve({ name: file.name, text: await file.text() });
    };
    input.oncancel = () => reject(Object.assign(new Error('已取消'), { name: 'AbortError' }));
    input.click();
  });
}

/* ============ 旧数据迁移（IndexedDB 账本名 + localStorage 快照） ============ */

interface LegacyLedger {
  id: string;
  name: string;
  data: AppData;
}

async function readLegacyNames(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const factory = indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> };
    if (typeof factory.databases === 'function') {
      const dbs = await factory.databases();
      if (!dbs.some((d) => d.name === LEGACY_DB)) return map;
    }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(LEGACY_DB);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const entries = await new Promise<Array<{ id?: string; name?: string }>>((resolve) => {
      try {
        const tx = db.transaction(LEGACY_STORE, 'readonly');
        const req = tx.objectStore(LEGACY_STORE).getAll();
        req.onsuccess = () => resolve((req.result as Array<{ id?: string; name?: string }>) ?? []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const entry of entries) {
      if (entry?.id) map.set(entry.id, entry.name || '');
    }
    db.close();
  } catch {
    // 读不到就算了，用默认名字
  }
  return map;
}

async function collectLegacyLedgers(): Promise<LegacyLedger[]> {
  const names = await readLegacyNames();
  const result: LegacyLedger[] = [];

  for (const key of lsKeys()) {
    if (!key.startsWith(SNAPSHOT_PREFIX)) continue;
    const id = key.slice(SNAPSHOT_PREFIX.length);
    const raw = lsGet(key);
    if (!raw) continue;
    try {
      const data = normalizeAppData(JSON.parse(raw));
      const empty =
        data.asset_records.length === 0 &&
        data.physical_items.length === 0 &&
        data.recordline.length === 0;
      if (empty) continue;
      result.push({
        id,
        name: names.get(id) || (id === 'default' ? '我的账本' : '本机数据'),
        data,
      });
    } catch {
      // 单条快照坏了不影响其它
    }
  }

  // 名字去重，避免迁移出两个「我的账本」
  const seen = new Set<string>();
  for (const item of result) {
    let name = item.name;
    let n = 2;
    while (seen.has(name)) name = `${item.name} ${n++}`;
    seen.add(name);
    item.name = name;
  }

  // 旧版当前打开的账本排最前，迁移后用户直接落在自己的数据上
  const activeId = lsGet(ACTIVE_KEY);
  result.sort((a, b) => {
    if (a.id === activeId) return -1;
    if (b.id === activeId) return 1;
    return 0;
  });

  return result;
}

/* ============ 存储主体 ============ */

export type StoreMode = 'server' | 'local';

class LedgerStore {
  private data: AppData = createEmptyData();
  private ready = false;
  private dirty = false;
  private listeners = new Set<() => void>();
  private activeId: string | null = null;
  private activeMeta: ILedgerMeta | null = null;
  private mode: StoreMode = 'local';
  private updatedAt = 0;
  private saving = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private syncBusy = false;
  private initPromise: Promise<StoreMode> | null = null;
  /** autoLoad 并发保护：登录页和门控组件可能同时触发，避免各建一个账本 */
  private loadPromise: Promise<boolean> | null = null;

  /* ---------- 模式与状态 ---------- */

  /** 探测后端并确定运行模式；只跑一次 */
  init(): Promise<StoreMode> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        try {
          await api.ping();
          this.mode = 'server';
        } catch {
          this.mode = 'local';
        }
        return this.mode;
      })();
    }
    return this.initPromise;
  }

  getMode(): StoreMode {
    return this.mode;
  }

  isServerMode(): boolean {
    return this.mode === 'server';
  }

  static isSupported(): boolean {
    return typeof window !== 'undefined';
  }

  isSupported(): boolean {
    return LedgerStore.isSupported();
  }

  isReady(): boolean {
    return this.ready;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  getFileName(): string {
    return this.activeMeta?.fileName ?? '';
  }

  getActiveLedger(): ILedgerMeta | null {
    return this.activeMeta;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  /* ---------- 启动加载 ---------- */

  async autoLoad(): Promise<boolean> {
    if (this.ready) return true;
    if (!this.loadPromise) {
      this.loadPromise = this.doAutoLoad().finally(() => {
        this.loadPromise = null;
      });
    }
    return this.loadPromise;
  }

  private async doAutoLoad(): Promise<boolean> {
    const mode = await this.init();
    if (mode === 'local') return this.autoLoadLocal();

    if (!api.getToken()) return false;

    try {
      let list = await api.list();

      // 把本机浏览器里的旧账本搬上后端（只搬一次；搬完优先打开搬上去的那个）
      const migrated = await this.migrateLegacy();
      if (migrated.count > 0) list = await api.list();

      // 仍然没有：建一个空账本直接进，省掉一次「新建账本」点击
      if (list.length === 0) {
        const created = await api.create('我的账本');
        this.applyRemote(created);
        this.startSync();
        return true;
      }

      const savedId = lsGet(ACTIVE_KEY);
      const target =
        (migrated.firstId ? list.find((l) => l.id === migrated.firstId) : undefined) ??
        list.find((l) => l.id === savedId) ??
        list[0];
      const full = await api.get(target.id);
      this.applyRemote(full);
      this.startSync();
      return true;
    } catch (err) {
      if (err instanceof AuthError) return false;
      // 后端临时挂了：用本地快照撑住，别让页面白屏
      return this.autoLoadLocal();
    }
  }

  /** 把旧版存在浏览器里的账本上传到后端；返回迁移条数与首个账本 id */
  async migrateLegacy(): Promise<{ count: number; firstId: string | null }> {
    if (lsGet(MIGRATED_KEY) === '1') return { count: 0, firstId: null };
    const legacy = await collectLegacyLedgers();
    if (legacy.length === 0) {
      lsSet(MIGRATED_KEY, '1');
      return { count: 0, firstId: null };
    }
    let count = 0;
    let firstId: string | null = null;
    for (const item of legacy) {
      try {
        const created = await api.create(item.name, item.data);
        if (!firstId) {
          firstId = created.meta.id;
          // 迁移过来的账本直接设为当前账本，用户打开就是自己原来的数据
          lsSet(ACTIVE_KEY, created.meta.id);
        }
        count += 1;
      } catch {
        // 单个失败继续搬其它
      }
    }
    if (count > 0) lsSet(MIGRATED_KEY, '1');
    return { count, firstId };
  }

  /** 本机是否还有没搬上后端的旧数据（给登录后的引导用） */
  async hasLegacyData(): Promise<boolean> {
    if (lsGet(MIGRATED_KEY) === '1') return false;
    const legacy = await collectLegacyLedgers();
    return legacy.length > 0;
  }

  private autoLoadLocal(): boolean {
    const activeId = lsGet(ACTIVE_KEY);
    const list = this.localList();
    const target = list.find((l) => l.id === activeId) ?? list[0];
    if (!target) return false;
    const raw = lsGet(SNAPSHOT_PREFIX + target.id);
    if (!raw) return false;
    try {
      this.data = normalizeAppData(JSON.parse(raw));
    } catch {
      return false;
    }
    this.activeId = target.id;
    this.activeMeta = target;
    this.ready = true;
    this.dirty = false;
    this.notify();
    return true;
  }

  /* ---------- 应用远端数据 ---------- */

  private applyRemote(full: api.IFullLedger): void {
    this.data = normalizeAppData(full.data);
    this.activeId = full.meta.id;
    this.activeMeta = { ...full.meta, updatedAt: full.updatedAt };
    this.updatedAt = full.updatedAt;
    this.ready = true;
    this.dirty = false;
    lsSet(ACTIVE_KEY, full.meta.id);
    this.cacheSnapshot();
    this.notify();
  }

  private cacheSnapshot(): void {
    if (!this.activeId) return;
    lsSet(SNAPSHOT_PREFIX + this.activeId, JSON.stringify(this.data));
  }

  /* ---------- 账本列表 ---------- */

  async listLedgers(): Promise<ILedgerMeta[]> {
    const mode = await this.init();
    if (mode === 'local') return this.localList();
    try {
      return await api.list();
    } catch {
      return this.localList();
    }
  }

  private localList(): ILedgerMeta[] {
    try {
      const raw = lsGet(LOCAL_LIST_KEY);
      const list = raw ? (JSON.parse(raw) as ILedgerMeta[]) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private saveLocalList(list: ILedgerMeta[]): void {
    lsSet(LOCAL_LIST_KEY, JSON.stringify(list));
  }

  /* ---------- 切换 / 新建 / 导入 / 重命名 / 删除 ---------- */

  async switchLedger(id: string): Promise<void> {
    const mode = await this.init();
    if (mode === 'server') {
      const full = await api.get(id);
      this.applyRemote(full);
      this.startSync();
      return;
    }
    const target = this.localList().find((l) => l.id === id);
    if (!target) throw new Error('账本不存在');
    const raw = lsGet(SNAPSHOT_PREFIX + id);
    this.data = raw ? normalizeAppData(JSON.parse(raw)) : createEmptyData();
    this.activeId = id;
    this.activeMeta = target;
    this.ready = true;
    this.dirty = false;
    lsSet(ACTIVE_KEY, id);
    this.notify();
  }

  async createLedger(name?: string): Promise<void> {
    const mode = await this.init();
    const finalName = name?.trim() || '新账本';

    if (mode === 'server') {
      const created = await api.create(finalName);
      this.applyRemote(created);
      this.startSync();
      return;
    }

    const now = Date.now();
    const meta: ILedgerMeta = {
      id: genId(),
      name: finalName,
      fileName: '',
      createdAt: now,
      lastOpenedAt: now,
    };
    this.saveLocalList([meta, ...this.localList()]);
    this.data = createEmptyData();
    this.activeId = meta.id;
    this.activeMeta = meta;
    this.ready = true;
    this.dirty = false;
    lsSet(ACTIVE_KEY, meta.id);
    this.cacheSnapshot();
    this.notify();
  }

  /** 打开一个 JSON 账本文件：解析后作为「新账本」写入后端（不覆盖当前账本） */
  async openLedgerFile(): Promise<void> {
    const file = await pickJsonFile();
    const parsed = parseImportJSON(file.text, this.data.asset_exchange_rate.rate);
    const name = file.name.replace(/\.json$/i, '') || '导入的账本';

    const mode = await this.init();
    if (mode === 'server') {
      const created = await api.create(name, parsed);
      this.applyRemote(created);
      this.startSync();
      return;
    }

    const now = Date.now();
    const meta: ILedgerMeta = { id: genId(), name, fileName: file.name, createdAt: now, lastOpenedAt: now };
    this.saveLocalList([meta, ...this.localList()]);
    this.data = parsed;
    this.activeId = meta.id;
    this.activeMeta = meta;
    this.ready = true;
    this.dirty = false;
    lsSet(ACTIVE_KEY, meta.id);
    this.cacheSnapshot();
    this.notify();
  }

  async renameLedger(id: string, name: string): Promise<void> {
    const finalName = name.trim();
    if (!finalName) throw new Error('账本名称不能为空');

    const mode = await this.init();
    if (mode === 'server') {
      await api.rename(id, finalName);
      if (this.activeId === id && this.activeMeta) {
        this.activeMeta = { ...this.activeMeta, name: finalName };
      }
      this.notify();
      return;
    }

    const list = this.localList().map((l) => (l.id === id ? { ...l, name: finalName } : l));
    this.saveLocalList(list);
    if (this.activeId === id && this.activeMeta) {
      this.activeMeta = { ...this.activeMeta, name: finalName };
    }
    this.notify();
  }

  async deleteLedger(id: string): Promise<void> {
    const mode = await this.init();

    if (mode === 'server') {
      await api.remove(id);
      lsRemove(SNAPSHOT_PREFIX + id);
      if (this.activeId !== id) {
        this.notify();
        return;
      }
      const list = await api.list();
      if (list.length > 0) {
        const full = await api.get(list[0].id);
        this.applyRemote(full);
        this.startSync();
        return;
      }
      this.resetToEmpty();
      return;
    }

    this.saveLocalList(this.localList().filter((l) => l.id !== id));
    lsRemove(SNAPSHOT_PREFIX + id);
    if (this.activeId === id) {
      const next = this.localList()[0];
      if (next) {
        await this.switchLedger(next.id);
      } else {
        this.resetToEmpty();
      }
    } else {
      this.notify();
    }
  }

  private resetToEmpty(): void {
    this.data = createEmptyData();
    this.activeId = null;
    this.activeMeta = null;
    this.updatedAt = 0;
    this.ready = false;
    this.dirty = false;
    lsRemove(ACTIVE_KEY);
    this.stopSync();
    this.notify();
  }

  /* ---------- 读写数据 ---------- */

  get<T>(key: DataKey): T {
    return this.data[key] as unknown as T;
  }

  set(key: DataKey, value: unknown): void {
    (this.data as unknown as Record<string, unknown>)[key] = value;
    this.dirty = true;
    this.notify();
    if (this.ready) this.scheduleSave();
  }

  /** 防抖落盘 */
  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, 400);
  }

  /** 立即写盘（切换/关闭页面前调用） */
  async flush(): Promise<void> {
    if (!this.ready || !this.activeId) return;

    // 本地快照永远先写，后端挂了也不丢
    this.cacheSnapshot();

    if (this.mode !== 'server') {
      this.dirty = false;
      this.notify();
      return;
    }

    if (this.saving) {
      this.scheduleSave();
      return;
    }

    this.saving = true;
    try {
      const res = await api.save(this.activeId, this.data);
      this.updatedAt = res.updatedAt;
      this.dirty = false;
      this.notify();
    } catch (err) {
      this.dirty = true;
      this.notify();
      if (!(err instanceof AuthError)) {
        // 网络抖动：5 秒后重试，避免改动卡在内存里
        setTimeout(() => void this.flush(), 5000);
      }
    } finally {
      this.saving = false;
    }
  }

  /* ---------- 跨设备同步（轮询版本号） ---------- */

  private startSync(): void {
    if (this.syncTimer || this.mode !== 'server') return;
    this.syncTimer = setInterval(() => void this.pullIfChanged(), 5000);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private stopSync(): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private onVisibilityChange = (): void => {
    if (!document.hidden) void this.pullIfChanged();
  };

  private async pullIfChanged(): Promise<void> {
    if (this.mode !== 'server' || !this.activeId || this.syncBusy) return;
    // 本机有没保存的改动时先让本机写，避免把用户正在编辑的内容冲掉
    if (this.dirty || this.saving) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    this.syncBusy = true;
    try {
      const v = await api.version(this.activeId);
      if (v.updatedAt > this.updatedAt) {
        const full = await api.get(this.activeId);
        if (full.updatedAt > this.updatedAt && !this.dirty) {
          this.applyRemote(full);
        }
      }
    } catch {
      // 轮询失败静默忽略，下一轮再说
    } finally {
      this.syncBusy = false;
    }
  }

  /* ---------- 导入 / 导出 ---------- */

  importFromJSONText(text: string): void {
    this.data = parseImportJSON(text, this.data.asset_exchange_rate.rate);
    this.dirty = true;
    this.notify();
    if (this.ready) this.scheduleSave();
  }

  /** 保存：下载 JSON 副本。返回文件名 */
  exportToDownload(): string {
    const exported = {
      physical_items: this.data.physical_items.map((p) => ({
        name: p.name,
        price: p.price,
        purchaseDate: p.purchaseDate,
        ...(p.icon ? { icon: p.icon } : {}),
      })),
      records: this.data.asset_records.map((r) => ({
        name: r.name,
        category: r.category,
        amount: r.amount,
        ...(r.currency === 'USD' ? { currency: 'USD' as const } : {}),
        date: r.date,
      })),
      recordline: this.data.recordline,
    };
    const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const fileName = `${this.activeMeta?.name || 'asset-data'}-${stamp}.json`;
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    void this.flush();
    return fileName;
  }

  reset(): void {
    this.data = createEmptyData();
    this.dirty = true;
    this.notify();
    if (this.ready) this.scheduleSave();
  }

  /** 注销：清 token、停同步、清状态 */
  async signOut(): Promise<void> {
    await api.logout();
    this.stopSync();
    this.ready = false;
    this.activeId = null;
    this.activeMeta = null;
    this.data = createEmptyData();
    this.updatedAt = 0;
    this.dirty = false;
    lsRemove(ACTIVE_KEY);
    this.notify();
  }
}

export const localFileStore = new LedgerStore();

/** 探测后端，返回运行模式（登录页挂载时先调它） */
export function initStore(): Promise<StoreMode> {
  return localFileStore.init();
}

export function getStoreMode(): StoreMode {
  return localFileStore.getMode();
}
