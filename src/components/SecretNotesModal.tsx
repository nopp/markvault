import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FilePlus,
  KeyRound,
  Lock,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import type { SecretNote } from "../types";
import {
  changeSecretVaultPassword,
  getDemoSnapshot,
  hasSecretVault,
  isTauriRuntime,
  saveSecretNotes,
  unlockSecretNotes,
} from "../lib/api";

interface SecretNotesModalProps {
  open: boolean;
  vaultPath: string;
  onClose: () => void;
  onVaultChanged: () => void;
}

function makeNoteId(): string {
  return `sec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function SecretNotesModal({
  open,
  vaultPath,
  onClose,
  onVaultChanged,
}: SecretNotesModalProps) {
  const isSecretsPreview =
    !isTauriRuntime() &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("preview") === "secrets";
  const initialSecretNotes = isSecretsPreview ? getDemoSnapshot().secretNotes : [];

  const [checking, setChecking] = useState(!isSecretsPreview);
  const [exists, setExists] = useState(isSecretsPreview);

  // Unlock / setup form
  const [passwordInput, setPasswordInput] = useState("");
  const [confirmInput, setConfirmInput] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Decrypted in-memory state (wiped on lock/close)
  const [unlockedPassword, setUnlockedPassword] = useState<string | null>(
    isSecretsPreview ? "demo" : null,
  );
  const [notes, setNotes] = useState<SecretNote[]>(initialSecretNotes);
  const [activeId, setActiveId] = useState<string | null>(
    initialSecretNotes[0]?.id ?? null,
  );
  const [dirty, setDirty] = useState(false);
  const [blurred, setBlurred] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Change password sub-panel
  const [showRekey, setShowRekey] = useState(false);
  const [rekeyNew, setRekeyNew] = useState("");
  const [rekeyConfirm, setRekeyConfirm] = useState("");
  const [rekeyNotice, setRekeyNotice] = useState<string | null>(null);

  const pwdRef = useRef<HTMLInputElement | null>(null);

  const wipeMemory = () => {
    setUnlockedPassword(null);
    setNotes([]);
    setActiveId(null);
    setDirty(false);
    setPasswordInput("");
    setConfirmInput("");
    setShowPwd(false);
    setShowRekey(false);
    setRekeyNew("");
    setRekeyConfirm("");
    setRekeyNotice(null);
    setConfirmDeleteId(null);
    setError(null);
  };

  useEffect(() => {
    if (!open) {
      wipeMemory();
      return;
    }

    if (isSecretsPreview) return;
    let cancelled = false;
    setChecking(true);
    setError(null);
    hasSecretVault(vaultPath)
      .then(async (found) => {
        if (cancelled) return;
        setExists(found);
        const autoPreview =
          !isTauriRuntime() &&
          new URLSearchParams(window.location.search).get("preview") === "secrets";
        if (found && autoPreview) {
          const decrypted = await unlockSecretNotes(vaultPath, "demo");
          if (!cancelled) {
            setUnlockedPassword("demo");
            setNotes(decrypted);
            setActiveId(decrypted[0]?.id ?? null);
          }
        }
        if (!cancelled) {
          setChecking(false);
          window.setTimeout(() => pwdRef.current?.focus(), 30);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(String(e));
          setChecking(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, vaultPath]);

  const activeNote = notes.find((n) => n.id === activeId) ?? null;

  const persistNotes = async (
    nextNotes: SecretNote[],
    pwd: string,
    showFeedback = true,
  ) => {
    setBusy(true);
    setError(null);
    try {
      await saveSecretNotes(vaultPath, pwd, nextNotes);
      setDirty(false);
      onVaultChanged();
      if (showFeedback) {
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 1800);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  // Ctrl/Cmd+S saves encrypted notes while modal is unlocked
  useEffect(() => {
    if (!open || !unlockedPassword) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        e.stopPropagation();
        void persistNotes(notes, unlockedPassword);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unlockedPassword, notes]);

  if (!open) return null;

  const handleClose = () => {
    wipeMemory();
    onClose();
  };

  const handleCreateVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (passwordInput.length < 4) {
      setError("Password must be at least 4 characters.");
      return;
    }
    if (passwordInput !== confirmInput) {
      setError("Passwords do not match.");
      return;
    }

    const starter: SecretNote = {
      id: makeNoteId(),
      title: "Private Note",
      content: "",
      updatedAt: new Date().toISOString(),
    };
    setBusy(true);
    try {
      await saveSecretNotes(vaultPath, passwordInput, [starter]);
      setExists(true);
      setUnlockedPassword(passwordInput);
      setNotes([starter]);
      setActiveId(starter.id);
      setPasswordInput("");
      setConfirmInput("");
      setDirty(false);
      onVaultChanged();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput || busy) return;
    setBusy(true);
    setError(null);
    try {
      const decrypted = await unlockSecretNotes(vaultPath, passwordInput);
      setUnlockedPassword(passwordInput);
      setNotes(decrypted);
      setActiveId(decrypted[0]?.id ?? null);
      setPasswordInput("");
      setDirty(false);
    } catch (err) {
      setError(String(err));
      pwdRef.current?.select();
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = () => {
    const created: SecretNote = {
      id: makeNoteId(),
      title: `Secret Note ${notes.length + 1}`,
      content: "",
      updatedAt: new Date().toISOString(),
    };
    const next = [created, ...notes];
    setNotes(next);
    setActiveId(created.id);
    setDirty(true);
  };

  const handleUpdateActive = (patch: Partial<Pick<SecretNote, "title" | "content">>) => {
    if (!activeId) return;
    const now = new Date().toISOString();
    setNotes((prev) =>
      prev.map((n) => (n.id === activeId ? { ...n, ...patch, updatedAt: now } : n)),
    );
    setDirty(true);
  };

  const handleDeleteNote = async (id: string) => {
    if (!unlockedPassword) return;
    const remaining = notes.filter((n) => n.id !== id);
    setNotes(remaining);
    setConfirmDeleteId(null);
    if (activeId === id) {
      setActiveId(remaining[0]?.id ?? null);
    }
    await persistNotes(remaining, unlockedPassword, false);
  };

  const handleCopyContent = async () => {
    if (!activeNote) return;
    try {
      await navigator.clipboard.writeText(activeNote.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRekey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockedPassword) return;
    setError(null);
    setRekeyNotice(null);
    if (rekeyNew.length < 4) {
      setError("New password must be at least 4 characters.");
      return;
    }
    if (rekeyNew !== rekeyConfirm) {
      setError("New passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      if (dirty) {
        await saveSecretNotes(vaultPath, unlockedPassword, notes);
      }
      await changeSecretVaultPassword(vaultPath, unlockedPassword, rekeyNew);
      setUnlockedPassword(rekeyNew);
      setDirty(false);
      setRekeyNew("");
      setRekeyConfirm("");
      setShowRekey(false);
      setRekeyNotice("Secret vault password updated and re-encrypted.");
      onVaultChanged();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[3px]"
      onMouseDown={handleClose}
    >
      <div
        className="flex h-[78vh] max-h-[680px] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#34343d] bg-[#1a1a20] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2b2b33] bg-[#16161b] px-5 py-3">
          <div className="flex items-center gap-2">
            <EyeOff className="h-4 w-4 text-orange-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Hidden Encrypted Notes
            </h2>
            <span className="rounded bg-orange-500/15 px-1.5 py-0.5 font-mono text-[10px] text-orange-300 ring-1 ring-orange-500/30">
              AES-256-GCM
            </span>
          </div>

          <div className="flex items-center gap-2">
            {unlockedPassword && (
              <>
                <button
                  type="button"
                  onClick={() => setShowRekey((v) => !v)}
                  className="flex cursor-pointer items-center gap-1 rounded-md border border-[#32323a] bg-[#202027] px-2.5 py-1 text-xs text-zinc-300 hover:bg-[#2a2a33]"
                >
                  <KeyRound className="h-3 w-3 text-orange-400" />
                  Password
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex cursor-pointer items-center gap-1 rounded-md bg-orange-600/20 px-2.5 py-1 text-xs font-medium text-orange-200 ring-1 ring-orange-500/30 hover:bg-orange-600/30"
                >
                  <Lock className="h-3 w-3" />
                  Lock &amp; Close
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {checking ? (
          <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
            Checking encrypted vault...
          </div>
        ) : !unlockedPassword ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="w-full max-w-md space-y-5 rounded-xl border border-[#2c2c35] bg-[#1f1f26] p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-orange-500/15 text-orange-400 ring-1 ring-orange-500/30">
                  {exists ? (
                    <Lock className="h-5 w-5" />
                  ) : (
                    <ShieldCheck className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {exists
                      ? "Unlock Hidden Notes"
                      : "Create Hidden Encrypted Vault"}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    {exists
                      ? "Enter your secret password to decrypt your hidden notes in memory."
                      : "Stored encrypted in .vault-secrets/vault.mvsec (invisible in file tree & search, syncs safely via Git as ciphertext)."}
                  </p>
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  {error}
                </div>
              )}

              <form
                onSubmit={(e) =>
                  void (exists ? handleUnlock(e) : handleCreateVault(e))
                }
                className="space-y-3"
              >
                <div className="relative">
                  <input
                    ref={pwdRef}
                    type={showPwd ? "text" : "password"}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder={
                      exists
                        ? "Secret notes password"
                        : "Choose encryption password (min 4 chars)"
                    }
                    className="w-full rounded-lg border border-[#34343d] bg-[#131317] py-2 pr-9 pl-3 text-sm text-zinc-100 outline-none focus:border-orange-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    tabIndex={-1}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-zinc-500 hover:text-zinc-200"
                  >
                    {showPwd ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {!exists && (
                  <input
                    type={showPwd ? "text" : "password"}
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    placeholder="Confirm encryption password"
                    className="w-full rounded-lg border border-[#34343d] bg-[#131317] px-3 py-2 text-sm text-zinc-100 outline-none focus:border-orange-500"
                  />
                )}

                <button
                  type="submit"
                  disabled={busy || !passwordInput}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  {busy
                    ? "Decrypting..."
                    : exists
                      ? "Unlock Hidden Notes"
                      : "Create & Unlock"}
                </button>
              </form>

              {!exists && (
                <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-2.5 text-[11px] text-amber-200/90">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    There is no password recovery — if you forget this password,
                    encrypted hidden notes cannot be decrypted.
                  </span>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Optional change password bar */}
            {showRekey && (
              <form
                onSubmit={(e) => void handleRekey(e)}
                className="flex flex-wrap items-center gap-2 border-b border-[#2b2b33] bg-[#17171d] px-4 py-2.5 text-xs"
              >
                <span className="font-medium text-zinc-300">
                  Change secret password:
                </span>
                <input
                  type="password"
                  value={rekeyNew}
                  onChange={(e) => setRekeyNew(e.target.value)}
                  placeholder="New password"
                  className="rounded border border-[#34343d] bg-[#111115] px-2.5 py-1 text-xs text-zinc-100 outline-none focus:border-orange-500"
                />
                <input
                  type="password"
                  value={rekeyConfirm}
                  onChange={(e) => setRekeyConfirm(e.target.value)}
                  placeholder="Confirm"
                  className="rounded border border-[#34343d] bg-[#111115] px-2.5 py-1 text-xs text-zinc-100 outline-none focus:border-orange-500"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="cursor-pointer rounded bg-orange-600 px-3 py-1 font-medium text-white hover:bg-orange-500 disabled:opacity-50"
                >
                  Re-encrypt
                </button>
              </form>
            )}

            {(error || rekeyNotice) && (
              <div
                className={`border-b px-4 py-2 text-xs ${
                  error
                    ? "border-red-500/30 bg-red-500/10 text-red-200"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                }`}
              >
                {error || rekeyNotice}
              </div>
            )}

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Left list of hidden notes */}
              <div className="flex w-56 shrink-0 flex-col border-r border-[#2b2b33] bg-[#15151a]">
                <div className="flex items-center justify-between border-b border-[#24242c] px-3 py-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                    Hidden ({notes.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleAddNote}
                    className="flex cursor-pointer items-center gap-1 rounded bg-orange-600/20 px-2 py-0.5 text-[11px] font-medium text-orange-200 hover:bg-orange-600/30"
                  >
                    <FilePlus className="h-3 w-3" />
                    New
                  </button>
                </div>

                <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
                  {notes.length === 0 ? (
                    <div className="px-2 py-6 text-center text-xs text-zinc-500">
                      No hidden notes yet. Click <strong>New</strong> above.
                    </div>
                  ) : (
                    notes.map((n) => {
                      const active = n.id === activeId;
                      return (
                        <div
                          key={n.id}
                          onClick={() => setActiveId(n.id)}
                          className={`group flex cursor-pointer items-center justify-between gap-1 rounded-md px-2.5 py-2 text-xs transition ${
                            active
                              ? "bg-orange-500/20 text-zinc-100"
                              : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                          }`}
                        >
                          <span className="truncate font-medium">
                            {n.title || "Untitled"}
                          </span>

                          {confirmDeleteId === n.id ? (
                            <div
                              className="flex shrink-0 items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => void handleDeleteNote(n.id)}
                                className="cursor-pointer rounded bg-red-600 px-1.5 py-0.5 text-[10px] text-white"
                              >
                                Del
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="cursor-pointer rounded bg-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-200"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteId(n.id);
                              }}
                              title="Delete secret note"
                              className="cursor-pointer rounded p-0.5 text-zinc-500 opacity-0 hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right editor */}
              <div className="flex min-w-0 flex-1 flex-col bg-[#1b1b21]">
                {activeNote ? (
                  <>
                    <div className="flex items-center gap-2 border-b border-[#2b2b33] px-4 py-2.5">
                      <input
                        value={activeNote.title}
                        onChange={(e) =>
                          handleUpdateActive({ title: e.target.value })
                        }
                        placeholder="Secret note title..."
                        className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-zinc-100 outline-none placeholder:text-zinc-600"
                      />

                      <button
                        type="button"
                        onClick={() => setBlurred((b) => !b)}
                        title={blurred ? "Reveal text" : "Mask text"}
                        className="cursor-pointer rounded p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                      >
                        {blurred ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopyContent()}
                        title="Copy content"
                        className="cursor-pointer rounded p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={busy || (!dirty && !savedNotice)}
                        onClick={() => void persistNotes(notes, unlockedPassword)}
                        className="flex cursor-pointer items-center gap-1.5 rounded-md bg-orange-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savedNotice
                          ? "Encrypted & Saved"
                          : dirty
                            ? "Save & Encrypt"
                            : "Saved"}
                      </button>
                    </div>

                    <textarea
                      value={activeNote.content}
                      onChange={(e) =>
                        handleUpdateActive({ content: e.target.value })
                      }
                      placeholder="Write sensitive notes, keys, recovery codes, or private thoughts here... Everything is encrypted with AES-256-GCM before touching disk."
                      spellCheck={false}
                      className={`min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-sm leading-relaxed text-zinc-200 outline-none placeholder:text-zinc-600 ${
                        blurred ? "blur-sm select-none" : ""
                      }`}
                    />
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs text-zinc-500">
                    <p>Select or create a hidden encrypted note.</p>
                    <button
                      type="button"
                      onClick={handleAddNote}
                      className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-orange-500"
                    >
                      <FilePlus className="h-3.5 w-3.5" />
                      New Secret Note
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
