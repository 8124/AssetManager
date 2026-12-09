import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Lock, Loader2, Eye, EyeOff, ShieldCheck, Wifi, HardDrive } from 'lucide-react';
import { initStore, localFileStore, type StoreMode } from '@/store/localFileStore';
import * as api from '@/store/remoteApi';

/** 没有后端（静态部署）时用的本地口令校验 */
const LOCAL_PASSCODE = 'baisemianma123';
const LOCAL_AUTH_KEY = '__app_local_auth_ok';
/** 本地模式也记一年（滑动），和服务端 token 有效期对齐 */
const LOCAL_AUTH_TTL_MS = 365 * 24 * 60 * 60 * 1000;

/** 本机是否已通过口令且在有效期内 */
function localAuthValid(): boolean {
  try {
    const raw = localStorage.getItem(LOCAL_AUTH_KEY);
    if (!raw) return false;
    const at = Number(raw);
    if (!Number.isFinite(at) || Date.now() - at >= LOCAL_AUTH_TTL_MS) return false;
    localStorage.setItem(LOCAL_AUTH_KEY, String(Date.now())); // 用过就续期
    return true;
  } catch {
    return false;
  }
}

type GateState = 'checking' | 'need' | 'ok';

interface LoginGateProps {
  children: ReactNode;
}

/**
 * 口令门控
 *
 * - 有本地后端时：口令由服务端校验（`data/auth.json` 只存哈希），换到 token 后才放行，
 *   所有 `/api/ledger/*` 接口也都要求这个 token，所以同网其它设备猜不到也读不到数据。
 * - 没有后端时（静态部署）：退化为前端校验，只能挡住随手点开的人，挡不住看源码的人。
 */
export default function LoginGate({ children }: LoginGateProps) {
  const [state, setState] = useState<GateState>('checking');
  const [mode, setMode] = useState<StoreMode>('local');
  const [passcode, setPasscode] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  /* ---------- 启动：探测后端 + 校验已有登录态 ---------- */
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const detected = await initStore();
      if (cancelled) return;
      setMode(detected);

      if (detected === 'local') {
        setState(localAuthValid() ? 'ok' : 'need');
        return;
      }

      if (!api.getToken()) {
        setState('need');
        return;
      }

      const session = await api.checkSession();
      if (cancelled) return;
      // offline（后端临时连不上）也放行，否则会出现「口令正确却进不去」
      setState(session === 'invalid' ? 'need' : 'ok');
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------- token 过期：退回口令页 ---------- */
  useEffect(() => {
    const onExpired = () => {
      setState('need');
      setError('登录已过期，请重新输入口令');
    };
    window.addEventListener('app:auth-expired', onExpired);
    return () => window.removeEventListener('app:auth-expired', onExpired);
  }, []);

  /* ---------- 聚焦输入框 ---------- */
  useEffect(() => {
    if (state === 'need') {
      const timer = setTimeout(() => inputRef.current?.focus(), 120);
      return () => clearTimeout(timer);
    }
  }, [state]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;

    const value = passcode.trim();
    if (!value) {
      setError('请输入口令');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (mode === 'server') {
        await api.login(value);
      } else if (value !== LOCAL_PASSCODE) {
        throw new Error('口令不正确');
      } else {
        try {
          localStorage.setItem(LOCAL_AUTH_KEY, String(Date.now()));
        } catch {
          /* ignore */
        }
      }
      setPasscode('');
      setState('ok');
      // 放行后立刻加载账本，避免页面空一帧
      void localFileStore.autoLoad();
    } catch (err) {
      setError(err instanceof Error ? err.message : '口令校验失败');
      setPasscode('');
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  if (state === 'ok') return <>{children}</>;

  if (state === 'checking') {
    return (
      <div className="app-canvas flex min-h-screen items-center justify-center">
        <div className="relative z-[1] flex flex-col items-center gap-3">
          <Loader2 className="size-7 animate-spin text-[#007AFF]" />
          <p className="text-sm text-muted-foreground">正在连接…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-canvas flex min-h-screen items-center justify-center px-5 py-10">
      <div className="relative z-[1] w-full max-w-[380px]">
        <div className="mb-7 flex flex-col items-center">
          <div className="mb-4 flex size-[68px] items-center justify-center rounded-[20px] bg-[#23231F] shadow-sm">
            <Lock className="size-7 text-white/85" strokeWidth={1.6} />
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">资产管家</h1>
          <p className="mt-1.5 text-[13px] text-muted-foreground">输入口令后查看你的账本</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-black/[0.05] bg-white p-5 shadow-sm"
        >
          <label
            htmlFor="passcode"
            className="mb-2 block text-[12px] font-medium text-muted-foreground"
          >
            访问口令
          </label>

          <div
            className={`flex h-11 items-center gap-2 rounded-xl border bg-white px-3 transition-colors ${
              error
                ? 'border-[#FF3B30]/45 focus-within:ring-2 focus-within:ring-[#FF3B30]/25'
                : 'border-border focus-within:border-[#007AFF]/50 focus-within:ring-2 focus-within:ring-[#007AFF]/20'
            }`}
          >
            <input
              id="passcode"
              ref={inputRef}
              type={visible ? 'text' : 'password'}
              value={passcode}
              onChange={(e) => {
                setPasscode(e.target.value);
                if (error) setError(null);
              }}
              placeholder="请输入口令"
              autoComplete="current-password"
              spellCheck={false}
              disabled={busy}
              className="min-w-0 flex-1 bg-transparent text-[15px] tracking-wide text-foreground outline-none placeholder:text-black/25 disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-black/35 transition-colors hover:bg-black/[0.04] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40"
              aria-label={visible ? '隐藏口令' : '显示口令'}
              tabIndex={-1}
            >
              {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>

          {error && <p className="mt-2 text-[12px] text-[#FF3B30]">{error}</p>}

          <button
            type="submit"
            disabled={busy || !passcode.trim()}
            className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#007AFF] text-[15px] font-medium text-white transition-colors hover:bg-[#0066CC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-[#007AFF]/40"
          >
            {busy ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                验证中…
              </>
            ) : (
              <>
                <ShieldCheck className="size-4" strokeWidth={2} />
                进入
              </>
            )}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
          {mode === 'server' ? (
            <>
              <Wifi className="size-3.5" strokeWidth={1.8} />
              <span>已连接本机数据服务，同网设备共用一份账本</span>
            </>
          ) : (
            <>
              <HardDrive className="size-3.5" strokeWidth={1.8} />
              <span>离线模式，数据仅存在当前浏览器</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
