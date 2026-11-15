/**
 * 旅行数据 Hook：把「读文件 → 解析 → 汇总」这一套流程封装成可重试的状态。
 *
 * 进入页面自动加载；页面重新获得焦点时静默重读一次，所以往
 * 「旅行记录」目录丢新 Excel 后切回页面就能看到，不需要手动刷新。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ITrip } from '@/domain/travel';
import {
  loadAllTrips,
  parseTravelFiles,
  type ITravelFileError,
  type ITripsLoadResult,
} from './loadTrips';
import { pickTravelFolder, type TravelSourceKind } from './travelSource';

export type { ITravelFileError };

export interface ITravelState {
  trips: ITrip[];
  errors: ITravelFileError[];
  loading: boolean;
  source: TravelSourceKind;
  dirName: string;
  needsPermission: boolean;
  emptyDir: boolean;
  message?: string;
}

const INITIAL: ITravelState = {
  trips: [],
  errors: [],
  loading: true,
  source: 'none',
  dirName: '旅行记录',
  needsPermission: false,
  emptyDir: false,
};

async function toState(result: ITripsLoadResult): Promise<ITravelState> {
  return {
    trips: result.trips,
    errors: result.errors,
    loading: false,
    source: result.kind,
    dirName: result.dirName,
    needsPermission: result.needsPermission,
    emptyDir: result.emptyDir,
    message: result.message,
  };
}

export function useTravelTrips() {
  const [state, setState] = useState<ITravelState>(INITIAL);
  /** 静默刷新时保持旧数据可见，避免闪烁 */
  const loadingRef = useRef(false);

  const run = useCallback(async (silent = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (!silent) setState((prev) => ({ ...prev, loading: true }));
    try {
      const result = await loadAllTrips();
      // 静默刷新读不到东西（例如目录被移走）时不要清空已有列表
      if (silent && result.trips.length === 0 && result.errors.length === 0 && !result.needsPermission) {
        setState((prev) => ({ ...prev, loading: false }));
        return;
      }
      setState(await toState(result));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        loading: false,
        message: err instanceof Error ? err.message : '读取旅行记录失败',
      }));
    } finally {
      loadingRef.current = false;
    }
  }, []);

  /** 选择「旅行记录」文件夹：必须在点击事件里调用 */
  const chooseFolder = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true }));
    try {
      const picked = await pickTravelFolder();
      const parsed = await parseTravelFiles(picked.files);
      setState(
        await toState({
          ...picked,
          trips: parsed.trips,
          errors: parsed.errors,
        }),
      );
    } catch (err) {
      // 用户取消选择时保持原状态
      setState((prev) => ({ ...prev, loading: false, message: err instanceof Error ? err.message : undefined }));
    }
  }, []);

  // 首次进入即加载（等价于「启动就自动读一次」）
  useEffect(() => {
    void run();
  }, [run]);

  // 切回本页时静默重读：新丢进目录的 Excel 会自动出现
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      void run(true);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [run]);

  return { ...state, reload: () => run(), chooseFolder };
}
