import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import * as echarts from 'echarts';
import { formatNumber } from '@/lib/format';
import type { ITrip } from '@/domain/travel';

/** 地图注册只需要做一次 */
const MAP_NAME = 'travel-country';
let mapRegistered = false;
/** 世界边界数据较大（1.5MB），按需异步加载，只有打开旅行页才下载 */
let mapLoading: Promise<void> | null = null;

function ensureMap(): Promise<void> {
  if (mapRegistered) return Promise.resolve();
  if (!mapLoading) {
    mapLoading = import('@/assets/world.geo.json')
      .then((mod) => {
        echarts.registerMap(
          MAP_NAME,
          (mod.default ?? mod) as unknown as Parameters<typeof echarts.registerMap>[1],
        );
        mapRegistered = true;
      })
      .catch((err) => {
        mapLoading = null; // 失败后允许下次重试
        throw err;
      });
  }
  return mapLoading;
}

/**
 * 地图视角：去掉缩放 / 拖拽后固定为「整幅世界」，所有国家一屏可见。
 * aspectScale 让纬度方向略微压扁，配合 zoom 把陆地铺满 16:6 的宽卡片。
 */
const MAP_ASPECT_SCALE = 0.95;
const MAP_ZOOM = 1.22;

/** 去过的国家（蓝） / 当前选中的国家（深蓝） */
const COLOR_VISITED = '#4C9BFF';
const COLOR_SELECTED = '#1F6FE0';
const COLOR_BORDER = '#FFFFFF';
const COLOR_LAND = '#DEE7F4';
const COLOR_HOVER = '#C9D8EC';

interface WorldMapProps {
  /** 当前筛选下的行程（按国家聚合上色） */
  trips: ITrip[];
  /** 当前选中的国家，用于加深高亮 */
  selectedCountry: string | null;
  onSelectCountry: (country: string) => void;
}

export default function WorldMap({ trips, selectedCountry, onSelectCountry }: WorldMapProps) {
  const [ready, setReady] = useState(mapRegistered);

  useEffect(() => {
    if (ready) return;
    let alive = true;
    ensureMap()
      .then(() => {
        if (alive) setReady(true);
      })
      .catch(() => {
        // 边界数据加载失败：保留空白占位，不阻塞页面其余内容
      });
    return () => {
      alive = false;
    };
  }, [ready]);

  /** 国家 → 该国全部行程 */
  const byCountry = useMemo(() => {
    const map = new Map<string, ITrip[]>();
    for (const trip of trips) {
      if (!trip.country) continue;
      const list = map.get(trip.country);
      if (list) list.push(trip);
      else map.set(trip.country, [trip]);
    }
    return map;
  }, [trips]);

  const option: EChartsOption = useMemo(() => {
    const regions = Array.from(byCountry.keys()).map((name) => {
      const active = name === selectedCountry;
      return {
        name,
        itemStyle: {
          areaColor: active ? COLOR_SELECTED : COLOR_VISITED,
          borderColor: COLOR_BORDER,
          borderWidth: 0.6,
        },
        emphasis: {
          itemStyle: { areaColor: active ? COLOR_SELECTED : COLOR_HOVER },
          label: { show: true, color: active ? '#FFFFFF' : '#12365C' },
        },
      };
    });

    return {
      backgroundColor: 'transparent',
      animationDuration: 320,
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(255,255,255,0.97)',
        borderColor: 'rgba(0,0,0,0.06)',
        borderWidth: 1,
        padding: [8, 11],
        extraCssText: 'box-shadow:0 8px 24px rgba(0,0,0,0.12);border-radius:10px;',
        formatter: (params: unknown) => {
          const p = params as { name?: string };
          const name = p.name ?? '';
          const list = byCountry.get(name);
          if (!list || list.length === 0) {
            return `<div style="font-size:12px;color:#8E8E93">${name}</div>`;
          }
          const cost = list.reduce((sum, trip) => sum + trip.totalCost, 0);
          const latest = list.reduce((max, trip) => (trip.startDate > max ? trip.startDate : max), '');
          return [
            `<div style="font-weight:700;font-size:13px;color:#1C1C1E">${name}</div>`,
            `<div style="font-size:11px;color:#8E8E93;margin-top:3px">去过 ${list.length} 次${latest ? ` · 最近 ${latest}` : ''}</div>`,
            `<div style="font-size:12px;margin-top:5px;font-variant-numeric:tabular-nums">总花费 <b>¥${formatNumber(cost, 0, 0)}</b></div>`,
            `<div style="font-size:10px;color:#007AFF;margin-top:5px">点击查看该国家的行程</div>`,
          ].join('');
        },
      },
      geo: {
        map: MAP_NAME,
        // 固定视角：不缩放、不拖拽
        roam: false,
        zoom: MAP_ZOOM,
        aspectScale: MAP_ASPECT_SCALE,
        label: { show: false },
        itemStyle: {
          areaColor: COLOR_LAND,
          borderColor: '#FFFFFF',
          borderWidth: 0.5,
        },
        emphasis: {
          itemStyle: { areaColor: COLOR_HOVER },
          label: { show: true, color: '#12365C', fontSize: 11 },
        },
        select: { disabled: true },
        regions,
      },
    };
  }, [byCountry, selectedCountry]);

  const handleClick = useCallback(
    (params: unknown) => {
      // 点中某个国家的区域时，name 就是该国家名（中文）
      const p = params as { name?: string };
      if (!p.name || !byCountry.has(p.name)) return;
      onSelectCountry(p.name);
    },
    [byCountry, onSelectCountry],
  );

  return (
    <div className="relative h-[320px] md:h-[440px]">
      {ready ? (
        <ReactECharts
          option={option}
          notMerge
          lazyUpdate
          style={{ width: '100%', height: '100%' }}
          onEvents={{ click: handleClick }}
        />
      ) : (
        <div className="h-full w-full rounded-xl bg-muted/40 animate-pulse" />
      )}
    </div>
  );
}
