import { Outlet } from 'react-router-dom';
import { TabBar } from '@/components/layout/TabBar';
import AiAssistant from '@/features/assets/components/AiAssistant';

/**
 * 全局布局：内容区 + 底部 TabBar + AI 助手全局悬浮。
 * 顶部导航栏由各页面自行引入（AppHeader），保持页面内独立可复用。
 */
export function AppLayout() {
  return (
    <div className="app-canvas min-h-screen">
      <div className="relative z-[1] pb-14">
        <Outlet />
      </div>
      <TabBar />
      <AiAssistant />
    </div>
  );
}
