import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import DashboardLayout from "../layouts/DashboardLayout";
import { useAuth } from "../hooks/useAuth";
import { EmptyState, LoadingState } from "../components/ui/PageHeader";

import ManagerLoginPage from "../pages/ManagerLoginPage";
import OnboardingPage from "../pages/onboarding/OnboardingPage";
import OverviewPage from "../pages/OverviewPage";
import ProductManagementPage from "../pages/ProductManagementPage";
import ProductFormPage from "../pages/ProductFormPage";
import ProductDetailsPage from "../pages/ProductDetailsPage";
import CategoryManagementPage from "../pages/CategoryManagementPage";
import InventoryManagementPage from "../pages/InventoryManagementPage";
import SmartBasketMonitoringPage from "../pages/SmartBasketMonitoringPage";
import SmartBasketDetailsPage from "../pages/SmartBasketDetailsPage";
import ShoppingSessionsPage from "../pages/ShoppingSessionsPage";
import ShoppingSessionDetailsPage from "../pages/ShoppingSessionDetailsPage";
import TransactionsPage from "../pages/TransactionsPage";
import TransactionDetailsPage from "../pages/TransactionDetailsPage";
import SalesAnalyticsPage from "../pages/SalesAnalyticsPage";
import DemandForecastingPage from "../pages/DemandForecastingPage";
import TrendAnalyticsPage from "../pages/TrendAnalyticsPage";
import EmergingTrendsPage from "../pages/EmergingTrendsPage";
import CustomerSegmentationPage from "../pages/CustomerSegmentationPage";
import CustomerClvPage from "../pages/CustomerClvPage";
import SalesHeatmapPage from "../pages/SalesHeatmapPage";
import CohortAnalysisPage from "../pages/CohortAnalysisPage";
import MlManagementPage from "../pages/MlManagementPage";
import HistoricalDataPage from "../pages/data-import/HistoricalDataPage";
import NewImportPage from "../pages/data-import/NewImportPage";
import ImportJobDetailsPage from "../pages/data-import/ImportJobDetailsPage";
import ReorderAlertsPage from "../pages/ReorderAlertsPage";
import PurchaseOrdersPage from "../pages/PurchaseOrdersPage";
import StockMovementHistoryPage from "../pages/StockMovementHistoryPage";
import CustomerManagementPage from "../pages/CustomerManagementPage";
import CustomerDetailsPage from "../pages/CustomerDetailsPage";
import CustomerLifetimeValuePage from "../pages/CustomerLifetimeValuePage";
import OffersPage from "../pages/OffersPage";
import OfferFormPage from "../pages/OfferFormPage";
import AlertsPage from "../pages/AlertsPage";
import ReportsPage from "../pages/ReportsPage";
import SystemSettingsPage from "../pages/SystemSettingsPage";
import ManagerProfilePage from "../pages/ManagerProfilePage";
import OrganizationSettingsPage from "../pages/organization/OrganizationSettingsPage";

function ProtectedRoute({ children, allowOnboarding = false }) {
  const { user, loading, needsOnboarding } = useAuth();
  const location = useLocation();
  if (loading) return <div className="p-6"><LoadingState message="Loading your workspace..." /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (needsOnboarding && !allowOnboarding) return <Navigate to="/onboarding" replace />;
  return children;
}

// Hides pages for modules the business has not enabled, or that the member cannot use.
// The API enforces the same rules; this only avoids showing pages that would fail.
function Guard({ module, permission, children }) {
  const { hasModule, can } = useAuth();
  if (module && !hasModule(module)) {
    return (
      <EmptyState
        title="This module is not enabled"
        description="An owner can turn it on under Settings → Business & team → Modules."
      />
    );
  }
  if (permission && !can(permission)) {
    return <EmptyState title="You do not have access to this page" description="Ask the business owner to grant access." />;
  }
  return children;
}

const smart = (el) => <Guard module="smartShopping">{el}</Guard>;
const perm = (permission, el) => <Guard permission={permission}>{el}</Guard>;

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<ManagerLoginPage />} />
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute allowOnboarding>
            <OnboardingPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={perm("sales.view", <OverviewPage />)} />


        <Route path="products" element={<ProductManagementPage />} />
        <Route path="products/new" element={perm("catalog.manage", <ProductFormPage />)} />
        <Route path="products/:id" element={<ProductDetailsPage />} />
        <Route path="products/:id/edit" element={perm("catalog.manage", <ProductFormPage />)} />
        <Route path="categories" element={<CategoryManagementPage />} />

        <Route path="inventory" element={<InventoryManagementPage />} />
        <Route path="inventory/movements" element={<StockMovementHistoryPage />} />
        <Route path="inventory/reorder-alerts" element={perm("analytics.view", <ReorderAlertsPage />)} />
        <Route path="inventory/purchase-orders" element={<PurchaseOrdersPage />} />

        <Route path="smart-baskets" element={smart(<SmartBasketMonitoringPage />)} />
        <Route path="smart-baskets/:deviceId" element={smart(<SmartBasketDetailsPage />)} />
        <Route path="sessions" element={smart(<ShoppingSessionsPage />)} />
        <Route path="sessions/:sessionId" element={smart(<ShoppingSessionDetailsPage />)} />

        <Route path="transactions" element={perm("sales.view", <TransactionsPage />)} />
        <Route path="transactions/:id" element={perm("sales.view", <TransactionDetailsPage />)} />

        <Route path="analytics/sales" element={perm("analytics.view", <SalesAnalyticsPage />)} />
        <Route path="forecasting" element={perm("analytics.view", <DemandForecastingPage />)} />
        <Route path="analytics/trends" element={perm("analytics.view", <TrendAnalyticsPage />)} />
        <Route path="analytics/emerging-trends" element={perm("analytics.view", <EmergingTrendsPage />)} />
        <Route path="analytics/customer-segments" element={perm("analytics.view", <CustomerSegmentationPage />)} />
        <Route path="analytics/clv" element={perm("analytics.view", <CustomerClvPage />)} />
        <Route path="analytics/heatmap" element={perm("analytics.view", <SalesHeatmapPage />)} />
        <Route path="analytics/cohorts" element={perm("analytics.view", <CohortAnalysisPage />)} />
        <Route path="analytics/ml" element={perm("analytics.view", <MlManagementPage />)} />
        <Route path="analytics/history" element={perm("analytics.view", <HistoricalDataPage />)} />
        <Route path="analytics/history/new" element={perm("imports.manage", <NewImportPage />)} />
        <Route path="analytics/history/:id" element={perm("analytics.view", <ImportJobDetailsPage />)} />

        <Route path="customers" element={perm("customers.view", <CustomerManagementPage />)} />
        <Route path="customers/lifetime" element={perm("customers.view", <CustomerLifetimeValuePage />)} />
        <Route path="customers/:id" element={perm("customers.view", <CustomerDetailsPage />)} />
        <Route path="customers/:id/lifetime" element={perm("customers.view", <CustomerLifetimeValuePage />)} />

        <Route path="offers" element={<OffersPage />} />
        <Route path="offers/new" element={perm("catalog.manage", <OfferFormPage />)} />
        <Route path="offers/:id/edit" element={perm("catalog.manage", <OfferFormPage />)} />

        <Route path="alerts" element={<AlertsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="settings" element={<SystemSettingsPage />} />
        <Route path="settings/organization" element={<OrganizationSettingsPage />} />
        <Route path="profile" element={<ManagerProfilePage />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
