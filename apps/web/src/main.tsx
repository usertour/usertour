import './index.css';

import { getApolloClient } from '@/apollo';
import App from '@/app/index';
import { AppProvider } from '@/contexts/app-context';
import { ThemeProvider } from '@/contexts/theme-context';
import { ThemedToaster } from '@/components/themed-toaster';
import { ApolloProvider } from '@apollo/client';
import { QueryErrorNotifier } from '@/apollo/query-error-notifier';
import { initDashboardTelemetry } from '@/telemetry';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import { reloadForStaleChunkOnce } from './utils/stale-chunk';
import './i18n/config';

// Vite fires this when a dynamic import's module preload fails — typically a
// chunk rotated out by a fresh deploy. Start the reload here (guarded against
// loops), and let Vite go on to throw the original error: the import then
// rejects with "Failed to fetch dynamically imported module", which the error
// boundaries recognise as a stale chunk. Calling preventDefault instead would
// make the import resolve with `undefined`, so the lazy loader's
// `module.Component` throws a TypeError that reads like a real crash and gets
// reported, while the reload is still on its way.
window.addEventListener('vite:preloadError', () => {
  reloadForStaleChunkOnce();
});

async function bootstrap() {
  initDashboardTelemetry();
  const client = await getApolloClient();

  const rootElement = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);

  const AppBundle = (
    <React.StrictMode>
      <ThemeProvider>
        <ApolloProvider client={client}>
          <QueryErrorNotifier>
            <HelmetProvider>
              <AppProvider>
                <App />
                <ThemedToaster />
              </AppProvider>
            </HelmetProvider>
          </QueryErrorNotifier>
        </ApolloProvider>
      </ThemeProvider>
    </React.StrictMode>
  );

  rootElement.render(AppBundle);
}

bootstrap();
