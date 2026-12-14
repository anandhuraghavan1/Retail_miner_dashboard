import { createContext, useContext, useState } from "react";

const AuthContext = createContext(null);
// In production, never call a localhost API (e.g. a dev VITE_API_BASE_URL leaking
// into the Vercel build); use the same-origin /api rewrite instead.
const ENV_API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const API_BASE_URL =
  import.meta.env.PROD
    ? ENV_API_BASE_URL && !/localhost|127\.0\.0\.1/.test(ENV_API_BASE_URL)
      ? ENV_API_BASE_URL
      : "/api"
    : ENV_API_BASE_URL || "http://localhost:5000/api";

const SESSION_KEY = "rm_manager_session";
const LOCAL_USERS_KEY = "rm_demo_managers";

async function readJsonResponse(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      res.ok
        ? "Unexpected response from server."
        : `Server error (${res.status}). Please try again later.`
    );
  }
}

function readLocalUsers() {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem(SESSION_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      return parsed?.user || parsed;
    } catch {
      return null;
    }
  });

  const persistSession = (sessionUser, token) => {
    setUser(sessionUser);
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ user: sessionUser, token }));
    } catch {
      // ignore storage errors
    }
  };

  const login = async (email, password) => {
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new Error("Email and password are required.");
    }

    if (API_BASE_URL) {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: cleanEmail, password }),
        });
        const data = await readJsonResponse(res);
        if (!res.ok) {
          throw new Error(data?.error || "Invalid email or password.");
        }
        persistSession(data.user, data.token);
        return data.user;
      } catch (err) {
        if (err instanceof TypeError) {
          // Network/backend offline fallback
        } else {
          throw err;
        }
      }
    }

    // Fallback local store when backend is offline
    const localUsers = readLocalUsers();
    const found = localUsers.find(
      (u) => u.email === cleanEmail && u.password === password
    );
    if (!found) {
      throw new Error("Invalid email or password (backend offline — register locally first).");
    }
    const safeUser = {
      id: found.id,
      name: found.name,
      email: found.email,
      phone: found.phone,
      role: found.role,
      storeName: found.storeName,
      shift: found.shift,
    };
    persistSession(safeUser, "demo-local-token");
    return safeUser;
  };

  const register = async ({ name, email, password, phone }) => {
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!name?.trim() || !cleanEmail || !password) {
      throw new Error("Name, email, and password are required.");
    }
    if (String(password).length < 6) {
      throw new Error("Password must be at least 6 characters.");
    }

    if (API_BASE_URL) {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name.trim(), email: cleanEmail, password, phone }),
        });
        const data = await readJsonResponse(res);
        if (!res.ok) {
          throw new Error(data?.error || "Registration failed.");
        }
        persistSession(data.user, data.token);
        return data.user;
      } catch (err) {
        if (err instanceof TypeError) {
          // Backend offline fallback
        } else {
          throw err;
        }
      }
    }

    const localUsers = readLocalUsers();
    if (localUsers.some((u) => u.email === cleanEmail)) {
      throw new Error("An account with this email already exists.");
    }
    const newUser = {
      id: `MGR-${100 + localUsers.length + 1}`,
      name: name.trim(),
      email: cleanEmail,
      password,
      phone: phone?.trim() || "",
      role: "Store Operations Manager",
      storeName: "RetailMiner Flagship — Indiranagar, Bengaluru",
      shift: "09:00 AM – 07:00 PM IST",
    };
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify([...localUsers, newUser]));
    const { password: _, ...safeUser } = newUser;
    persistSession(safeUser, "demo-local-token");
    return safeUser;
  };

  const logout = () => {
    setUser(null);
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  };

  const updateProfile = async (updates) => {
    let nextUser = { ...(user || {}), ...updates };
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const token = parsed?.token;
      if (API_BASE_URL && token && token !== "demo-local-token") {
        const res = await fetch(`${API_BASE_URL}/auth/profile`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(updates),
        });
        if (res.ok) {
          const data = await readJsonResponse(res);
          if (data?.user) nextUser = data.user;
        }
      }
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ user: nextUser, token: token || null })
      );
    } catch {
      // ignore storage/network errors
    }
    setUser(nextUser);
    return nextUser;
  };

  return (
    <AuthContext.Provider value={{ user, login, register, logout, updateProfile }}>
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
