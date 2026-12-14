import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './contexts/AuthContext';
import { installGlobalErrorHandlers } from './utils/errorCollector';
import './index.css';

installGlobalErrorHandlers();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary scope="root" moduleName="Trading Ultimate Pro">
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  );
}
