import { Navigate, Route, Routes } from "react-router-dom";
import DashboardLayout from "../layouts/DashboardLayout";
import { useAuth } from "../hooks/useAuth";

import ManagerLoginPage from "../pages/ManagerLoginPage";
import ManagerRegisterPage from "../pages/ManagerRegisterPage";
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

function ProtectedRoute({ children }) {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<ManagerLoginPage />} />
      <Route path="/register" element={<ManagerRegisterPage />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<OverviewPage />} />

        <Route path="products" element={<ProductManagementPage />} />
        <Route path="products/new" element={<ProductFormPage />} />
        <Route path="products/:id" element={<ProductDetailsPage />} />
        <Route path="products/:id/edit" element={<ProductFormPage />} />
        <Route path="categories" element={<CategoryManagementPage />} />

        <Route path="inventory" element={<InventoryManagementPage />} />
        <Route path="stock-history" element={<StockMovementHistoryPage />} />

        <Route path="smart-baskets" element={<SmartBasketMonitoringPage />} />
        <Route
          path="smart-baskets/:deviceId"
          element={<SmartBasketDetailsPage />}
        />

        <Route path="sessions" element={<ShoppingSessionsPage />} />
        <Route
          path="sessions/:sessionId"
          element={<ShoppingSessionDetailsPage />}
        />

        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="transactions/:id" element={<TransactionDetailsPage />} />

        <Route path="analytics/sales" element={<SalesAnalyticsPage />} />
        <Route path="forecasting" element={<DemandForecastingPage />} />
        <Route path="analytics/trends" element={<TrendAnalyticsPage />} />

        <Route path="customers" element={<CustomerManagementPage />} />
        <Route path="customers/lifetime" element={<CustomerLifetimeValuePage />} />
        <Route path="customers/:id" element={<CustomerDetailsPage />} />
        <Route path="customers/:id/lifetime" element={<CustomerLifetimeValuePage />} />
        <Route path="intelligence/clv" element={<CustomerIntelligencePage />} />

        <Route path="recommendations" element={<RecommendationEnginePage />} />
        <Route path="offers" element={<OffersPage />} />
        <Route path="offers/new" element={<OfferFormPage />} />
        <Route path="offers/:id/edit" element={<OfferFormPage />} />

        <Route path="alerts" element={<AlertsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="settings" element={<SystemSettingsPage />} />
        <Route path="profile" element={<ManagerProfilePage />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
