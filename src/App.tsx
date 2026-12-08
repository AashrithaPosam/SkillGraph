import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import AppLayout from './components/AppLayout';
import { initWorkspace } from './lib/store';
import ExportPage from './pages/ExportPage';
import GraphPage from './pages/GraphPage';
import ImportPage from './pages/ImportPage';
import Landing from './pages/Landing';
import ProcessPage from './pages/ProcessPage';
import ReviewPage from './pages/ReviewPage';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  useEffect(() => {
    void initWorkspace();
  }, []);

  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/app" element={<AppLayout />}>
          <Route index element={<ImportPage />} />
          <Route path="process" element={<ProcessPage />} />
          <Route path="review" element={<ReviewPage />} />
          <Route path="graph" element={<GraphPage />} />
          <Route path="export" element={<ExportPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
