import { useMemo, useState, useRef } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  Bell,
  Boxes,
  Brain,
  ChevronRight,
  FileBarChart2,
  FolderTree,
  LayoutGrid,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Search,
  Settings,
  ShoppingBasket,
  Sparkles,
  Tag,
  TrendingUp,
  Users,
  Wifi,
  X,
  Wallet,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useStackedTableLabels } from "../hooks/useStackedTableLabels";
import { useAsyncData } from "../hooks/useAsyncData";
import { apiService } from "../services/api";

const NAV_GROUPS = [
  {
    label: "WORKSPACE",
    items: [{ to: "/dashboard", label: "Overview", icon: LayoutGrid }],
  },
  {
    label: "STORE MANAGEMENT",
    items: [
      { to: "/products", label: "Products", icon: Package },
      { to: "/categories", label: "Categories", icon: FolderTree },
      { to: "/inventory", label: "Inventory", icon: Boxes },
      { to: "/offers", label: "Offers & Promotions", icon: Tag },
    ],
  },
  {
    label: "SMART SHOPPING",
    items: [
      { to: "/smart-baskets", label: "Smart Baskets", icon: ShoppingBasket },
      { to: "/sessions", label: "Shopping Sessions", icon: Activity },
      { to: "/transactions", label: "Transactions", icon: Receipt },
      { to: "/customers", label: "Customers", icon: Users },
      { to: "/customers/lifetime", label: "Customer Lifetime Value", icon: Wallet },
    ],
  },
  {
    label: "RETAIL INTELLIGENCE",
    items: [
      { to: "/analytics/sales", label: "Sales Analytics", icon: BarChart3 },
      { to: "/forecasting", label: "Demand Forecasting", icon: TrendingUp },
      { to: "/analytics/trends", label: "Trend Analytics", icon: Activity },
      { to: "/recommendations", label: "Recommendation Engine", icon: Sparkles },
      { to: "/intelligence/clv", label: "Customer Intelligence", icon: Brain },
    ],
  },
  {
    label: "SYSTEM",
    items: [
      { to: "/alerts", label: "Notifications", icon: Bell },
      { to: "/reports", label: "Reports", icon: FileBarChart2 },
      { to: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const ROUTE_TITLES = {
  dashboard: "Store Overview",
  products: "Products",
  new: "Add Product",
  edit: "Edit Product",
  categories: "Categories",
  inventory: "Inventory",
  "stock-history": "Stock Movement History",
  offers: "Offers & Promotions",
  "smart-baskets": "Smart Baskets",
  sessions: "Shopping Sessions",
  transactions: "Transactions",
  customers: "Customers",
  lifetime: "Customer Lifetime Value",
  analytics: "Analytics",
  sales: "Sales Analytics",
  trends: "Trend Analytics",
  forecasting: "Demand Forecasting",
  recommendations: "Recommendation Engine",
  intelligence: "Intelligence",
  clv: "Customer Intelligence",
  alerts: "Notifications",
  reports: "Reports",
  settings: "Settings",
  profile: "Manager Profile",
};

export default function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  // The mobile drawer always shows full labels; collapsing only applies on desktop.
  const expanded = !collapsed || mobileOpen;
  const mainRef = useRef(null);
  useStackedTableLabels(mainRef);

  const breadcrumbs = useMemo(() => {
    const parts = location.pathname.split("/").filter(Boolean);
    return parts.map((part, idx) => ({
      label: ROUTE_TITLES[part] || decodeURIComponent(part),
      to: "/" + parts.slice(0, idx + 1).join("/"),
      isLast: idx === parts.length - 1,
    }));
  }, [location.pathname]);

  const flatNavItems = useMemo(
    () => NAV_GROUPS.flatMap((g) => g.items),
    []
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return flatNavItems
      .filter((item) => item.label.toLowerCase().includes(q))
      .slice(0, 6);
  }, [searchQuery, flatNavItems]);

  const { data: alertsData } = useAsyncData(() => apiService.getAlerts(), []);
  const unreadAlerts = (alertsData || []).filter((a) => !a.resolved);

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  return (
    <div className="flex min-h-screen bg-[#F5F6F8] text-[#18221D]">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* 240px Collapsible Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col bg-[#103B29] text-white transition-all duration-200 lg:static ${
          collapsed ? "w-64 lg:w-16" : "w-64 lg:w-60"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-3.5">
          <Link to="/dashboard" className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#174D36] ring-1 ring-white/20">
              <ShoppingBasket className="h-4 w-4 text-emerald-200" />
            </div>
            {expanded && (
              <div className="truncate">
                <span className="block text-sm font-semibold leading-tight tracking-tight text-white">
                  RetailMiner
                </span>
                <span className="block text-[10px] font-medium text-emerald-200/80">
                  Manager Workspace
                </span>
              </div>
            )}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded p-1 text-emerald-200 hover:bg-white/10 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              {expanded && (
                <div className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-200/60">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === "/customers"}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          isActive
                            ? "bg-[#174D36] text-white ring-1 ring-inset ring-white/15"
                            : "text-emerald-100/80 hover:bg-white/10 hover:text-white"
                        }`
                      }
                      title={collapsed ? item.label : undefined}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {expanded && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Manager Profile & Logout */}
        <div className="border-t border-white/10 p-2.5">
          {expanded && (
            <Link
              to="/profile"
              className="mb-1.5 flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
            >
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#174D36] text-[10px] font-semibold text-white ring-1 ring-white/20">
                {user?.name?.slice(0, 2).toUpperCase() || "SM"}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-white">
                  {user?.name || "Siddharth Menon"}
                </div>
                <div className="truncate text-[10px] text-emerald-200/75">
                  {user?.role || "Store Manager"}
                </div>
              </div>
            </Link>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-emerald-100/80 hover:bg-white/10 hover:text-white"
            title="Logout"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {expanded && <span>Logout</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Navigation */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-[#E4E7EC] bg-white px-3 sm:gap-4 sm:px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-[#E4E7EC] p-1.5 text-[#667085] hover:bg-[#F5F6F8] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden rounded-md border border-[#E4E7EC] p-1.5 text-[#667085] hover:bg-[#F5F6F8] hover:text-[#18221D] lg:inline-flex"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>

            <span className="truncate text-sm font-semibold text-[#18221D] sm:hidden">
              {breadcrumbs[breadcrumbs.length - 1]?.label || "RetailMiner"}
            </span>

            <nav
              aria-label="Breadcrumb"
              className="hidden items-center gap-1.5 text-xs text-[#667085] sm:flex"
            >
              <Link to="/dashboard" className="hover:text-[#18221D]">
                RetailMiner
              </Link>
              {breadcrumbs.map((bc) => (
                <span key={bc.to} className="flex items-center gap-1.5">
                  <ChevronRight className="h-3.5 w-3.5 text-[#667085]" />
                  {bc.isLast ? (
                    <span className="font-medium text-[#18221D]">{bc.label}</span>
                  ) : (
                    <Link to={bc.to} className="hover:text-[#18221D]">
                      {bc.label}
                    </Link>
                  )}
                </span>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Global Search */}
            <div className="relative hidden md:block">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search pages or workflows..."
                className="h-8 w-56 rounded-md border border-[#E4E7EC] bg-[#F5F6F8] pr-3 pl-8 text-xs text-[#18221D] placeholder:text-[#667085] focus:border-[#174D36] focus:bg-white focus:outline-none"
              />
              {searchMatches.length > 0 && (
                <div className="absolute right-0 left-0 z-30 mt-1 rounded-md border border-[#E4E7EC] bg-white py-1 shadow-md">
                  {searchMatches.map((m) => (
                    <button
                      key={m.to}
                      type="button"
                      onClick={() => {
                        navigate(m.to);
                        setSearchQuery("");
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#18221D] hover:bg-[#EAF2EC] hover:text-[#174D36]"
                    >
                      <m.icon className="h-3.5 w-3.5" />
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* System Connectivity Indicator */}
            <div
              className="hidden items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#EAF2EC] px-2.5 py-1 text-[11px] font-medium text-[#174D36] xl:inline-flex"
              title="Shared Mock / API Layer Active"
            >
              <Wifi className="h-3 w-3" />
              <span>Demo Sync</span>
            </div>

            {/* Notification Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative rounded-md border border-[#E4E7EC] bg-white p-1.5 text-[#667085] hover:bg-[#F5F6F8]"
                title="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadAlerts.length > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#DC2626] text-[10px] font-bold text-white">
                    {unreadAlerts.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="fixed inset-x-3 top-14 z-30 mt-1.5 rounded-md sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:w-80 border border-[#E4E7EC] bg-white shadow-lg">
                  <div className="flex items-center justify-between border-b border-[#E4E7EC] px-3 py-2">
                    <span className="text-xs font-semibold text-[#18221D]">
                      Notifications ({unreadAlerts.length})
                    </span>
                    <Link
                      to="/alerts"
                      onClick={() => setNotifOpen(false)}
                      className="text-[11px] font-medium text-[#174D36] hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  <div className="max-h-64 divide-y divide-[#E4E7EC] overflow-y-auto">
                    {unreadAlerts.map((al) => (
                      <div key={al.id} className="px-3 py-2 text-xs">
                        <p className="font-medium text-[#18221D]">{al.title}</p>
                        <p className="mt-0.5 text-[11px] text-[#667085]">
                          {al.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Manager Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-left hover:bg-[#F5F6F8]"
              >
                <div className="flex h-6 w-6 items-center justify-center rounded bg-[#174D36] text-[11px] font-semibold text-white">
                  {user?.name?.slice(0, 2).toUpperCase() || "SM"}
                </div>
                <div className="hidden text-left sm:block">
                  <div className="text-xs font-medium leading-tight text-[#18221D]">
                    {user?.name || "Siddharth Menon"}
                  </div>
                  <div className="text-[10px] leading-tight text-[#667085]">
                    {user?.role || "Store Manager"}
                  </div>
                </div>
              </button>

              {profileOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-48 rounded-md border border-[#E4E7EC] bg-white py-1 shadow-lg">
                  <Link
                    to="/profile"
                    onClick={() => setProfileOpen(false)}
                    className="block px-3 py-1.5 text-xs text-[#18221D] hover:bg-[#F5F6F8]"
                  >
                    Manager Profile
                  </Link>
                  <Link
                    to="/settings"
                    onClick={() => setProfileOpen(false)}
                    className="block px-3 py-1.5 text-xs text-[#18221D] hover:bg-[#F5F6F8]"
                  >
                    Settings
                  </Link>
                  <div className="my-1 border-t border-[#E4E7EC]" />
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="block w-full px-3 py-1.5 text-left text-xs text-[#DC2626] hover:bg-rose-50"
                  >
                    Logout
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main ref={mainRef} className="rm-main min-w-0 flex-1 p-3 sm:p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
