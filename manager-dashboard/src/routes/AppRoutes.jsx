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
import StockMovementHistoryPage from "../pages/StockMovementHistoryPage";
import SmartBasketMonitoringPage from "../pages/SmartBasketMonitoringPage";
import SmartBasketDetailsPage from "../pages/SmartBasketDetailsPage";
import ShoppingSessionsPage from "../pages/ShoppingSessionsPage";
import ShoppingSessionDetailsPage from "../pages/ShoppingSessionDetailsPage";
import TransactionsPage from "../pages/TransactionsPage";
import TransactionDetailsPage from "../pages/TransactionDetailsPage";
import SalesAnalyticsPage from "../pages/SalesAnalyticsPage";
import DemandForecastingPage from "../pages/DemandForecastingPage";
import TrendAnalyticsPage from "../pages/TrendAnalyticsPage";
import CustomerManagementPage from "../pages/CustomerManagementPage";
import CustomerDetailsPage from "../pages/CustomerDetailsPage";
import CustomerLifetimeValuePage from "../pages/CustomerLifetimeValuePage";
import CustomerIntelligencePage from "../pages/CustomerIntelligencePage";
import RecommendationEnginePage from "../pages/RecommendationEnginePage";
import OffersPage from "../pages/OffersPage";
import OfferFormPage from "../pages/OfferFormPage";
import AlertsPage from "../pages/AlertsPage";
import ReportsPage from "../pages/ReportsPage";
import SystemSettingsPage from "../pages/SystemSettingsPage";
import ManagerProfilePage from "../pages/ManagerProfilePage";
import OrganizationSettingsPage from "../pages/organization/OrganizationSettingsPage";
import DataImportCentrePage from "../pages/data-import/DataImportCentrePage";
import NewImportPage from "../pages/data-import/NewImportPage";
import ImportHistoryPage from "../pages/data-import/ImportHistoryPage";
import ImportJobDetailsPage from "../pages/data-import/ImportJobDetailsPage";
import DataSourcesPage from "../pages/data-import/DataSourcesPage";
import BusinessMigrationPage, { MigrationCompletePage } from "../pages/migration/BusinessMigrationPage";
import InventoryPlanningPage from "../pages/InventoryPlanningPage";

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

        <Route path="dashboard/business-migration" element={<BusinessMigrationPage />} />
        <Route path="dashboard/business-migration/complete" element={<MigrationCompletePage />} />
        <Route path="dashboard/data-import" element={<DataImportCentrePage />} />
        <Route path="dashboard/data-import/new" element={perm("imports.manage", <NewImportPage />)} />
        <Route path="dashboard/data-import/history" element={<ImportHistoryPage />} />
        <Route path="dashboard/data-import/:id" element={<ImportJobDetailsPage />} />
        <Route path="dashboard/data-sources" element={<DataSourcesPage />} />

        <Route path="products" element={<ProductManagementPage />} />
        <Route path="products/new" element={perm("catalog.manage", <ProductFormPage />)} />
        <Route path="products/:id" element={<ProductDetailsPage />} />
        <Route path="products/:id/edit" element={perm("catalog.manage", <ProductFormPage />)} />
        <Route path="categories" element={<CategoryManagementPage />} />

        <Route path="inventory" element={<InventoryManagementPage />} />
        <Route path="inventory/planning" element={perm("analytics.view", <InventoryPlanningPage />)} />
        <Route path="stock-history" element={<StockMovementHistoryPage />} />

        <Route path="smart-baskets" element={smart(<SmartBasketMonitoringPage />)} />
        <Route path="smart-baskets/:deviceId" element={smart(<SmartBasketDetailsPage />)} />
        <Route path="sessions" element={smart(<ShoppingSessionsPage />)} />
        <Route path="sessions/:sessionId" element={smart(<ShoppingSessionDetailsPage />)} />

        <Route path="transactions" element={perm("sales.view", <TransactionsPage />)} />
        <Route path="transactions/:id" element={perm("sales.view", <TransactionDetailsPage />)} />

        <Route path="analytics/sales" element={perm("analytics.view", <SalesAnalyticsPage />)} />
        <Route path="forecasting" element={perm("analytics.view", <DemandForecastingPage />)} />
        <Route path="analytics/trends" element={perm("analytics.view", <TrendAnalyticsPage />)} />

        <Route path="customers" element={perm("customers.view", <CustomerManagementPage />)} />
        <Route path="customers/lifetime" element={perm("customers.view", <CustomerLifetimeValuePage />)} />
        <Route path="customers/:id" element={perm("customers.view", <CustomerDetailsPage />)} />
        <Route path="customers/:id/lifetime" element={perm("customers.view", <CustomerLifetimeValuePage />)} />
        <Route path="intelligence/clv" element={perm("analytics.view", <CustomerIntelligencePage />)} />

        <Route path="recommendations" element={perm("analytics.view", <RecommendationEnginePage />)} />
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
