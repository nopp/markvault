import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, Unlock } from "lucide-react";
import { verifyAppPassword } from "../lib/api";

interface LockScreenProps {
  onUnlocked: () => void;
}

export function LockScreen({ onUnlocked }: LockScreenProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || checking) return;
    setChecking(true);
    setError(null);
    try {
      const ok = await verifyAppPassword(password);
      if (ok) {
        setPassword("");
        onUnlocked();
      } else {
        setError("Incorrect password. Please try again.");
        inputRef.current?.select();
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#141417] p-6">
      <div className="w-full max-w-sm rounded-2xl border border-[#2e2e36] bg-[#1c1c21] p-7 shadow-2xl">
        <div className="mb-6 flex flex-col items-center text-center">
          <img
            src="/logo.png"
            alt="MarkVault"
            className="mb-3 h-14 w-14 rounded-2xl shadow-lg"
          />
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold text-zinc-100">MarkVault</h1>
            <span className="rounded bg-orange-500/15 px-1.5 py-0.5 font-mono text-[10px] text-orange-300 ring-1 ring-orange-500/30">
              v{__APP_VERSION__}
            </span>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
            <Lock className="h-3 w-3 text-orange-400" />
            Enter your password to unlock
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="relative">
            <input
              ref={inputRef}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Password"
              autoComplete="current-password"
              className="w-full rounded-lg border border-[#34343d] bg-[#131317] py-2.5 pr-10 pl-3.5 text-sm text-zinc-100 outline-none focus:border-orange-500"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer p-1 text-zinc-500 hover:text-zinc-200"
              tabIndex={-1}
              title={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={checking || !password}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
          >
            <Unlock className="h-4 w-4" />
            {checking ? "Verifying..." : "Unlock"}
          </button>
        </form>
      </div>
    </div>
  );
}
