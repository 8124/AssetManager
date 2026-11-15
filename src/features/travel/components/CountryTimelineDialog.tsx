/**
 * 国家行程弹窗：点地图上的国家后弹出的时间线。
 *
 * 交互链路是「地图点国家 → 这个国家去过几次的时间线 → 选某一趟 → 行程详情」，
 * 所以时间线只在弹窗里出现，不占页面版面；同一国家多次到访时全都列出来，
 * 带「第 N 次」标记。
 */

import { useMemo } from 'react';
import { CalendarDays, MapPin, Wallet } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatNumber } from '@/lib/format';
import type { ITrip } from '@/domain/travel';
import TripTimeline from './TripTimeline';

interface CountryTimelineDialogProps {
  /** 当前打开的国家；null 表示关闭 */
  country: string | null;
  /** 该国家的全部行程（按日期倒序） */
  trips: ITrip[];
  onClose: () => void;
  onPick: (trip: ITrip) => void;
}

export default function CountryTimelineDialog({
  country,
  trips,
  onClose,
  onPick,
}: CountryTimelineDialogProps) {
  const stats = useMemo(() => {
    const totalCost = trips.reduce((sum, trip) => sum + trip.totalCost, 0);
    const totalDays = trips.reduce((sum, trip) => sum + (trip.days ?? 0), 0);
    const dates = trips.map((trip) => trip.startDate).filter(Boolean).sort();
    return {
      totalCost,
      totalDays,
      firstDate: dates[0] ?? '',
      lastDate: dates[dates.length - 1] ?? '',
    };
  }, [trips]);

  const range =
    stats.firstDate && stats.lastDate
      ? stats.firstDate === stats.lastDate
        ? stats.firstDate
        : `${stats.firstDate} ~ ${stats.lastDate}`
      : '';

  return (
    <Dialog open={!!country} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[640px] max-h-[86vh] flex flex-col gap-0 overflow-hidden p-0">
        {country && (
          <>
            <DialogHeader className="border-b border-border/40 bg-white px-6 pt-5 pb-4">
              <div className="pr-8">
                <DialogTitle className="flex items-center gap-2 text-xl font-bold">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-[#007AFF]/10">
                    <MapPin className="size-4 text-[#007AFF]" />
                  </span>
                  <span className="truncate">{country}</span>
                  <span className="shrink-0 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-medium text-[#007AFF]">
                    去过 {trips.length} 次
                  </span>
                </DialogTitle>
                <DialogDescription className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {range && (
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <CalendarDays className="size-3.5" />
                      {range}
                    </span>
                  )}
                  {stats.totalDays > 0 && <span className="tabular-nums">累计 {stats.totalDays} 天</span>}
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Wallet className="size-3.5" />
                    总花费 ¥{formatNumber(stats.totalCost, 0, 0)}
                  </span>
                </DialogDescription>
              </div>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <TripTimeline trips={trips} repeatSource={trips} showCountry={false} onPick={onPick} />
            </div>

            <div className="border-t border-border/40 bg-muted/20 px-6 py-2.5 text-[11px] text-muted-foreground">
              点某一趟看这趟的日程与费用
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
