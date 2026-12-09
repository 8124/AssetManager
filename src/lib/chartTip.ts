/**
 * ECharts tooltip 兜底隐藏。
 *
 * 背景：`资产趋势` 图为了在「色块之间切换」时不闪烁，用 dispatchAction('showTip')
 * 手动维持 tooltip。这类由代码触发的 tooltip 不会被 ECharts 自动收起，
 * 于是出现「鼠标已经移到弹窗 / 其他页面，tooltip 还浮在最上层」的问题。
 *
 * 这里维护一个图表实例注册表，在「点击图表以外的任何地方」时统一 hideTip。
 */

type ChartLike = {
  dispatchAction: (opts: Record<string, unknown>) => void;
  getDom?: () => HTMLElement | undefined;
};

const charts = new Set<ChartLike>();
let listening = false;

function hideTip(chart: ChartLike) {
  try {
    chart.dispatchAction({ type: 'hideTip' });
  } catch {
    // 图表已销毁（卸载 / 重建）时忽略
  }
}

function handlePointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  for (const chart of charts) {
    const dom = chart.getDom?.();
    // 点在图表自身上：保留 hover tooltip，不动
    if (dom && target && dom.contains(target)) continue;
    hideTip(chart);
  }
}

/** 注册一个图表实例（重复注册自动去重） */
export function registerChartTip(chart: ChartLike) {
  charts.add(chart);
  if (!listening) {
    document.addEventListener('pointerdown', handlePointerDown, true);
    listening = true;
  }
  return () => {
    charts.delete(chart);
  };
}

/** 主动收起所有图表的 tooltip（如打开弹窗时） */
export function hideAllChartTips() {
  charts.forEach(hideTip);
}
