/**
 * 旅行记录的「读取 + 解析」层。
 *
 * 独立成文件的原因：除了旅行页，AI 助手也要读同一份数据来回答
 * 「我旅行都去了哪、花了多少」这类问题，解析逻辑必须只有一份。
 *
 * 两种调用方式：
 * - loadAllTrips()     每次真实读取（旅行页用，切回页面就要最新）
 * - loadTripsForAi()   带短 TTL 缓存（AI 每问一句都重读 Excel 太浪费）
 */

import { readXlsx } from '@/lib/xlsx';
import { parseTrip, type ITrip } from '@/domain/travel';
import { loadTravelFiles, type IRawTravelFile, type TravelSourceKind } from './travelSource';

export interface ITravelFileError {
  file: string;
  message: string;
}

export interface ITripsParseResult {
  trips: ITrip[];
  errors: ITravelFileError[];
}

export interface ITripsLoadResult extends ITripsParseResult {
  kind: TravelSourceKind;
  dirName: string;
  needsPermission: boolean;
  emptyDir: boolean;
  message?: string;
}

/** 一份 Excel → 一趟行程；读不出来记进 errors，不影响其它文件 */
export async function parseTravelFiles(files: IRawTravelFile[]): Promise<ITripsParseResult> {
  const trips: ITrip[] = [];
  const errors: ITravelFileError[] = [];

  for (const file of files) {
    try {
      const sheets = await readXlsx(file.data);
      const trip = parseTrip(file.name, sheets);
      const hasContent = trip.expenses.length > 0 || trip.schedule.length > 0 || trip.startDate;
      if (!hasContent) {
        errors.push({ file: file.name, message: '没读到日程或费用数据，请检查 sheet 格式' });
        continue;
      }
      trips.push(trip);
    } catch (err) {
      errors.push({
        file: file.name,
        message: err instanceof Error ? err.message : '解析失败',
      });
    }
  }

  // 最近的行程排前面；没有日期的排最后
  trips.sort((a, b) => {
    if (a.startDate && b.startDate) return b.startDate.localeCompare(a.startDate);
    if (a.startDate) return -1;
    if (b.startDate) return 1;
    return a.title.localeCompare(b.title);
  });

  return { trips, errors };
}

/** 完整读取一次（含目录状态，供旅行页展示空态/授权提示） */
export async function loadAllTrips(): Promise<ITripsLoadResult> {
  const result = await loadTravelFiles();
  const parsed = await parseTravelFiles(result.files);
  return {
    trips: parsed.trips,
    errors: parsed.errors,
    kind: result.kind,
    dirName: result.dirName,
    needsPermission: result.needsPermission,
    emptyDir: result.emptyDir,
    message: result.message,
  };
}

/* ---------- AI 专用：短 TTL 缓存 ---------- */

const AI_CACHE_TTL = 20_000;
let cache: { at: number; trips: ITrip[] } | null = null;

/** 给 AI 用的行程列表：20 秒内复用同一份解析结果，避免每问一句都重读 Excel */
export async function loadTripsForAi(): Promise<ITrip[]> {
  if (cache && Date.now() - cache.at < AI_CACHE_TTL) return cache.trips;
  try {
    const { trips } = await loadAllTrips();
    cache = { at: Date.now(), trips };
    return trips;
  } catch {
    return cache?.trips ?? [];
  }
}
