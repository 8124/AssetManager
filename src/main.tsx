import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ErrorBoundary } from 'react-error-boundary';
import App from './app';
import './styles/index.css';

function ErrorFallback({ error, resetErrorBoundary }: { error: Error; resetErrorBoundary: () => void }) {
  return (
    <div className="app-canvas min-h-screen flex items-center justify-center p-4">
      <div className="relative z-[1] bg-white rounded-2xl shadow-sm p-6 max-w-md w-full">
        <h2 className="text-lg font-semibold text-foreground mb-2">出错了</h2>
        <p className="text-sm text-muted-foreground mb-4">{error.message}</p>
        <button
          onClick={resetErrorBoundary}
          className="w-full bg-[#007AFF] hover:bg-[#0066CC] text-white rounded-lg min-h-10 px-4 text-sm font-medium"
        >
          重试
        </button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename={process.env.CLIENT_BASE_PATH || '/'}>
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <App />
    </ErrorBoundary>
  </BrowserRouter>,
);
