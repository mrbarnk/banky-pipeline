import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { queryClient, useSettings } from './lib/api';
import { setDisplayTz } from './lib/format';
import { FeedbackProvider } from './components/ui';
import { Layout } from './components/Layout';
import { AuthGate } from './components/AuthGate';
import { TodayPage } from './pages/Today';
import { ProspectsPage } from './pages/Prospects';
import { PipelinePage } from './pages/Pipeline';
import { ImportPage } from './pages/ImportExport';
import { SettingsPage } from './pages/Settings';
import { WorkspacePage } from './pages/workspace/Workspace';

function App() {
  const { data } = useSettings();
  useEffect(() => {
    if (data) setDisplayTz(data.display_timezone);
  }, [data]);
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<TodayPage />} />
        <Route path="prospects" element={<ProspectsPage />} />
        <Route path="pipeline" element={<PipelinePage />} />
        <Route path="import" element={<ImportPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="p/:id/:tab?" element={<WorkspacePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <AuthGate>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </AuthGate>
      </FeedbackProvider>
    </QueryClientProvider>
  </StrictMode>,
);
