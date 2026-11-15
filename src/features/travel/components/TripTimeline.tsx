/**
 * 行程时间线（只渲染列表本体，不带外框）。
 *
 * 为什么不做卡片网格：用户会「同一个国家去很多次」，网格里每次行程看起来都是
 * 并列的一张卡，看不出先后。时间线按年份分段、按日期倒序，重复到访会在卡片上
 * 标出「第 N 次」，一屏就能看出出行节奏；具体每天去了哪仍然点开详情看。
 *
 * 外框由容器负责（当前是国家行程弹窗），这样时间线能同时用在弹窗和页面里。
 */

import { useMemo } from 'react';
import { ChevronRight, Route } from 'lucide-react';
import { formatNumber } from '@/lib/format';
import { groupTripsByYear, type ITrip } from '@/domain/travel';

interface TripTimelineProps {
  /** 已按日期倒序排好的行程（通常是某个国家的全部行程） */
  trips: ITrip[];
  /** 算「第几次去这个国家」用的全集；默认用 trips 本身 */
  repeatSource?: ITrip[];
  /** 在国家弹窗里国家名是重复信息，可以关掉 */
  showCountry?: boolean;
  onPick: (trip: ITrip) => void;
}

/** 「这个国家是我第几次去」：按日期正序编排序号 */
type RepeatInfo = Map<string, { index: number; total: number }>;

function buildRepeatInfo(trips: ITrip[]): RepeatInfo {
  const byCountry = new Map<string, ITrip[]>();
  [...trips]
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .forEach((trip) => {
      if (!trip.country) return;
      const list = byCountry.get(trip.country) ?? [];
      list.push(trip);
      byCountry.set(trip.country, list);
    });

  const info: RepeatInfo = new Map();
  for (const list of byCountry.values()) {
    if (list.length < 2) continue;
    list.forEach((trip, i) => info.set(trip.id, { index: i + 1, total: list.length }));
  }
  return info;
}

/** 卡片上的日期区间：同年只显示 月-日 */
function rangeText(trip: ITrip): string {
  if (!trip.startDate) return '未填日期';
  const start = trip.startDate.slice(5);
  if (!trip.endDate || trip.endDate === trip.startDate) return start;
  const sameYear = trip.startDate.slice(0, 4) === trip.endDate.slice(0, 4);
  const end = sameYear ? trip.endDate.slice(5) : trip.endDate;
  return `${start} – ${end}`;
}

export default function TripTimeline({
  trips,
  repeatSource,
  showCountry = true,
  onPick,
}: TripTimelineProps) {
  const groups = useMemo(() => {
    const all = groupTripsByYear(trips);
    // 「未知」日期（Excel 没填）永远排在最后
    return [...all.filter((g) => g.year !== '未知'), ...all.filter((g) => g.year === '未知')];
  }, [trips]);
  const repeat = useMemo(() => buildRepeatInfo(repeatSource ?? trips), [repeatSource, trips]);

  if (groups.length === 0) {
    return <p className="py-10 text-center text-xs text-muted-foreground">还没有可显示的行程</p>;
  }

  return (
    <div className="space-y-4">
      {groups.map((group) => {
        const yearCost = group.trips.reduce((sum, trip) => sum + trip.totalCost, 0);
        return (
          <section key={group.year}>
            {/* 年份分段：吸顶，长列表滚动时也能看到自己在哪一年 */}
            <div className="sticky top-0 z-10 flex items-center gap-2 bg-white/95 py-1.5 backdrop-blur-sm">
              <span className="text-xs font-bold tabular-nums text-foreground">
                {group.year === '未知' ? '未标注日期' : group.year}
              </span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {group.trips.length} 趟 · ¥{formatNumber(yearCost, 0, 0)}
              </span>
              <div className="h-px flex-1 bg-border/70" />
            </div>

            <ol className="relative mt-1 ml-1 space-y-2 border-l border-border pl-4">
              {group.trips.map((trip) => {
                const repeatInfo = repeat.get(trip.id);
                const categoryHint = trip.costByCategory
                  .slice(0, 2)
                  .map((item) => `${item.name} ${Math.round((item.value / (trip.totalCost || 1)) * 100)}%`)
                  .join(' · ');

                return (
                  <li key={trip.id} className="relative">
                    <span className="absolute left-[-21px] top-[17px] size-2.5 rounded-full bg-[#007AFF] ring-[3px] ring-white" />
                    <button
                      type="button"
                      onClick={() => onPick(trip)}
                      className="group w-full rounded-xl border border-border/50 bg-white px-3.5 py-2.5 text-left shadow-sm transition-all hover:-translate-y-px hover:border-[#007AFF]/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF] focus-visible:ring-offset-2"
                    >
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="rounded bg-[#007AFF]/10 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[#007AFF]">
                              {rangeText(trip)}
                            </span>
                            <span className="truncate text-sm font-semibold text-foreground">
                              {trip.title}
                            </span>
                            {showCountry && trip.country && (
                              <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                {trip.country}
                              </span>
                            )}
                            {repeatInfo && (
                              <span
                                className="rounded bg-[#FF9500]/10 px-1 py-0.5 text-[10px] text-[#B25C00]"
                                title={`${trip.country} 共去过 ${repeatInfo.total} 次`}
                              >
                                第 {repeatInfo.index} 次
                              </span>
                            )}
                          </div>

                          {trip.summary ? (
                            <p className="mt-1.5 text-[12px] leading-relaxed text-foreground/70 line-clamp-2">
                              {trip.summary}
                            </p>
                          ) : (
                            <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground/70">
                              这趟没写简述
                            </p>
                          )}

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                            {trip.days != null && <span className="tabular-nums">{trip.days} 天</span>}
                            {trip.schedule.length > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <Route className="size-3" />
                                {trip.schedule.length} 个安排
                              </span>
                            )}
                            {categoryHint && <span className="truncate">{categoryHint}</span>}
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold tabular-nums text-foreground">
                            ¥{formatNumber(trip.totalCost, 0, 0)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">总花费</p>
                        </div>
                        <ChevronRight className="mt-3 size-4 shrink-0 text-muted-foreground/40 transition-colors group-hover:text-[#007AFF]" />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
