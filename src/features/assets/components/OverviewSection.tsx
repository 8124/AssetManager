import { Shapes, CalendarRange, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/shared/StatCard';
import { formatMonthDay, formatNumber } from '@/lib/format';
import type { IRecordLineEntry } from '@/domain/asset';
import RecordSnapshotsCard from './RecordSnapshotsCard';

interface OverviewSectionProps {
  totalCNY: number;
  /** 资产种类数（去重后的类别数量） */
  categoryCount: number;
  latestDate: string;
  /** 上一次更新的日期（YYYY-MM-DD）；无可对比数据时为 null */
  prevDate: string | null;
  growthPct: number;
  /** 最近更新相对上一次更新的金额变化（人民币）；无可对比数据时为 null */
  growthAmount: number | null;
  /** 今年平均资产（人民币），无本年度数据时为 null */
  yearAvg: number | null;
  /** 今年变化（本年度最后一笔快照总额 − 第一笔），无可比较数据时为 null */
  yearChange: number | null;
  /** 今年变化百分比（同上口径），无法计算时为 null */
  yearChangePct: number | null;
  /** 按日期聚合的资产快照列表（趋势图 / 快照列表数据源） */
  recordLine: IRecordLineEntry[];
  onAddClick: () => void;
  onRecordsClick: () => void;
}

/** 涨跌配色：涨（红）/ 跌（绿）/ 持平（中性），沿用国内习惯 */
function deltaTone(value: number | null) {
  if (value == null || value === 0) return { text: 'text-black/45', chip: 'bg-black/[0.04]' };
  return value > 0
    ? { text: 'text-[#D9332B]', chip: 'bg-[#FF3B30]/[0.07]' }
    : { text: 'text-[#1E8A4C]', chip: 'bg-[#34C759]/[0.10]' };
}

/** 变化胶囊：标签 + 百分比 + 金额，作为「总资产」下方的次级信息 */
function DeltaPill({
  label,
  pct,
  amount,
  title,
}: {
  label: string;
  pct: number | null;
  amount: number | null;
  title?: string;
}) {
  const hasValue = amount != null;
  const tone = deltaTone(amount);
  const sign = amount == null || amount === 0 ? '' : amount > 0 ? '+' : '-';
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
        hasValue ? tone.chip : 'bg-black/[0.04]'
      }`}
    >
      <span className="text-[12px] text-black/45">{label}</span>
      {hasValue ? (
        <span className={`text-[12px] font-semibold tabular-nums ${tone.text}`}>
          {pct != null ? `${sign}${Math.abs(pct).toFixed(1)}%` : '—'}
          <span className="mx-1 font-normal text-black/25">·</span>
          {sign}¥{formatNumber(Math.abs(amount), 2, 2)}
        </span>
      ) : (
        <span className="text-[12px] text-black/35">暂无对比</span>
      )}
    </span>
  );
}

/** 总资产迷你趋势线：一条折线 + 淡渐变填充，给大留白处一点呼吸感的细节 */
function Sparkline({ entries }: { entries: IRecordLineEntry[] }) {
  const points = [...entries].sort((a, b) => a.date.localeCompare(b.date)).slice(-28);
  if (points.length < 2) return null;

  const W = 260;
  const H = 68;
  const pad = 3;
  const values = points.map((p) => p.tolamount);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (points.length - 1)) * (W - pad * 2);
  const y = (v: number) => H - pad - ((v - min) / span) * (H - pad * 2);
  const line = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.tolamount).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z`;
  const lastY = y(points[points.length - 1].tolamount);

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0" aria-hidden="true">
      <defs>
        <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#007AFF" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#007AFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#spark-fill)" />
      <path
        d={line}
        fill="none"
        stroke="#007AFF"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.7"
      />
      <circle cx={x(points.length - 1)} cy={lastY} r="2.5" fill="#007AFF" />
    </svg>
  );
}

export default function OverviewSection({
  totalCNY,
  categoryCount,
  latestDate,
  prevDate,
  growthPct,
  growthAmount,
  yearAvg,
  yearChange,
  yearChangePct,
  recordLine,
  onAddClick,
  onRecordsClick,
}: OverviewSectionProps) {
  const formatTotal = (val: number) => formatNumber(val, 2, 2);

  return (
    <section className="mb-4 w-full md:mb-5">
      <div className="mx-auto max-w-6xl px-4 md:px-6">
        {/* 页头：标题 + 一句话状态，右侧主行动 */}
        <div className="mb-4 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-foreground">
              资产总览
            </h1>
            <p className="mt-1 truncate text-[12.5px] text-black/40">
              {recordLine.length > 0
                ? `最近更新 ${latestDate ? formatMonthDay(latestDate) : '—'}`
                : '还没有数据，先记一笔开始'}
            </p>
          </div>
          <Button
            onClick={onAddClick}
            size="sm"
            className="h-9 shrink-0 rounded-[10px] bg-[#007AFF] px-3.5 shadow-none hover:bg-[#0066CC]"
          >
            <Plus className="size-3.5" />
            记一笔
          </Button>
        </div>

        {/* 主卡：总资产 + 年内 / 较上月变化 + 迷你趋势 */}
        <div className="relative overflow-hidden rounded-[20px] border border-black/[0.06] bg-white px-5 py-5 md:px-7 md:py-6">
          {/* 右上角一层极淡的蓝色光晕，给纯白卡片一点体积感 */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_150%_at_100%_0%,rgba(0,122,255,0.07),rgba(0,122,255,0)_58%)]"
          />
          <div className="relative flex flex-col gap-5 md:flex-row md:items-stretch md:justify-between md:gap-8">
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-black/45">总资产 · 人民币</p>
              <p className="mt-2.5 text-[34px] leading-none font-semibold tracking-[-0.025em] tabular-nums text-foreground md:text-[42px]">
                ¥ {formatTotal(totalCNY)}
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <DeltaPill label="今年" pct={yearChangePct} amount={yearChange} />
                <DeltaPill
                  label="较上月"
                  pct={growthPct}
                  amount={growthAmount}
                  title={
                    prevDate
                      ? `与上个月最后一条记录（${formatMonthDay(prevDate)}）对比`
                      : undefined
                  }
                />
              </div>
            </div>

            {/* 右侧：最近的走势轮廓，只做气质点缀，不抢数字的注意力；数据不足两点时不占位 */}
            {recordLine.length >= 2 && (
              <div className="hidden shrink-0 items-end md:flex">
                <Sparkline entries={recordLine} />
              </div>
            )}
          </div>
        </div>

        {/* 次级指标：今年平均资产 / 记录条数 / 资产种类 */}
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {/* 手机上金额较长，独占一行，避免被两列挤成省略号 */}
          <div className="col-span-2 sm:col-span-1">
            <StatCard
              label="今年平均资产"
              value={yearAvg != null ? `¥ ${formatTotal(yearAvg)}` : '—'}
              icon={CalendarRange}
              accent="text-[#AF52DE]/60"
              valueClass={yearAvg != null ? 'text-foreground' : 'text-black/25'}
            />
          </div>

          {/* 记录条数：点开可修改 / 删除对应日期的快照 */}
          <RecordSnapshotsCard recordLine={recordLine} />

          <StatCard
            label="资产种类"
            value={`${categoryCount}`}
            icon={Shapes}
            accent="text-[#34C759]/70"
            clickable
            onClick={onRecordsClick}
          />
        </div>
      </div>
    </section>
  );
}
