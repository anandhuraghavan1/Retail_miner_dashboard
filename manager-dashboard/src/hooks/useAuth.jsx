import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiService, sessionStore } from "../services/api";

const AuthContext = createContext(null);

// Picks the workspace and branch to use, keeping the current choice when it is still allowed.
function resolveActive(workspaces, preferredOrgId, preferredBranchId) {
  const ws = workspaces.find((w) => w.id === preferredOrgId) || workspaces[0] || null;
  if (!ws) return { activeOrgId: null, activeBranchId: null };
  const branchOk = ws.branches.some((b) => b.id === preferredBranchId);
  const activeBranchId = branchOk ? preferredBranchId : ws.allBranchesAccess ? null : ws.branches[0]?.id || null;
  return { activeOrgId: ws.id, activeBranchId };
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => sessionStore.get());
  const [loading, setLoading] = useState(Boolean(sessionStore.get()?.token));

  useEffect(() => sessionStore.subscribe((next, event) => {
    if (event === "unauthorized") {
      sessionStore.set(null);
      return;
    }
    setSession(next);
  }), []);

  const applySessionPayload = useCallback((payload, token) => {
    const prev = sessionStore.get() || {};
    const workspaces = payload.workspaces || [];
    const active = resolveActive(
      workspaces,
      prev.activeOrgId || payload.user?.lastActiveOrganizationId,
      prev.activeBranchId ?? payload.user?.lastActiveBranchId
    );
    sessionStore.set({
      token: token || prev.token,
      user: payload.user,
      workspaces,
      needsOnboarding: payload.needsOnboarding,
      ...active,
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!sessionStore.get()?.token) return null;
    const payload = await apiService.getSession();
    applySessionPayload(payload);
    return payload;
  }, [applySessionPayload]);

  // Re-validate a stored session on load: memberships and permissions may have changed.
  useEffect(() => {
    if (!sessionStore.get()?.token) return;
    refresh()
      .catch(() => {
        // 401 is handled by the session store; keep the cached session on network errors.
      })
      .finally(() => setLoading(false));
  }, [refresh]);

  const login = async (email, password) => {
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail || !password) throw new Error("Email and password are required.");
    sessionStore.set(null);
    const data = await apiService.login(cleanEmail, password);
    applySessionPayload(data, data.token);
    return data;
  };

  const register = async ({ name, email, password, phone }) => {
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!name?.trim() || !cleanEmail || !password) throw new Error("Name, email, and password are required.");
    if (String(password).length < 8) throw new Error("Password must be at least 8 characters.");
    sessionStore.set(null);
    const data = await apiService.register({ name: name.trim(), email: cleanEmail, password, phone });
    applySessionPayload(data, data.token);
    return data;
  };

  const logout = () => sessionStore.set(null);

  const updateProfile = async (updates) => {
    const data = await apiService.updateProfile(updates);
    sessionStore.set({ user: { ...(sessionStore.get()?.user || {}), ...data.user } });
    return data.user;
  };

  const switchWorkspace = async (organizationId, branchId = null) => {
    const ws = (sessionStore.get()?.workspaces || []).find((w) => w.id === organizationId);
    if (!ws) throw new Error("Unknown workspace");
    const active = resolveActive([ws], organizationId, branchId);
    await apiService.switchWorkspace(organizationId, active.activeBranchId);
    sessionStore.set(active);
  };

  const createOrganization = async (payload) => {
    const data = await apiService.createOrganization(payload);
    sessionStore.set({ activeOrgId: data.organization.id, activeBranchId: null });
    applySessionPayload({ user: sessionStore.get()?.user, workspaces: data.workspaces, needsOnboarding: false });
    return data.organization;
  };

  const value = useMemo(() => {
    const workspaces = session?.workspaces || [];
    const workspace = workspaces.find((w) => w.id === session?.activeOrgId) || null;
    const permissions = new Set(workspace?.permissions || []);
    return {
      user: session?.user || null,
      token: session?.token || null,
      loading,
      workspaces,
      workspace,
      activeBranchId: session?.activeBranchId || null,
      needsOnboarding: !workspace || (workspace.role === "owner" && workspace.onboarding?.status !== "completed"),
      can: (perm) => permissions.has(perm),
      hasModule: (key) => Boolean(workspace?.modules?.[key]),
      login,
      register,
      logout,
      updateProfile,
      switchWorkspace,
      createOrganization,
      refresh,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, loading, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
