import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './index.css';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/ui';
import { Overview } from './pages/Overview';
import { Workspace } from './pages/Workspace';
import { MyWork } from './pages/MyWork';
import { Blockers } from './pages/Blockers';
import { Integrations } from './pages/Integrations';
import { History } from './pages/History';

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 5000, refetchOnWindowFocus: false } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Overview />} />
              <Route path="workspace" element={<Workspace />} />
              <Route path="work" element={<MyWork />} />
              <Route path="blockers" element={<Blockers />} />
              <Route path="integrations" element={<Integrations />} />
              <Route path="history" element={<History />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
