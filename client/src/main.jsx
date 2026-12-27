import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { ShopAuthProvider } from './lib/auth';
import './index.css';
import { registerSW } from './lib/push';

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
          <Toaster position="top-center" toastOptions={{ style: { borderRadius: '14px', fontSize: '14px' } }} />
        </ShopAuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);
