import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { StudioErrorBoundary } from './components/StudioErrorBoundary';
import './fonts.css';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StudioErrorBoundary zoneLabel="ClipCut AI Stüdyo">
    <App />
  </StudioErrorBoundary>
);
