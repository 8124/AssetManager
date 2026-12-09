import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/cn';

interface StatCardProps {
  /** 卡片主标题（辅助说明文字） */
  label?: ReactNode;
  /** 标题行右侧的补充信息（如涨跌百分比） */
  trailing?: ReactNode;
  /** 卡片数值（可为字符串或任意节点） */
  value?: ReactNode;
  /** 左侧小图标 */
  icon?: LucideIcon;
  /** 图标颜色（text-* 类） */
  accent?: string;
  /** 兼容旧调用：不再使用彩色底块，保留参数避免改动所有调用点 */
  bg?: string;
  /** 数值附加样式（如涨跌颜色） */
  valueClass?: string;
  /** 数值下方的补充说明（如「已过 128 天」） */
  hint?: ReactNode;
  /** 卡片高度，默认 min-h-[104px]（内容多时自动长高，不裁切） */
  heightClass?: string;
  /** 是否可点击（带 hover 动效） */
  clickable?: boolean;
  onClick?: () => void;
}

/**
 * 统一统计卡片：细线边框 + 纯白底 + 大号等宽数字的克制风格。
 *
 * 设计取舍：去掉了早期「彩色圆角图标块」，图标退为标题前的一枚小符号，
 * 让数字成为唯一的视觉重心（同苹果「健康 / 钱包」卡片里的处理方式）。
 */
export function StatCard({
  label,
  trailing,
  value,
  icon: Icon,
  accent = 'text-muted-foreground',
  valueClass = 'text-foreground',
  hint,
  heightClass = 'min-h-[104px]',
  clickable = false,
  onClick,
}: StatCardProps) {
  return (
    <Card
      className={cn(
        'border-black/[0.06] bg-white shadow-none transition-colors',
        clickable && 'cursor-pointer hover:border-black/[0.14] hover:bg-[#FCFCFA]',
        heightClass,
      )}
      onClick={onClick}
    >
      <CardContent className="flex h-full flex-col justify-center gap-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {Icon && <Icon className={cn('size-3.5 shrink-0', accent)} strokeWidth={2.2} />}
            <span className="truncate text-[12.5px] font-medium text-black/50">{label}</span>
          </div>
          {trailing && (
            <span className="shrink-0 text-[12px] font-semibold tabular-nums">{trailing}</span>
          )}
        </div>
        {value !== undefined && value !== null && (
          <p
            className={cn(
              'truncate text-[26px] leading-none font-semibold tracking-[-0.02em] tabular-nums',
              valueClass,
            )}
          >
            {value}
          </p>
        )}
        {hint && <p className="text-[12px] text-black/40">{hint}</p>}
      </CardContent>
    </Card>
  );
}
