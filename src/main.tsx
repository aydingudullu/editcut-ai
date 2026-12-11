import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthGate } from './auth/AuthGate';
import { StudioErrorBoundary } from './components/StudioErrorBoundary';
import './fonts.css';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StudioErrorBoundary zoneLabel="ClipCut AI Stüdyo">
    <AuthGate>
      <App />
    </AuthGate>
  </StudioErrorBoundary>
);
