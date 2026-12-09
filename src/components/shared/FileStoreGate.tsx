import { useState, useEffect, type ReactNode } from 'react';
import { FolderOpen, FilePlus, HardDrive, Loader2, BookOpen, Check, CloudUpload } from 'lucide-react';
import { toast } from 'sonner';
import { localFileStore, type ILedgerMeta } from '@/store/localFileStore';

interface FileStoreGateProps {
  children: ReactNode;
}

/**
 * 账本门控组件
 *
 * 有后端时：打开页面自动加载上次用的账本（数据在 Mac 的 data/ledgers.json 里）。
 * 没有后端时：退回浏览器本地快照，行为与旧版一致。
 * 只有在「一个账本都没有」时才会显示这个引导页。
 */
export default function FileStoreGate({ children }: FileStoreGateProps) {
  const [ready, setReady] = useState(localFileStore.isReady());
  const [autoLoading, setAutoLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ledgers, setLedgers] = useState<ILedgerMeta[]>([]);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [migrating, setMigrating] = useState(false);

  useEffect(() => {
    return localFileStore.subscribe(() => {
      setReady(localFileStore.isReady());
    });
  }, []);

  // 挂载时自动加载
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ok = await localFileStore.autoLoad();
      if (cancelled) return;
      setAutoLoading(false);
      if (ok) {
        setReady(true);
        return;
      }
      try {
        setLedgers(await localFileStore.listLedgers());
      } catch {
        setLedgers([]);
      }
      try {
        setLegacyAvailable(await localFileStore.hasLegacyData());
      } catch {
        setLegacyAvailable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSwitch = async (id: string) => {
    setSwitchingId(id);
    try {
      await localFileStore.switchLedger(id);
      toast.success('账本已加载');
      setReady(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载账本失败');
    } finally {
      setSwitchingId(null);
    }
  };

  /* 把浏览器里的旧账本上传到后端 */
  const handleMigrate = async () => {
    setMigrating(true);
    try {
      const { count } = await localFileStore.migrateLegacy();
      if (count > 0) {
        toast.success(`已把 ${count} 个本机账本同步到服务器`);
        const ok = await localFileStore.autoLoad();
        if (ok) setReady(true);
        else setLedgers(await localFileStore.listLedgers());
      } else {
        toast.error('没有找到可迁移的本机数据');
      }
      setLegacyAvailable(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '迁移失败');
    } finally {
      setMigrating(false);
    }
  };

  if (ready) {
    return <>{children}</>;
  }

  if (autoLoading) {
    return (
      <div className="app-canvas min-h-screen flex items-center justify-center">
        <div className="relative z-[1] flex flex-col items-center gap-3">
          <Loader2 className="size-8 text-[#007AFF] animate-spin" />
          <p className="text-sm text-muted-foreground">正在加载账本…</p>
        </div>
      </div>
    );
  }

  const serverMode = localFileStore.isServerMode();

  return (
    <div className="app-canvas min-h-screen flex items-center justify-center px-4 py-8">
      <div className="relative z-[1] w-full max-w-md">
        <div className="flex justify-center mb-6">
          <div className="size-20 rounded-2xl bg-white shadow-sm flex items-center justify-center">
            <HardDrive className="size-10 text-[#007AFF]" />
          </div>
        </div>

        <h1 className="text-2xl font-bold text-center text-foreground mb-2">资产管家</h1>
        <p className="text-sm text-center text-muted-foreground mb-8">
          {serverMode
            ? '账本存在本机，同局域网的电脑和手机共用同一份数据'
            : '离线模式：数据存在当前浏览器，点右上角「保存」可下载 JSON 副本'}
        </p>

        {/* 已有账本列表 */}
        {ledgers.length > 0 && (
          <div className="bg-white rounded-2xl shadow-sm p-4 mb-4">
            <p className="text-xs font-medium text-muted-foreground mb-3 px-1">
              已有账本（点击打开）
            </p>
            <div className="space-y-1">
              {ledgers.map((ledger) => (
                <button
                  key={ledger.id}
                  onClick={() => handleSwitch(ledger.id)}
                  disabled={switchingId === ledger.id}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-accent transition-colors text-left disabled:opacity-50"
                >
                  <div className="size-8 rounded-lg bg-[#007AFF]/10 flex items-center justify-center shrink-0">
                    {switchingId === ledger.id ? (
                      <Loader2 className="size-4 text-[#007AFF] animate-spin" />
                    ) : (
                      <BookOpen className="size-4 text-[#007AFF]" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {ledger.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {ledger.fileName || (serverMode ? '本机服务器账本' : '浏览器本地账本')}
                    </p>
                  </div>
                  <Check className="size-4 text-muted-foreground/40 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="bg-white rounded-2xl shadow-sm p-6 space-y-4">
          <button
            onClick={() => {
              localFileStore
                .createLedger()
                .then(() => {
                  toast.success('新账本已创建');
                  setReady(true);
                })
                .catch((err: { name?: string; message?: string }) => {
                  if (err?.name !== 'AbortError') {
                    setError(err?.message || '创建账本失败');
                  }
                });
            }}
            className="w-full flex items-center justify-center gap-2 bg-[#007AFF] hover:bg-[#0066CC] text-white rounded-lg min-h-10 px-4 text-sm font-medium transition-colors"
          >
            <FilePlus className="size-4" />
            新建账本
          </button>

          <div className="flex items-center gap-3">
            <div className="flex-1 h-px bg-border" />
            <span className="text-xs text-muted-foreground">或</span>
            <div className="flex-1 h-px bg-border" />
          </div>

          <button
            onClick={() => {
              localFileStore
                .openLedgerFile()
                .then(() => {
                  toast.success('账本已导入');
                  setReady(true);
                })
                .catch((err: { name?: string; message?: string }) => {
                  if (err?.name !== 'AbortError') {
                    setError(err?.message || '导入账本失败');
                  }
                });
            }}
            className="w-full flex items-center justify-center gap-2 border border-border bg-white hover:bg-accent text-foreground rounded-lg min-h-10 px-4 text-sm font-medium transition-colors"
          >
            <FolderOpen className="size-4" />
            导入 JSON 账本文件
          </button>
        </div>

        {/* 旧数据迁移：浏览器里还留着以前的账本时给个入口 */}
        {legacyAvailable && (
          <div className="mt-4 bg-white rounded-2xl shadow-sm p-4">
            <p className="text-xs text-muted-foreground mb-3 px-1">
              检测到本机浏览器里还有旧账本，可以搬到服务器上（搬一次即可）
            </p>
            <button
              onClick={handleMigrate}
              disabled={migrating}
              className="w-full flex items-center justify-center gap-2 border border-[#007AFF]/25 bg-[#007AFF]/[0.06] hover:bg-[#007AFF]/[0.1] text-[#007AFF] rounded-lg min-h-10 px-4 text-sm font-medium transition-colors disabled:opacity-60"
            >
              {migrating ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CloudUpload className="size-4" />
              )}
              {migrating ? '正在同步…' : '把本机旧数据同步到服务器'}
            </button>
          </div>
        )}

        {error && <p className="mt-4 text-sm text-center text-[#FF3B30]">{error}</p>}

        <p className="mt-8 text-xs text-center text-muted-foreground">
          {serverMode
            ? '改动会实时写入本机 data/ledgers.json，手机和电脑看到的是同一份'
            : '数据会在本地自动留存，刷新不丢失；点右上角「保存」下载 JSON 副本'}
        </p>
      </div>
    </div>
  );
}
