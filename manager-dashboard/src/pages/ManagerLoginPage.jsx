import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Lock, Mail } from "lucide-react";
import { useAuth } from "../hooks/useAuth";

export default function ManagerLoginPage() {
  const [email, setEmail] = useState("siddharth.menon@retailminer.in");
  const [password, setPassword] = useState("••••••••••••");
  const [error, setError] = useState("");
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) {
      setError("Please enter both manager email and password.");
      return;
    }
    login(email.trim());
    navigate("/dashboard");
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f4f6f8] p-4">
      <div className="w-full max-w-sm rounded-md border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded bg-emerald-800 text-sm font-bold text-white">
            RM
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              RetailMiner Manager Portal
            </h1>
            <p className="text-xs text-slate-500">
              Store Operations &amp; Retail Intelligence
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Manager Email
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-9 w-full rounded border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 focus:border-emerald-800 focus:outline-none"
                placeholder="manager@retailminer.in"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-9 w-full rounded border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 focus:border-emerald-800 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            className="h-9 w-full rounded bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900"
          >
            Sign In to Dashboard
          </button>
        </form>

        <p className="mt-4 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          Simulated frontend authentication. Production access control &amp; JWT
          verification will be enforced by the Express.js API.
        </p>
      </div>
    </div>
  );
}
