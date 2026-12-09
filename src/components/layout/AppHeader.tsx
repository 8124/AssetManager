import { useState, useEffect } from 'react';
import { Download, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { localFileStore } from '@/store/localFileStore';
import { useExchangeRate } from '@/hooks/useExchangeRate';
import LedgerSelector from '@/components/shared/LedgerSelector';

/**
 * 顶部导航栏：品牌 + 账本选择器 + 汇率 + 保存（下载 JSON 副本）。
 *
 * 视觉：一条 56px 的极细横条，只靠一条发丝线和内容分层，不用阴影和彩色块，
 * 让注意力落在下方的资产数字上（对齐 macOS 工具栏 + Claude 的克制排版）。
 */
export default function AppHeader() {
  const { rateInfo } = useExchangeRate();
  const [dirty, setDirty] = useState(localFileStore.isDirty());

  useEffect(() => {
    return localFileStore.subscribe(() => {
      setDirty(localFileStore.isDirty());
    });
  }, []);

  /* ---------- 保存（下载 JSON 副本） ---------- */
  const handleExport = () => {
    const fileName = localFileStore.exportToDownload();
    toast.success(`已保存为 JSON 文件：${fileName}`);
  };

  /* ---------- 锁定：注销 token 并回到口令页 ---------- */
  const handleLock = async () => {
    await localFileStore.signOut();
    if (localFileStore.isServerMode()) {
      window.location.reload();
    } else {
      try {
        localStorage.removeItem('__app_local_auth_ok');
      } catch {
        /* ignore */
      }
      window.location.reload();
    }
  };

  // 汇率更新时间只在 hover 的 title 里给出，不在界面上占一行小字
  const updatedTime = format(rateInfo.updatedAt, 'MM-dd HH:mm', { locale: zhCN });

  return (
    <header className="sticky top-0 z-50 w-full border-b border-black/[0.06] bg-[#F7F7F5]/70 backdrop-blur-2xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 md:px-6">
        {/* 左：品牌标记 + 账本 */}
        <div className="flex min-w-0 items-center gap-1">
          <div className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-[#23231F] text-[12.5px] font-semibold leading-none text-white/90">
            资
          </div>
          <LedgerSelector />
        </div>

        {/* 右：汇率 + 保存 */}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <div
            className="flex h-8 items-center gap-1.5 rounded-full border border-black/[0.06] bg-white px-2 sm:px-2.5"
            title={`USD/CNY 汇率，更新于 ${updatedTime}`}
          >
            <span className="text-[11px] font-medium text-black/35">USD/CNY</span>
            <span className="text-[12px] font-semibold tabular-nums text-foreground">
              {rateInfo.rate.toFixed(4)}
            </span>
          </div>

          <button
            onClick={handleExport}
            className={`flex size-8 items-center justify-center rounded-full transition-colors hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40 ${
              dirty ? 'text-[#D97A16]' : 'text-black/40 hover:text-foreground'
            }`}
            aria-label="保存为 JSON 文件"
            title={dirty ? '有未保存改动，点击保存（下载 JSON 副本）' : '保存（下载 JSON 副本）'}
          >
            <Download className="size-4" strokeWidth={1.8} />
          </button>

          <button
            onClick={handleLock}
            className="flex size-8 items-center justify-center rounded-full text-black/40 transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40"
            aria-label="锁定"
            title="锁定（下次需重新输入口令）"
          >
            <Lock className="size-4" strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </header>
  );
}
