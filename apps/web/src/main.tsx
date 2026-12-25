import './index.css';

import { getApolloClient } from '@/apollo';
import App from '@/app/index';
import { AppProvider } from '@/contexts/app-context';
import { ThemeProvider } from '@/contexts/theme-context';
import { ThemedToaster } from '@/components/themed-toaster';
import { ApolloProvider } from '@apollo/client';
import { QueryErrorNotifier } from '@/apollo/query-error-notifier';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import { reloadForStaleChunkOnce } from './utils/stale-chunk';
import './i18n/config';

// A deployment can replace a chunk while the page is open. Try a guarded
// reload and let Vite propagate the original error so the error boundaries
// can recognise a stale chunk. Calling preventDefault() would resolve the
// import with `undefined` and mask the failure with a TypeError in the lazy loader.
window.addEventListener('vite:preloadError', () => {
  reloadForStaleChunkOnce();
});

async function bootstrap() {
  // get the apollo client store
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
