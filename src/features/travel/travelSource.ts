/**
 * 旅行 Excel 的数据来源。
 *
 * 优先走 dev 服务的 `/api/travel/*`（自动扫描 workspace 下的「旅行记录」目录，
 * 丢个新 Excel 进去刷新即可）；接口不存在时（比如发布后的静态站点、Safari），
 * 退回浏览器的目录授权：用户选一次「旅行记录」文件夹，句柄存 IndexedDB，下次免选。
 */

export interface IRawTravelFile {
  name: string;
  data: ArrayBuffer;
}

export type TravelSourceKind = 'dev' | 'folder' | 'none';

export interface ITravelLoadResult {
  kind: TravelSourceKind;
  dirName: string;
  files: IRawTravelFile[];
  /** 目录存在但没有任何 xlsx */
  emptyDir: boolean;
  /** 需要用户点一下按钮授权目录 */
  needsPermission: boolean;
  /** 给界面看的说明文案 */
  message?: string;
}

const XLSX_RE = /\.(xlsx|xlsm)$/i;
const SKIP_RE = /^[~._]|模板|template/i;

/* ---------- 目录句柄的极简类型（浏览器 File System Access API） ---------- */

interface IEntryHandle {
  kind: string;
  name: string;
  getFile(): Promise<File>;
}

interface IDirHandle {
  name: string;
  values(): AsyncIterableIterator<IEntryHandle>;
  queryPermission?(desc: { mode: string }): Promise<string>;
  requestPermission?(desc: { mode: string }): Promise<string>;
}

type WindowWithDirPicker = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<IDirHandle>;
};

/* ---------- IndexedDB：存目录句柄 ---------- */

const DB_NAME = 'travel-source-db';
const STORE = 'handles';
const HANDLE_KEY = 'travel-dir';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveHandle(handle: IDirHandle): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // 存不了句柄不影响本次使用
  }
}

async function loadHandle(): Promise<IDirHandle | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as IDirHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/* ---------- 读取 ---------- */

async function readDir(handle: IDirHandle): Promise<IRawTravelFile[]> {
  const files: IRawTravelFile[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind !== 'file') continue;
    if (!XLSX_RE.test(entry.name) || SKIP_RE.test(entry.name)) continue;
    try {
      const file = await entry.getFile();
      if (file.size === 0) continue;
      files.push({ name: entry.name, data: await file.arrayBuffer() });
    } catch {
      // 单个文件失败不阻塞其它文件
    }
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

/** dev 服务是否可用（拿不到就当不可用，走目录授权） */
async function loadFromDevApi(): Promise<ITravelLoadResult | null> {
  try {
    const res = await fetch('/api/travel/list', {
      signal: AbortSignal.timeout(4000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      dir?: string;
      exists?: boolean;
      files?: { name: string }[];
      error?: string;
    };
    if (!Array.isArray(payload.files)) return null;

    const files: IRawTravelFile[] = [];
    await Promise.all(
      payload.files.map(async (item) => {
        try {
          const raw = await fetch(`/api/travel/raw?name=${encodeURIComponent(item.name)}`, {
            cache: 'no-store',
          });
          if (!raw.ok) return;
          files.push({ name: item.name, data: await raw.arrayBuffer() });
        } catch {
          // 跳过读失败的文件
        }
      }),
    );

    return {
      kind: 'dev',
      dirName: payload.dir ?? '旅行记录',
      files: files.sort((a, b) => a.name.localeCompare(b.name)),
      emptyDir: files.length === 0,
      needsPermission: false,
      message: payload.error,
    };
  } catch {
    return null;
  }
}

const EMPTY_RESULT: ITravelLoadResult = {
  kind: 'none',
  dirName: '旅行记录',
  files: [],
  emptyDir: false,
  needsPermission: false,
};

/**
 * 加载全部旅行 Excel。
 * 只有「目录已授权」时才会直接读到数据；未授权返回 needsPermission=true，
 * 由页面提供一个按钮调用 pickTravelFolder()（必须在点击事件里调用）。
 */
export async function loadTravelFiles(): Promise<ITravelLoadResult> {
  const dev = await loadFromDevApi();
  if (dev) return dev;

  const handle = await loadHandle();
  if (!handle) {
    return { ...EMPTY_RESULT, needsPermission: true, message: '未选择旅行记录文件夹' };
  }

  try {
    const permission = handle.queryPermission
      ? await handle.queryPermission({ mode: 'read' })
      : 'granted';
    if (permission !== 'granted') {
      return { ...EMPTY_RESULT, needsPermission: true, dirName: handle.name, message: '需要授权读取文件夹' };
    }
    const files = await readDir(handle);
    return {
      kind: 'folder',
      dirName: handle.name,
      files,
      emptyDir: files.length === 0,
      needsPermission: false,
    };
  } catch {
    return { ...EMPTY_RESULT, needsPermission: true, message: '读取文件夹失败，请重新选择' };
  }
}

/** 让用户挑一个文件夹（必须在点击事件中调用），成功后立刻读取并记住句柄 */
export async function pickTravelFolder(): Promise<ITravelLoadResult> {
  const picker = (window as WindowWithDirPicker).showDirectoryPicker;
  if (!picker) {
    return {
      ...EMPTY_RESULT,
      needsPermission: true,
      message: '当前浏览器不支持目录授权，请用 Chrome / Edge 打开本页',
    };
  }

  const handle = await picker({ mode: 'read' });
  await saveHandle(handle);
  const files = await readDir(handle);
  return {
    kind: 'folder',
    dirName: handle.name,
    files,
    emptyDir: files.length === 0,
    needsPermission: false,
  };
}

/** 是否支持目录授权 */
export function canPickFolder(): boolean {
  return typeof (window as WindowWithDirPicker).showDirectoryPicker === 'function';
}
