import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Lock, Mail, ShoppingBasket } from "lucide-react";
import { useAuth } from "../hooks/useAuth";

export default function ManagerLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
      return;
    }
    setSubmitting(true);
    try {
      await login(email, password);
      navigate("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5F6F8] p-4">
      <div className="w-full max-w-sm rounded-md border border-[#E4E7EC] bg-white p-6 shadow-xs">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#174D36] text-white">
            <ShoppingBasket className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-[#18221D]">
              RetailMiner Manager Sign In
            </h1>
            <p className="text-xs text-[#667085]">
              Sign in with your manager email &amp; password
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-[#DC2626]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-9 w-full rounded-md border border-[#E4E7EC] bg-white pr-3 pl-8 text-xs text-[#18221D] focus:border-[#174D36] focus:outline-none"
                placeholder="manager@retailminer.in"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#18221D]">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="h-9 w-full rounded-md border border-[#E4E7EC] bg-white pr-3 pl-8 text-xs text-[#18221D] focus:border-[#174D36] focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="h-9 w-full rounded-md bg-[#174D36] text-xs font-medium text-white hover:bg-[#103B29] disabled:opacity-60"
          >
            {submitting ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <div className="mt-4 border-t border-[#E4E7EC] pt-3 text-center text-xs text-[#667085]">
          New store manager?{" "}
          <Link
            to="/register"
            className="font-medium text-[#174D36] hover:underline"
          >
            Create an account
          </Link>
        </div>
      </div>
    </div>
  );
}
