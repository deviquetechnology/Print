import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Spinner from './components/Spinner';

const Landing = lazy(() => import('./pages/Landing'));
const Upload = lazy(() => import('./pages/Upload'));
const NotFound = lazy(() => import('./pages/NotFound'));
const ShopLogin = lazy(() => import('./pages/shop/Login'));
const ShopRegister = lazy(() => import('./pages/shop/Register'));
const ShopLayout = lazy(() => import('./layouts/ShopLayout'));
const Dashboard = lazy(() => import('./pages/shop/Dashboard'));
const QrPage = lazy(() => import('./pages/shop/QrPage'));
const Billing = lazy(() => import('./pages/shop/Billing'));
const ShopReferrals = lazy(() => import('./pages/shop/Referrals'));
const ShopSettings = lazy(() => import('./pages/shop/Settings'));
const ShopSupport = lazy(() => import('./pages/shop/Support'));
const ManualUpload = lazy(() => import('./pages/shop/ManualUpload'));
const Reports = lazy(() => import('./pages/shop/Reports'));
const Timing = lazy(() => import('./pages/shop/Timing'));
const AdminLayout = lazy(() => import('./layouts/AdminLayout'));
const AdminStats = lazy(() => import('./pages/admin/Stats'));
const AdminShops = lazy(() => import('./pages/admin/Shops'));
const AdminShopDetail = lazy(() => import('./pages/admin/ShopDetail'));
const AdminPlans = lazy(() => import('./pages/admin/Plans'));
const AdminCoupons = lazy(() => import('./pages/admin/Coupons'));
const AdminCodes = lazy(() => import('./pages/admin/Codes'));
const AdminPayments = lazy(() => import('./pages/admin/Payments'));
const AdminReferrals = lazy(() => import('./pages/admin/Referrals'));
const AdminSettings = lazy(() => import('./pages/admin/Settings'));
const AdminPassword = lazy(() => import('./pages/admin/Password'));
const AdminSupport = lazy(() => import('./pages/admin/Support'));
const AdminAgreements = lazy(() => import('./pages/admin/Agreements'));
const AdminSessions = lazy(() => import('./pages/admin/Sessions'));
const AdminHealth = lazy(() => import('./pages/admin/Health'));

// Start downloading the current page's chunk right away (in parallel with React starting up)
// instead of only after the first render asks for it.
const firstPath = window.location.pathname.replace(/\/+$/, '') || '/';
if (firstPath === '/') import('./pages/Landing');
else if (firstPath.startsWith('/s/')) import('./pages/Upload');
else if (firstPath === '/dashboard') { import('./layouts/ShopLayout'); import('./pages/shop/Dashboard'); }
else if (firstPath.startsWith('/admin')) import('./layouts/AdminLayout');
else if (firstPath === '/login') import('./pages/shop/Login');

export default function App() {
  return (
    <Suspense fallback={<Spinner full />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/s/:slug" element={<Upload />} />
        <Route path="/login" element={<ShopLogin />} />
        <Route path="/forgot-password" element={<ShopLogin />} />
        <Route path="/reset-password" element={<ShopLogin />} />
        <Route path="/forgot" element={<Navigate to="/forgot-password" replace />} />
        <Route path="/register" element={<ShopRegister />} />
        <Route path="/dashboard" element={<ShopLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="qr" element={<QrPage />} />
          <Route path="billing" element={<Billing />} />
          <Route path="referrals" element={<ShopReferrals />} />
          <Route path="settings" element={<ShopSettings />} />
          <Route path="support" element={<ShopSupport />} />
          <Route path="manual-upload" element={<ManualUpload />} />
          <Route path="reports" element={<Reports />} />
          <Route path="timing" element={<Timing />} />
        </Route>
        <Route path="/admin/login" element={<Navigate to="/login" replace />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminStats />} />
          <Route path="shops" element={<AdminShops />} />
          <Route path="shops/:id" element={<AdminShopDetail />} />
          <Route path="plans" element={<AdminPlans />} />
          <Route path="coupons" element={<AdminCoupons />} />
          <Route path="codes" element={<AdminCodes />} />
          <Route path="payments" element={<AdminPayments />} />
          <Route path="referrals" element={<AdminReferrals />} />
          <Route path="settings" element={<AdminSettings />} />
          <Route path="password" element={<AdminPassword />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="agreements" element={<AdminAgreements />} />
          <Route path="sessions" element={<AdminSessions />} />
          <Route path="health" element={<AdminHealth />} />
        </Route>
        <Route path="/renew" element={<Navigate to="/dashboard/billing" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
