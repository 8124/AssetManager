import { useState, useMemo, useCallback } from 'react';
import AppHeader from '@/components/layout/AppHeader';
import OverviewSection from './components/OverviewSection';
import ChartsSection from './components/ChartsSection';
import AssetFormDialog, { type IAssetFormData } from './components/AssetFormDialog';
import RecordsDialog from './components/RecordsDialog';
import {
  buildCategoryOptions,
  computePrevMonthChange,
  computeYearAvgFromRecordLine,
  computeYearChangeFromRecordLine,
  computeYearChangePctFromRecordLine,
  deriveCategories,
  type IAssetRecord,
} from '@/domain/asset';
import { useAssetRecords, useRecordLine } from './hooks';
import { useExchangeRate } from '@/hooks/useExchangeRate';

export default function AssetsPage() {
  // 汇率：AppHeader 亦会读取，两者经 store 订阅保持同步
  const { rateInfo } = useExchangeRate();
  const { records, addRecord, updateRecord, deleteRecord } = useAssetRecords(rateInfo.rate);

  // 类别：统计 / 筛选用「实际出现过」的类别
  const categories = useMemo(() => deriveCategories(records), [records]);
  // 表单下拉：已有类别 + 默认类别，保证第一次记账也能直接选
  const categoryOptions = useMemo(() => buildCategoryOptions(records), [records]);
  // 按日期聚合的资产快照（用于趋势图 & 今年平均资产）
  const recordLine = useRecordLine();
  // 今年平均资产：取本年度每月月末快照总额的平均值
  const yearAvg = useMemo(
    () => computeYearAvgFromRecordLine(recordLine),
    [recordLine],
  );
  // 今年变化：本年度最后一笔快照总额 − 本年度第一笔快照总额
  const yearChange = useMemo(
    () => computeYearChangeFromRecordLine(recordLine),
    [recordLine],
  );
  // 今年变化百分比：与上面的金额同一组首尾快照计算
  const yearChangePct = useMemo(
    () => computeYearChangePctFromRecordLine(recordLine),
    [recordLine],
  );

  const [formOpen, setFormOpen] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<IAssetRecord | null>(null);

  // 较上月：最新一笔快照 vs 上个月最后一条记录（不是「较上一笔」）
  const momChange = useMemo(() => computePrevMonthChange(recordLine), [recordLine]);

  // 概览数据
  const { totalCNY, latestDate, prevDate, growthPct, growthAmount } = useMemo(() => {
    const total = records.reduce((sum, r) => sum + r.amountCNY, 0);

    // 按日期排序的资产快照（与柱状图同一数据源）
    const sortedLine = [...recordLine].sort((a, b) => a.date.localeCompare(b.date));
    const latest = sortedLine.length
      ? sortedLine[sortedLine.length - 1].date
      : records.length
        ? records.reduce((l, r) => (r.date > l ? r.date : l), records[0].date)
        : '';

    return {
      totalCNY: total,
      latestDate: latest,
      prevDate: momChange?.baseDate ?? null,
      growthPct: momChange?.pct ?? 0,
      growthAmount: momChange?.amount ?? null,
    };
  }, [records, recordLine, momChange]);

  const handleAddClick = () => {
    setEditingRecord(null);
    setFormOpen(true);
  };

  const handleEdit = (record: IAssetRecord) => {
    setEditingRecord(record);
    setFormOpen(true);
  };

  const handleFormClose = () => {
    setFormOpen(false);
    setEditingRecord(null);
  };

  const handleAddRecord = useCallback(
    (data: IAssetFormData) => {
      addRecord(data);
    },
    [addRecord],
  );

  const handleUpdateRecord = useCallback(
    (id: string, data: IAssetFormData) => {
      updateRecord(id, data);
    },
    [updateRecord],
  );

  return (
    <div className="relative">
      <AppHeader />

      <main className="py-5 md:py-6">
        <OverviewSection
          totalCNY={totalCNY}
          categoryCount={categories.length}
          latestDate={latestDate}
          prevDate={prevDate}
          growthPct={growthPct}
          growthAmount={growthAmount}
          yearAvg={yearAvg}
          yearChange={yearChange}
          yearChangePct={yearChangePct}
          recordLine={recordLine}
          onAddClick={handleAddClick}
          onRecordsClick={() => setRecordsOpen(true)}
        />

        <ChartsSection records={records} />

        <footer className="w-full pt-4 pb-8">
          <div className="max-w-6xl mx-auto px-4 md:px-6 text-center text-xs text-muted-foreground">
            资产管家 · 所有数据存储在您的本地文件中 · 隐私安全
          </div>
        </footer>
      </main>

      <AssetFormDialog
        open={formOpen}
        onOpenChange={handleFormClose}
        categories={categoryOptions}
        onSubmit={handleAddRecord}
        editingRecord={editingRecord}
        onUpdate={handleUpdateRecord}
      />

      <RecordsDialog
        open={recordsOpen}
        onOpenChange={setRecordsOpen}
        records={records}
        categories={categories}
        onEdit={handleEdit}
        onDelete={deleteRecord}
      />
    </div>
  );
}
