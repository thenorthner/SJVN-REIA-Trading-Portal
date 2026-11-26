import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import DialogHost from './components/DialogHost.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { PortfolioProvider } from './context/PortfolioContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { GigwProvider } from './gigw/GigwContext.jsx';
// Noto Sans (DBIM v3) is bundled, not fetched from Google Fonts: the privacy
// notice says data stays on SJVN's servers, and a font request to Google sends
// every visitor's IP abroad. It also keeps the type on an intranet with no
// internet. Each file carries a unicode-range, so a page downloads only the
// scripts (Latin, Devanagari, Gujarati) it actually shows.
import '@fontsource-variable/noto-sans';
import '@fontsource-variable/noto-sans/wght-italic.css';
import '@fontsource-variable/noto-sans-devanagari';
import '@fontsource-variable/noto-sans-gujarati';
// Page titles only (calm.css): the one display face beside Noto Sans.
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';
import './gigw/gigw.css';
import './calm.css';
import { installChartA11y } from './gigw/chartA11y.js';
import { installFormPopups } from './lib/formPopups.js';
import { REIA_BETA, REIA_BETA_TITLE } from './reiaBeta.js';

// The REIA beta build names the REIA desk alone, in the tab title too.
if (REIA_BETA) {
  document.title = REIA_BETA_TITLE;
  document.querySelector('meta[name="description"]')?.setAttribute('content', 'SJVN Limited (Ministry of Power, Government of India) — REIA Commercial Portal for renewable power bought from generators and sold to discoms.');
}
import { registerServiceWorker } from './pwa.js';

installChartA11y();
installFormPopups();
registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider>
      <GigwProvider>
      <BrowserRouter>
        <AuthProvider>
          {/* Inside AuthProvider: the portfolio list is an authenticated call. */}
          <PortfolioProvider>
            <App />
            <DialogHost />
          </PortfolioProvider>
        </AuthProvider>
      </BrowserRouter>
      </GigwProvider>
    </ThemeProvider>
  </React.StrictMode>
);
