/**
 * 旅行摘要（Travel Digest）构建器。
 *
 * 和 ledgerDigest 一样的目标：把行程数据压成模型能直接「读结论」的 Markdown。
 *
 * 几条专门为旅行设计的取舍：
 * 1. 金额口径必须先说清 —— 旅行 Excel 里登记的费用 ≠ 真实旅行支出，
 *    更不能和资产账本做加减，否则模型很容易编出「旅行花掉 4% 资产」这种结论。
 * 2. 「同一个国家去过多次」是这份数据的关键特征，所以按国家列出次数与年份，
 *    满足用户「我可能一个国家去多次」的提问方式。
 * 3. 明细给「日期 + 城市 + 简述 + 花费构成」，这是用户自己填的、最可信的信息；
 *    逐日日程只在行程数很少时才展开，避免上下文被日常流水挤爆。
 */

import type { ITrip } from '@/domain/travel';

export interface TravelStats {
  tripCount: number;
  countryCount: number;
  placeCount: number;
  totalCost: number;
  firstDate: string;
  lastDate: string;
  /** 去得最多的国家（含次数） */
  topCountry: string;
  topCountryCount: number;
  /** 平均每趟花费 */
  avgCost: number;
  isEmpty: boolean;
}

export interface TravelDigest {
  markdown: string;
  stats: TravelStats;
}

function money(n: number): string {
  return `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 2026-05-12 → 05-12（列表里已按年分组，不必重复年份） */
function md(date: string): string {
  return date ? date.slice(5) : '';
}

function rangeText(trip: ITrip): string {
  if (!trip.startDate) return '日期未填';
  if (!trip.endDate || trip.endDate === trip.startDate) return trip.startDate;
  return `${trip.startDate} ~ ${trip.endDate}`;
}

/** 逐条列出的行程上限：超过后只列最近这些，其余按国家汇总 */
const MAX_TRIP_ROWS = 40;
/** 单趟最多展开几天日程（行程少的时候才展开） */
const SCHEDULE_DETAIL_LIMIT = 8;

export function buildTravelDigest(trips: ITrip[]): TravelDigest {
  const sorted = [...trips].sort((a, b) => b.startDate.localeCompare(a.startDate));

  const countryMap = new Map<string, ITrip[]>();
  const placeSet = new Set<string>();
  let totalCost = 0;
  let firstDate = '';
  let lastDate = '';

  for (const trip of sorted) {
    totalCost += trip.totalCost;
    if (trip.country) {
      const list = countryMap.get(trip.country) ?? [];
      list.push(trip);
      countryMap.set(trip.country, list);
    }
    placeSet.add(`${trip.country || '未知'}|${trip.title}`);
    if (trip.startDate && (!firstDate || trip.startDate < firstDate)) firstDate = trip.startDate;
    const end = trip.endDate || trip.startDate;
    if (end && end > lastDate) lastDate = end;
  }

  const countryRank = Array.from(countryMap, ([country, list]) => ({
    country,
    count: list.length,
    cost: list.reduce((s, t) => s + t.totalCost, 0),
    years: Array.from(new Set(list.map((t) => t.startDate.slice(0, 4)).filter(Boolean))).sort(),
    latest: list.reduce((max, t) => (t.startDate > max ? t.startDate : max), ''),
  })).sort((a, b) => b.count - a.count || b.cost - a.cost);

  const stats: TravelStats = {
    tripCount: sorted.length,
    countryCount: countryMap.size,
    placeCount: placeSet.size,
    totalCost: +totalCost.toFixed(2),
    firstDate,
    lastDate,
    topCountry: countryRank[0]?.country ?? '',
    topCountryCount: countryRank[0]?.count ?? 0,
    avgCost: sorted.length > 0 ? +(totalCost / sorted.length).toFixed(2) : 0,
    isEmpty: sorted.length === 0,
  };

  const lines: string[] = [];

  lines.push('### 旅行总览（已算好，直接引用，不要重新汇总）');
  if (stats.isEmpty) {
    lines.push('- 目前没有任何旅行记录（本地「旅行记录」目录里没有可读的 Excel）。');
    return { markdown: lines.join('\n'), stats };
  }
  lines.push(
    `- 共 **${stats.tripCount} 趟**旅行，去过 ${stats.countryCount} 个国家/地区、${stats.placeCount} 个目的地城市；登记费用合计 ${money(stats.totalCost)}（平均每趟 ${money(stats.avgCost)}）。`,
  );
  if (firstDate) lines.push(`- 时间跨度：${firstDate} ~ ${lastDate}。`);
  if (stats.topCountry && stats.topCountryCount > 1) {
    lines.push(`- 去得最多：${stats.topCountry} ${stats.topCountryCount} 次。`);
  }

  /* 按国家 */
  lines.push('');
  lines.push('### 按国家/地区（次数降序）');
  for (const item of countryRank) {
    const years = item.years.length > 0 ? `（${item.years.join('、')}）` : '';
    const repeat = item.count > 1 ? `，重复到访 ${item.count} 次` : '';
    lines.push(`- ${item.country}：${money(item.cost)}${repeat}${years}`);
  }

  /* 逐年 */
  const yearMap = new Map<string, { count: number; cost: number }>();
  for (const trip of sorted) {
    const year = trip.startDate.slice(0, 4) || '未知';
    const cur = yearMap.get(year) ?? { count: 0, cost: 0 };
    cur.count += 1;
    cur.cost += trip.totalCost;
    yearMap.set(year, cur);
  }
  const years = Array.from(yearMap.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  if (years.length > 0) {
    lines.push('');
    lines.push('### 逐年分布');
    for (const [year, v] of years) {
      lines.push(`- ${year}：${v.count} 趟，${money(v.cost)}`);
    }
  }

  /* 逐趟明细 */
  lines.push('');
  const shown = sorted.slice(0, MAX_TRIP_ROWS);
  lines.push(
    `### 逐趟明细（新 → 旧${sorted.length > shown.length ? `，共 ${sorted.length} 趟，仅列最近 ${shown.length} 趟` : ''}）`,
  );
  const expandSchedule = sorted.length <= SCHEDULE_DETAIL_LIMIT;
  for (const trip of shown) {
    const head = `- ${rangeText(trip)}｜${trip.title}${trip.country ? `·${trip.country}` : ''}${trip.days ? `｜${trip.days} 天` : ''}｜花费 ${money(trip.totalCost)}`;
    lines.push(head);
    if (trip.summary) lines.push(`  - 简述：${trip.summary}`);
    if (trip.costByCategory.length > 0) {
      const top = trip.costByCategory
        .slice(0, 4)
        .map((c) => `${c.name} ${money(c.value)}`)
        .join('、');
      lines.push(`  - 花费构成：${top}`);
    }
    if (expandSchedule && trip.schedule.length > 0) {
      const days = Array.from(
        trip.schedule.reduce((map, item) => {
          const key = item.date ? md(item.date) : '未标日期';
          map.set(key, [...(map.get(key) ?? []), item.title]);
          return map;
        }, new Map<string, string[]>()),
      )
        .slice(0, 14)
        .map(([date, titles]) => `${date} ${titles.join('、')}`);
      lines.push(`  - 日程：${days.join('；')}`);
    }
  }

  lines.push('');
  lines.push('### 口径说明');
  lines.push(
    '- 旅行费用只包含 Excel 里登记的部分，未登记的不在其中，不能当作真实旅行总支出。',
  );
  lines.push('- 旅行记录与资产账本是两份独立数据，不能相加，也不能用旅行花费解释资产涨跌。');

  return { markdown: lines.join('\n'), stats };
}
