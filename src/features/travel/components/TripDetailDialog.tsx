import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, FileSpreadsheet, Route, Wallet } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { buildCategoryColorMap } from '@/lib/charts';
import { formatNumber } from '@/lib/format';
import type { ITrip } from '@/domain/travel';

interface TripDetailDialogProps {
  trip: ITrip | null;
  onOpenChange: (open: boolean) => void;
}

type Tab = 'schedule' | 'cost';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 把同一天的日程聚在一起，没有日期的归到「未标注」 */
function groupSchedule(trip: ITrip) {
  const map = new Map<string, ITrip['schedule']>();
  for (const item of trip.schedule) {
    const key = item.date || '未标注日期';
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  return Array.from(map, ([date, items]) => ({ date, items }));
}

function dateLabel(date: string): string {
  if (!date) return '未标注日期';
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日 ${weekday}`;
}

export default function TripDetailDialog({ trip, onOpenChange }: TripDetailDialogProps) {
  const [tab, setTab] = useState<Tab>('schedule');

  // 换了一趟旅行就回到日程页签
  useEffect(() => {
    setTab('schedule');
  }, [trip?.id]);

  const groups = useMemo(() => (trip ? groupSchedule(trip) : []), [trip]);

  const categoryColors = useMemo(() => {
    if (!trip) return {} as Record<string, string>;
    return buildCategoryColorMap(trip.costByCategory.map((item) => item.name));
  }, [trip]);

  const range = trip
    ? trip.startDate
      ? trip.endDate && trip.endDate !== trip.startDate
        ? `${trip.startDate} ~ ${trip.endDate}`
        : trip.startDate
      : '未填写日期'
    : '';

  return (
    <Dialog open={!!trip} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[720px] max-h-[86vh] flex flex-col p-0 gap-0 overflow-hidden">
        {trip && (
          <>
            <DialogHeader className="px-6 pt-5 pb-4 border-b border-border/40 bg-white">
              <div className="flex items-start justify-between gap-4 pr-8">
                <div className="min-w-0">
                  <DialogTitle className="text-xl font-bold flex items-center gap-2">
                    <span className="truncate">{trip.title}</span>
                    {trip.country && (
                      <span className="text-xs font-normal text-muted-foreground shrink-0">
                        {trip.country}
                      </span>
                    )}
                  </DialogTitle>
                  <DialogDescription className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <CalendarDays className="size-3.5" />
                      {range}
                    </span>
                    {trip.days != null && <span>{trip.days} 天</span>}
                    {trip.schedule.length > 0 && <span>{trip.schedule.length} 个安排</span>}
                  </DialogDescription>
                  {trip.summary && (
                    <p className="mt-2 text-xs leading-relaxed text-foreground/70 line-clamp-3">
                      {trip.summary}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[11px] text-muted-foreground">总花费</p>
                  <p className="text-xl font-extrabold tabular-nums text-[#FF9500]">
                    ¥{formatNumber(trip.totalCost, 2, 2)}
                  </p>
                </div>
              </div>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto px-6 py-4">
              {/* 日程 / 费用切换 */}
              <div className="mb-3 flex items-center gap-0.5 bg-muted rounded-lg p-0.5 w-fit">
                <TabButton
                  active={tab === 'schedule'}
                  onClick={() => setTab('schedule')}
                  icon={<Route className="size-3.5" />}
                  label="日程"
                  count={trip.schedule.length}
                />
                <TabButton
                  active={tab === 'cost'}
                  onClick={() => setTab('cost')}
                  icon={<Wallet className="size-3.5" />}
                  label="费用"
                  count={trip.expenses.length}
                />
              </div>

              {tab === 'schedule' &&
                (groups.length === 0 ? (
                  <EmptyHint text="这张表里没有「日程」数据，在 Excel 里加一个名为「日程」的 sheet 就能显示。" />
                ) : (
                  <div className="rounded-xl border border-border/50 bg-white divide-y divide-border/40">
                    {groups.map((group) => (
                      <div key={group.date} className="flex gap-3 px-3 py-2.5">
                        <span className="w-[88px] shrink-0 pt-0.5 text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                          {dateLabel(group.date)}
                        </span>
                        <ul className="flex-1 min-w-0 space-y-1">
                          {group.items.map((item, index) => (
                            <li key={`${group.date}-${index}`} className="flex gap-2 text-sm leading-snug">
                              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#007AFF]/60" />
                              <span className="text-foreground">{item.title}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ))}

              {tab === 'cost' &&
                (trip.expenses.length === 0 ? (
                  <EmptyHint text="这张表里没有费用数据，在 Excel 里加一个名为「费用」的 sheet 即可。" />
                ) : (
                  <div className="space-y-3">
                    {/* 分类占比 */}
                    <div className="space-y-1.5 rounded-xl border border-border/50 bg-white px-3 py-2.5">
                      {trip.costByCategory.map((item) => {
                        const pct = trip.totalCost > 0 ? (item.value / trip.totalCost) * 100 : 0;
                        return (
                          <div key={item.name} className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-muted-foreground truncate">
                              {item.name}
                            </span>
                            <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(pct, 2)}%`,
                                  backgroundColor: categoryColors[item.name],
                                }}
                              />
                            </div>
                            <span className="w-24 shrink-0 text-right text-xs tabular-nums text-foreground/80">
                              ¥{formatNumber(item.value, 2, 2)}
                            </span>
                            <span className="w-9 shrink-0 text-right text-[10px] text-muted-foreground tabular-nums">
                              {pct.toFixed(0)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* 明细（不展示日期列：费用表里日期基本不填，整列都是「—」，占地方） */}
                    <div className="rounded-xl border border-border/50 overflow-hidden">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-muted/40 text-[11px] text-muted-foreground">
                            <th className="text-left font-medium px-3 py-2 w-16">分类</th>
                            <th className="text-left font-medium px-2 py-2">事项</th>
                            <th className="text-right font-medium px-3 py-2 w-24">金额</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/40">
                          {trip.expenses.map((expense, index) => (
                            <tr key={`${expense.item}-${index}`} className="hover:bg-muted/30">
                              <td className="px-3 py-2 text-xs">
                                <span
                                  className="inline-block rounded px-1.5 py-0.5"
                                  style={{
                                    backgroundColor: `${categoryColors[expense.category] ?? '#E5E5EA'}33`,
                                  }}
                                >
                                  {expense.category}
                                </span>
                              </td>
                              <td className="px-2 py-2 text-xs text-foreground/90">
                                <span>{expense.item}</span>
                                {expense.note && (
                                  <span className="ml-1 text-[10px] text-muted-foreground">
                                    {expense.note}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right text-xs tabular-nums font-medium whitespace-nowrap">
                                ¥{formatNumber(expense.amount, 2, 2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-muted/30">
                            <td className="px-3 py-2 text-xs text-muted-foreground" colSpan={2}>
                              合计 {trip.expenses.length} 笔
                            </td>
                            <td className="px-3 py-2 text-right text-sm font-bold tabular-nums text-[#FF9500] whitespace-nowrap">
                              ¥{formatNumber(trip.totalCost, 2, 2)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                ))}
            </div>

            <div className="px-6 py-2.5 border-t border-border/40 bg-muted/20 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <FileSpreadsheet className="size-3.5" />
              数据来自 旅行记录/{trip.fileName}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1 px-3 py-1 text-xs rounded-md transition-colors ${
        active
          ? 'bg-white text-foreground shadow-sm font-medium'
          : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      {icon}
      {label}
      <span className={`tabular-nums ${active ? 'text-[#007AFF]' : 'text-muted-foreground/70'}`}>
        {count}
      </span>
    </button>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <p className="text-xs text-muted-foreground rounded-xl bg-muted/50 px-3 py-3 leading-relaxed">
      {text}
    </p>
  );
}
