import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import TrafficDemoPage from './DemoPage';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TrafficDemoPage />
  </StrictMode>,
);
