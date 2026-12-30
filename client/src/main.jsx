import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { ShopAuthProvider } from './lib/auth';
import './index.css';
import { registerSW } from './lib/push';
import { DialogHost } from './lib/dialog';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

// service worker for notifications with the tab closed / phone locked; registered after load so it never competes with the first paint
if (document.readyState === 'complete') registerSW();
else window.addEventListener('load', () => registerSW(), { once: true });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ShopAuthProvider>
          <App />
          <DialogHost />
          <Toaster
            position="top-center"
            gutter={10}
            toastOptions={{
              duration: 3500,
              style: { borderRadius: '16px', fontSize: '14px', fontWeight: 500, padding: '10px 14px', color: '#0F1B3D', border: '1px solid #EEF2F7', boxShadow: '0 12px 32px -12px rgba(15,27,61,.25)' },
              success: { iconTheme: { primary: '#059669', secondary: '#fff' } },
              error: { duration: 5000, iconTheme: { primary: '#DC2626', secondary: '#fff' } },
            }}
          />
        </ShopAuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);
