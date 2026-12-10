import { createContext, useContext, useState } from "react";

const AuthContext = createContext(null);

const DEFAULT_MANAGER = {
  id: "MGR-01",
  name: "Siddharth Menon",
  role: "Store Operations Manager",
  storeName: "RetailMiner Flagship — Indiranagar, Bengaluru",
  email: "siddharth.menon@retailminer.in",
  phone: "+91 98450 11234",
  shift: "09:00 AM – 07:00 PM IST",
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem("rm_manager_session");
      return saved ? JSON.parse(saved) : DEFAULT_MANAGER;
    } catch {
      return DEFAULT_MANAGER;
    }
  });

  const login = (email) => {
    const sessionUser = {
      ...DEFAULT_MANAGER,
      email: email || DEFAULT_MANAGER.email,
    };
    setUser(sessionUser);
    try {
      localStorage.setItem("rm_manager_session", JSON.stringify(sessionUser));
    } catch {
      // ignore storage errors
    }
  };

  const logout = () => {
    setUser(null);
    try {
      localStorage.removeItem("rm_manager_session");
    } catch {
      // ignore
    }
  };

  const updateProfile = (updates) => {
    setUser((prev) => {
      const next = { ...prev, ...updates };
      try {
        localStorage.setItem("rm_manager_session", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, updateProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
