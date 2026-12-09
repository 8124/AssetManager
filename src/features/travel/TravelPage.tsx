import { useMemo, useState } from 'react';
import {
  Plane,
  Globe2,
  Wallet,
  CalendarClock,
  RefreshCw,
  FolderOpen,
  Archive,
  AlertCircle,
} from 'lucide-react';
import AppHeader from '@/components/layout/AppHeader';
import { StatCard } from '@/components/shared/StatCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatNumber } from '@/lib/format';
import {
  daysBetween,
  groupTripsByCountry,
  groupTripsByYear,
  summarizeTrips,
  type ITrip,
} from '@/domain/travel';
import { useTravelTrips } from './hooks';
import { canPickFolder } from './travelSource';
import WorldMap from './components/WorldMap';
import TripDetailDialog from './components/TripDetailDialog';
import CountryTimelineDialog from './components/CountryTimelineDialog';

/** 今天（本地时区）的 YYYY-MM-DD */
function todayString(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export default function TravelPage() {
  const { trips, errors, loading, dirName, needsPermission, emptyDir, message, chooseFolder } = useTravelTrips();
  const [selected, setSelected] = useState<ITrip | null>(null);
  /** 打开时间线的国家（null = 没打开）；与「选中的某趟行程」分开，关掉详情还能回到时间线 */
  const [countryOpen, setCountryOpen] = useState<string | null>(null);
  const [year, setYear] = useState('all');

  const years = useMemo(
    () => groupTripsByYear(trips).map((group) => group.year).filter((y) => y !== '未知'),
    [trips],
  );

  const visibleTrips = useMemo(
    () => (year === 'all' ? trips : trips.filter((trip) => trip.startDate.startsWith(year))),
    [trips, year],
  );

  const stats = useMemo(() => summarizeTrips(visibleTrips), [visibleTrips]);

  /** 国家 → 该国家的全部行程（弹窗里给完整历史，不受地图年份筛选影响） */
  const byCountry = useMemo(() => groupTripsByCountry(trips), [trips]);

  const daysAgo = useMemo(() => {
    const diff = daysBetween(stats.lastTripDate, todayString());
    return diff != null && diff >= 0 ? diff : null;
  }, [stats.lastTripDate]);

  /** 点地图上的国家：弹出这个国家的时间线，再在里面挑某一趟看详情 */
  const handleSelectCountry = (country: string) => {
    setSelected(null);
    setCountryOpen(country);
  };

  const closeCountryDialog = () => {
    setCountryOpen(null);
    setSelected(null);
  };

  const countryTrips = countryOpen ? (byCountry.get(countryOpen) ?? []) : [];

  return (
    <div className="relative">
      <AppHeader />

      <main className="py-5 md:py-6">
        <div className="max-w-6xl mx-auto px-4 md:px-6 space-y-4">
          {/* 概览：md 断点下 4 列会把「¥3,897 / 2026-05-17」挤到省略号，所以 lg 才分 4 列 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            <StatCard
              label="旅行次数"
              value={stats.tripCount}
              icon={Plane}
              accent="text-[#007AFF]"
              bg="bg-[#007AFF]/10"
            />
            <StatCard
              label="去过的地方"
              value={stats.placeCount}
              icon={Globe2}
              accent="text-[#34C759]"
              bg="bg-[#34C759]/10"
            />
            <StatCard
              label="总花费"
              value={`¥${formatNumber(stats.totalCost, 0, 0)}`}
              icon={Wallet}
              accent="text-[#FF9500]"
              bg="bg-[#FF9500]/10"
            />
            <StatCard
              label="上次旅行日期"
              value={
                stats.lastTripDate ? (
                  <span className="text-xl md:text-2xl">{stats.lastTripDate}</span>
                ) : (
                  '—'
                )
              }
              hint={
                stats.lastTripDate
                  ? daysAgo != null
                    ? `已过 ${daysAgo} 天`
                    : '就是今天'
                  : stats.tripCount > 0
                    ? '记录里没填日期'
                    : '还没有旅行记录'
              }
              icon={CalendarClock}
              accent="text-[#AF52DE]"
              bg="bg-[#AF52DE]/10"
            />
          </div>

          {/* 世界地图 */}
          <Card className="rounded-[20px] border-black/[0.06] bg-white shadow-none overflow-hidden">
            <CardHeader className="pb-1 pt-4 flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-[13.5px] font-semibold tracking-[-0.01em] flex items-center gap-2">
                世界地图
                <span className="text-[12px] font-normal text-muted-foreground">
                  {stats.countryCount > 0 ? `去过 ${stats.countryCount} 个国家/地区` : '还没有旅行记录'}
                </span>
              </CardTitle>
              {years.length > 1 && (
                <div className="flex items-center gap-0.5 bg-black/[0.04] rounded-full p-0.5 overflow-x-auto">
                  {['all', ...years].map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setYear(item)}
                      className={`px-2.5 py-1 text-[12px] rounded-full transition-colors whitespace-nowrap ${
                        year === item
                          ? 'bg-white text-foreground shadow-sm font-medium'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {item === 'all' ? '全部' : item}
                    </button>
                  ))}
                </div>
              )}
            </CardHeader>
            <CardContent className="pt-0">
              {loading ? (
                <div className="h-[320px] md:h-[460px] flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                  <RefreshCw className="size-5 animate-spin text-[#007AFF]" />
                  正在读取旅行记录…
                </div>
              ) : needsPermission || emptyDir || trips.length === 0 ? (
                <TravelEmptyState
                  needsPermission={needsPermission}
                  canPick={canPickFolder()}
                  onChoose={() => void chooseFolder()}
                  dirName={dirName}
                  hint={message}
                />
              ) : (
                <WorldMap
                  trips={visibleTrips}
                  selectedCountry={selected?.country || countryOpen}
                  onSelectCountry={handleSelectCountry}
                />
              )}
            </CardContent>
          </Card>

          {/* 解析失败的提示 */}
          {errors.length > 0 && (
            <div className="rounded-xl border border-[#FF3B30]/20 bg-[#FF3B30]/5 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-[#C40012]">
                <AlertCircle className="size-3.5" />
                以下文件没能读取
              </p>
              <ul className="mt-1 space-y-0.5 pl-5 text-[12px] text-[#C40012]/80 list-disc">
                {errors.map((item) => (
                  <li key={item.file}>
                    {item.file}：{item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <footer className="w-full pt-2 pb-8">
            <div className="text-center text-xs text-muted-foreground">
              旅行记录只读取你本地的 Excel 文件 · 不上传、不联网
            </div>
          </footer>
        </div>
      </main>

      <CountryTimelineDialog
        country={countryOpen}
        trips={countryTrips}
        onClose={closeCountryDialog}
        onPick={(trip) => setSelected(trip)}
      />
      <TripDetailDialog trip={selected} onOpenChange={(open) => !open && setSelected(null)} />
    </div>
  );
}

interface ITravelEmptyStateProps {
  needsPermission: boolean;
  canPick: boolean;
  onChoose: () => void;
  dirName: string;
  hint?: string;
}

function TravelEmptyState({ needsPermission, canPick, onChoose, dirName, hint }: ITravelEmptyStateProps) {
  return (
    <div className="h-[320px] md:h-[420px] flex flex-col items-center justify-center text-center px-6">
      <div className="size-12 rounded-2xl bg-[#007AFF]/10 flex items-center justify-center mb-3">
        <Archive className="size-5 text-[#007AFF]" />
      </div>
      <p className="text-sm font-semibold text-foreground">还没有读到旅行记录</p>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
        用项目根目录的 <span className="font-medium text-foreground">旅行记录模板.xlsx</span> 填一趟行程，
        另存到 <span className="font-medium text-foreground">{dirName}/</span> 目录，文件名用
        <span className="font-medium text-foreground">目的地+出发日期</span>（如 东京20260512.xlsx），
        回到本页即自动读取。老的「事项 / 费用 / 备注」表格也能直接读。
      </p>
      {hint && <p className="mt-2 text-[12px] text-muted-foreground/80">{hint}</p>}
      {needsPermission && canPick && (
        <Button size="sm" variant="secondary" className="mt-4" onClick={onChoose}>
          <FolderOpen className="size-3.5 mr-1.5" />
          选择旅行记录文件夹
        </Button>
      )}
    </div>
  );
}
