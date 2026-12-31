import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Heart,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import type {
  VaultCategory,
  VaultConfigResponse,
  VaultDecryptedPayload,
  VaultItemDecrypted,
  VaultItemEncrypted,
} from "@/lib/types";
import {
  decryptVaultPayload,
  encryptVaultPayload,
  estimatePassphraseStrength,
  generateStrongPassword,
  initializeVaultCrypto,
  rewrapVaultKey,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
} from "@/lib/vaultCrypto";
import { cn } from "@/lib/utils";

const CATEGORIES: { id: VaultCategory; label: string }[] = [
  { id: "secure_note", label: "Private Notes" },
  { id: "login", label: "Logins" },
  { id: "recovery_codes", label: "Recovery Codes" },
  { id: "card", label: "Cards" },
  { id: "identity", label: "Identity" },
  { id: "other", label: "Other" },
];

export function VaultPage() {
  const { user } = useAuth();
  const [config, setConfig] = useState<VaultConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);

  // Zero-knowledge in-memory state (wiped on lock/timeout/unmount)
  const [dek, setDek] = useState<CryptoKey | null>(null);
  const [items, setItems] = useState<VaultItemDecrypted[]>([]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());

  // Auto-lock timer
  const [secondsLeft, setSecondsLeft] = useState(300);
  const lastActivityRef = useRef<number>(Date.now());

  // Setup state
  const [setupPass, setSetupPass] = useState("");
  const [setupConfirm, setSetupConfirm] = useState("");
  const [setupLockMin, setSetupLockMin] = useState(5);
  const [setupBusy, setSetupBusy] = useState(false);
  const [shownRecoveryKey, setShownRecoveryKey] = useState<string | null>(null);

  // Unlock state
  const [unlockPass, setUnlockPass] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState("");
  const [newPassAfterRecover, setNewPassAfterRecover] = useState("");

  // Reset modal
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");

  // Vault workspace filters
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<VaultCategory | "all">("all");
  const [favOnly, setFavOnly] = useState(false);

  // Record modal (notes-first, optional credentials)
  const [recOpen, setRecOpen] = useState(false);
  const [editing, setEditing] = useState<VaultItemDecrypted | null>(null);
  const [recCat, setRecCat] = useState<VaultCategory>("secure_note");
  const [recTitle, setRecTitle] = useState("");
  const [recUser, setRecUser] = useState("");
  const [recPass, setRecPass] = useState("");
  const [recUrl, setRecUrl] = useState("");
  const [recCodes, setRecCodes] = useState("");
  const [recNotes, setRecNotes] = useState("");
  const [recFav, setRecFav] = useState(false);
  const [recShowPass, setRecShowPass] = useState(false);
  const [includeCredentials, setIncludeCredentials] = useState(false);
  const [recSaving, setRecSaving] = useState(false);

  // Note preview modal
  const [previewItem, setPreviewItem] = useState<VaultItemDecrypted | null>(null);
  const [previewShowSecret, setPreviewShowSecret] = useState(false);

  // Password generator dialog
  const [genOpen, setGenOpen] = useState(false);
  const [genLen, setGenLen] = useState(20);
  const [genUpper, setGenUpper] = useState(true);
  const [genLower, setGenLower] = useState(true);
  const [genDigits, setGenDigits] = useState(true);
  const [genSymbols, setGenSymbols] = useState(true);
  const [genNoAmbig, setGenNoAmbig] = useState(true);
  const [genPreview, setGenPreview] = useState(() =>
    generateStrongPassword({ length: 20, uppercase: true, lowercase: true, digits: true, symbols: true, excludeAmbiguous: true })
  );

  // Vault settings modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingAutoLock, setSettingAutoLock] = useState(5);
  const [changePassNew, setChangePassNew] = useState("");
  const [regenRec, setRegenRec] = useState(false);

  const lockVault = useCallback((silent = false) => {
    setDek(null);
    setItems([]);
    setRevealedIds(new Set());
    setRecOpen(false);
    setEditing(null);
    setPreviewItem(null);
    setPreviewShowSecret(false);
    setUnlockPass("");
    if (!silent) toast.info("Private Vault locked.");
  }, []);

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const cfg = await apiRequest<VaultConfigResponse>("/vault/config");
      setConfig(cfg);
      setSettingAutoLock(cfg.auto_lock_minutes || 5);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load Vault configuration.");
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    return () => {
      // Wipe decrypted state on leaving Private Vault.
      setDek(null);
      setItems([]);
    };
  }, [loadConfig]);

  const fetchAndDecryptItems = useCallback(
    async (activeDek: CryptoKey) => {
      if (!user) return;
      const encrypted = await apiRequest<VaultItemEncrypted[]>("/vault/items");
      const decrypted: VaultItemDecrypted[] = [];
      for (const enc of encrypted) {
        try {
          const payload = await decryptVaultPayload(activeDek, user.id, enc.ciphertext_b64, enc.iv_b64);
          decrypted.push({ ...enc, payload });
        } catch {
          decrypted.push({ ...enc, payload: { title: "Unable to decrypt record" }, decryptError: true });
        }
      }
      setItems(decrypted);
    },
    [user]
  );

  // Inactivity auto-lock tracker
  useEffect(() => {
    if (!dek || !config) return;
    const totalSeconds = (config.auto_lock_minutes || 5) * 60;
    lastActivityRef.current = Date.now();
    setSecondsLeft(totalSeconds);

    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("mousemove", bump, { passive: true });
    window.addEventListener("keydown", bump, { passive: true });
    window.addEventListener("click", bump, { passive: true });

    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remaining = Math.max(0, totalSeconds - elapsed);
      setSecondsLeft(remaining);
      if (remaining === 0) {
        lockVault(false);
      }
    }, 1000);

    return () => {
      window.removeEventListener("mousemove", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("click", bump);
      clearInterval(interval);
    };
  }, [dek, config, lockVault]);

  const handleInit = async (e: FormEvent) => {
    e.preventDefault();
    if (setupPass.length < 10) {
      toast.error("Master passphrase must be at least 10 characters.");
      return;
    }
    if (setupPass !== setupConfirm) {
      toast.error("Passphrases do not match.");
      return;
    }
    setSetupBusy(true);
    try {
      const { dek: newDek, recoveryKey, initPayload } = await initializeVaultCrypto(setupPass, setupLockMin);
      const savedCfg = await apiRequest<VaultConfigResponse>("/vault/init", {
        method: "POST",
        body: JSON.stringify(initPayload),
      });
      setConfig(savedCfg);
      setDek(newDek);
      setShownRecoveryKey(recoveryKey);
      setSetupPass("");
      setSetupConfirm("");
      await fetchAndDecryptItems(newDek);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not initialize vault.");
    } finally {
      setSetupBusy(false);
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setUnlockBusy(true);
    try {
      const activeDek = await unlockVaultWithPassphrase(unlockPass, config);
      setDek(activeDek);
      setUnlockPass("");
      await fetchAndDecryptItems(activeDek);
      toast.success("Private Vault unlocked locally.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not unlock vault.");
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleRecover = async (e: FormEvent) => {
    e.preventDefault();
    if (!config) return;
    if (newPassAfterRecover.length < 10) {
      toast.error("New master passphrase must be at least 10 characters.");
      return;
    }
    setUnlockBusy(true);
    try {
      const activeDek = await unlockVaultWithRecoveryKey(recoveryInput, config);
      const { payload } = await rewrapVaultKey(activeDek, newPassAfterRecover, false);
      const updatedCfg = await apiRequest<VaultConfigResponse>("/vault/rewrap", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setConfig(updatedCfg);
      setDek(activeDek);
      setRecoveryMode(false);
      setRecoveryInput("");
      setNewPassAfterRecover("");
      await fetchAndDecryptItems(activeDek);
      toast.success("Vault recovered and passphrase updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Recovery failed.");
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleResetVault = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("/vault/reset", {
        method: "POST",
        body: JSON.stringify({ account_password: resetPassword, confirmation: resetConfirm }),
      });
      lockVault(true);
      setResetOpen(false);
      setResetPassword("");
      setResetConfirm("");
      await loadConfig();
      toast.success("Private Vault reset.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Reset failed.");
    }
  };

  const openRecordForm = (item: VaultItemDecrypted | null) => {
    const hasCreds = Boolean(
      item &&
        (item.payload.username ||
          item.payload.password ||
          item.payload.url ||
          item.payload.recovery_codes ||
          item.category === "login" ||
          item.category === "recovery_codes")
    );
    setEditing(item);
    setRecCat(item?.category || "secure_note");
    setRecTitle(item?.payload.title || "");
    setRecUser(item?.payload.username || "");
    setRecPass(item?.payload.password || "");
    setRecUrl(item?.payload.url || "");
    setRecCodes(item?.payload.recovery_codes || "");
    setRecNotes(item?.payload.notes || "");
    setRecFav(Boolean(item?.is_favorite));
    setIncludeCredentials(hasCreds);
    setRecShowPass(false);
    setRecOpen(true);
  };

  const openNotePreview = (item: VaultItemDecrypted) => {
    setPreviewItem(item);
    setPreviewShowSecret(false);
  };

  const saveRecord = async (e: FormEvent) => {
    e.preventDefault();
    if (!dek || !user || !recTitle.trim()) return;
    setRecSaving(true);
    try {
      const payload: VaultDecryptedPayload = {
        title: recTitle.trim(),
        notes: recNotes.trim() || undefined,
        ...(includeCredentials
          ? {
              username: recUser.trim() || undefined,
              password: recPass || undefined,
              url: recUrl.trim() || undefined,
              recovery_codes: recCodes.trim() || undefined,
            }
          : {}),
      };
      const encrypted = await encryptVaultPayload(dek, user.id, payload);
      if (editing) {
        await apiRequest(`/vault/items/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify({ category: recCat, ...encrypted, is_favorite: recFav }),
        });
      } else {
        await apiRequest("/vault/items", {
          method: "POST",
          body: JSON.stringify({ category: recCat, ...encrypted, crypto_version: 1, is_favorite: recFav }),
        });
      }
      toast.success(editing ? "Encrypted note updated." : "Encrypted note saved.");
      setRecOpen(false);
      await fetchAndDecryptItems(dek);
      await loadConfig();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save vault note.");
    } finally {
      setRecSaving(false);
    }
  };

  const deleteRecord = async (id: string) => {
    if (!dek) return;
    await apiRequest(`/vault/items/${id}`, { method: "DELETE" });
    if (previewItem?.id === id) {
      setPreviewItem(null);
      setPreviewShowSecret(false);
    }
    toast.success("Note permanently deleted.");
    await fetchAndDecryptItems(dek);
    await loadConfig();
  };

  const copySecret = (val: string | undefined, label: string) => {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    toast.success(`${label} copied to clipboard.`);
  };

  const regenerateGen = () => {
    setGenPreview(
      generateStrongPassword({
        length: genLen,
        uppercase: genUpper,
        lowercase: genLower,
        digits: genDigits,
        symbols: genSymbols,
        excludeAmbiguous: genNoAmbig,
      })
    );
  };

  const saveVaultSettings = async () => {
    if (!dek) return;
    try {
      const updatedCfg = await apiRequest<VaultConfigResponse>("/vault/settings", {
        method: "PATCH",
        body: JSON.stringify({ auto_lock_minutes: settingAutoLock }),
      });
      setConfig(updatedCfg);
      if (changePassNew) {
        if (changePassNew.length < 10) {
          toast.error("New passphrase must be at least 10 characters.");
          return;
        }
        const { payload, newRecoveryKey } = await rewrapVaultKey(dek, changePassNew, regenRec);
        const rewrapped = await apiRequest<VaultConfigResponse>("/vault/rewrap", {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        setConfig(rewrapped);
        setChangePassNew("");
        if (newRecoveryKey) setShownRecoveryKey(newRecoveryKey);
        toast.success("Vault passphrase updated.");
      } else {
        toast.success("Vault settings saved.");
      }
      setSettingsOpen(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save settings.");
    }
  };

  if (loadingConfig || !config) {
    return <div className="h-64 rounded-xl bg-surface-muted animate-pulse border border-border" />;
  }

  // --- STATE 1: FIRST-TIME SETUP ---
  if (!config.initialized) {
    const strength = estimatePassphraseStrength(setupPass);
    return (
      <div className="max-w-xl mx-auto py-6">
        <Card className="paper-grain">
          <CardHeader>
            <div className="h-12 w-12 rounded-xl bg-accent-soft text-accent flex items-center justify-center mb-2">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <CardTitle className="text-3xl">Set up your Private Vault</CardTitle>
            <CardDescription className="leading-relaxed">
              Your Private Vault uses <strong>zero-knowledge client-side encryption</strong> (AES-256-GCM + PBKDF2-SHA256, 600,000 iterations).
              Your master passphrase and secrets are encrypted in this browser and are <strong>never</strong> readable by the KARMCHIVE server.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleInit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="vs-pw">Vault Master Passphrase (min 10 characters)</Label>
                <Input id="vs-pw" type="password" value={setupPass} onChange={(e) => setSetupPass(e.target.value)} required />
                {setupPass && (
                  <p className="text-xs text-muted">Strength: <strong>{strength.label}</strong></p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vs-cfm">Confirm Master Passphrase</Label>
                <Input id="vs-cfm" type="password" value={setupConfirm} onChange={(e) => setSetupConfirm(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vs-lock">Auto-lock after inactivity</Label>
                <select
                  id="vs-lock"
                  value={setupLockMin}
                  onChange={(e) => setSetupLockMin(Number(e.target.value))}
                  className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
                >
                  <option value={1}>1 minute</option>
                  <option value={5}>5 minutes (recommended)</option>
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                </select>
              </div>
              <div className="rounded-lg bg-warning-soft border border-warning/30 p-3 text-xs text-warning leading-relaxed">
                <strong>Important:</strong> Because encryption happens locally, KARMCHIVE cannot reset your passphrase without your one-time Recovery Key. Save the Recovery Key shown on the next step somewhere safe offline.
              </div>
              <Button type="submit" className="w-full" disabled={setupBusy}>
                <Lock className="h-4 w-4" />
                {setupBusy ? "Deriving encryption keys…" : "Initialize encrypted vault"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  // --- STATE 2: LOCKED GATE ---
  if (!dek) {
    return (
      <div className="max-w-md mx-auto py-8 space-y-4">
        <Card className="paper-grain">
          <CardHeader className="text-center items-center">
            <div className="h-14 w-14 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mb-2">
              <Lock className="h-7 w-7" />
            </div>
            <CardTitle className="text-3xl">Private Vault is Locked</CardTitle>
            <CardDescription>
              {config.item_count} encrypted record(s) stored. Enter your Vault Master Passphrase to decrypt locally.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!recoveryMode ? (
              <form onSubmit={handleUnlock} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="vu-pw">Master Passphrase</Label>
                  <Input
                    id="vu-pw"
                    type="password"
                    autoFocus
                    value={unlockPass}
                    onChange={(e) => setUnlockPass(e.target.value)}
                    placeholder="Enter vault passphrase"
                    required
                  />
                </div>
                <Button type="submit" className="w-full" disabled={unlockBusy}>
                  <Unlock className="h-4 w-4" />
                  {unlockBusy ? "Decrypting…" : "Unlock Vault"}
                </Button>
                <div className="flex items-center justify-between text-xs pt-1">
                  <button type="button" onClick={() => setRecoveryMode(true)} className="text-accent hover:underline cursor-pointer">
                    Forgot passphrase? Use Recovery Key
                  </button>
                  <button type="button" onClick={() => setResetOpen(true)} className="text-danger hover:underline cursor-pointer">
                    Reset vault
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRecover} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="vr-key">Recovery Key</Label>
                  <Input
                    id="vr-key"
                    value={recoveryInput}
                    onChange={(e) => setRecoveryInput(e.target.value)}
                    placeholder="KARM-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="vr-new">New Master Passphrase (min 10 chars)</Label>
                  <Input
                    id="vr-new"
                    type="password"
                    value={newPassAfterRecover}
                    onChange={(e) => setNewPassAfterRecover(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" className="w-full" disabled={unlockBusy}>
                  <KeyRound className="h-4 w-4" />
                  {unlockBusy ? "Recovering…" : "Recover & set new passphrase"}
                </Button>
                <button type="button" onClick={() => setRecoveryMode(false)} className="text-xs text-muted hover:text-foreground w-full cursor-pointer">
                  Back to passphrase unlock
                </button>
              </form>
            )}
          </CardContent>
        </Card>

        <Dialog open={resetOpen} onOpenChange={setResetOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-danger flex items-center gap-2">
                <AlertTriangle className="h-5 w-5" />
                Reset & Wipe Private Vault
              </DialogTitle>
              <DialogDescription>
                This permanently erases all encrypted records in your vault. It does NOT recover lost data.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleResetVault} className="space-y-3">
              <div className="space-y-1.5">
                <Label>Account password</Label>
                <Input type="password" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Type WIPE VAULT to confirm</Label>
                <Input value={resetConfirm} onChange={(e) => setResetConfirm(e.target.value)} placeholder="WIPE VAULT" required />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setResetOpen(false)}>Cancel</Button>
                <Button type="submit" variant="danger" disabled={resetConfirm !== "WIPE VAULT"}>Wipe Vault</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  // --- STATE 3: UNLOCKED WORKSPACE ---
  const filtered = items.filter((item) => {
    if (catFilter !== "all" && item.category !== catFilter) return false;
    if (favOnly && !item.is_favorite) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        item.payload.title.toLowerCase().includes(q) ||
        (item.payload.username || "").toLowerCase().includes(q) ||
        (item.payload.url || "").toLowerCase().includes(q) ||
        (item.payload.notes || "").toLowerCase().includes(q)
      );
    }
    return true;
  });

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-3xl font-semibold text-foreground">Private Vault</h2>
            <Badge variant="success">
              <ShieldCheck className="h-3 w-3" />
              Zero-Knowledge Unlocked
            </Badge>
          </div>
          <p className="text-xs text-subtle mt-1">
            Auto-locks in <strong className="font-mono">{mins}:{secs}</strong> · Encrypted locally with AES-256-GCM · Never in Global Search
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setGenOpen(true)}>
            <KeyRound className="h-3.5 w-3.5" />
            Password generator
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="h-3.5 w-3.5" />
            Vault settings
          </Button>
          <Button variant="secondary" size="sm" onClick={() => lockVault(false)}>
            <Lock className="h-3.5 w-3.5" />
            Lock now
          </Button>
          <Button size="sm" onClick={() => openRecordForm(null)}>
            <Plus className="h-4 w-4" />
            New note
          </Button>
        </div>
      </div>

      {/* Filters (local in-memory search only!) */}
      <div className="rounded-xl card-surface p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search decrypted records locally…" className="pl-9 h-9" />
          </div>
          <button
            onClick={() => setFavOnly((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium border cursor-pointer",
              favOnly ? "bg-danger-soft text-danger border-danger/30" : "bg-surface-muted text-muted border-border"
            )}
          >
            <Heart className={cn("h-3.5 w-3.5", favOnly && "fill-current")} />
            Favorites
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setCatFilter("all")}
            className={cn("px-3 py-1 rounded-md text-xs font-medium border cursor-pointer", catFilter === "all" ? "bg-accent-soft text-accent border-accent/40" : "bg-surface-muted text-muted border-border")}
          >
            All
          </button>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCatFilter(c.id)}
              className={cn("px-3 py-1 rounded-md text-xs font-medium border cursor-pointer", catFilter === c.id ? "bg-accent-soft text-accent border-accent/40" : "bg-surface-muted text-muted border-border")}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Notes */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No private notes yet"
          description="Write encrypted notes, secrets, recovery codes, or attach optional passwords — everything is encrypted locally in your browser."
          action={<Button onClick={() => openRecordForm(null)}>Create your first encrypted note</Button>}
          className="py-16"
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const revealed = revealedIds.has(item.id);
            const hasPassword = Boolean(item.payload.password);
            return (
              <Card
                key={item.id}
                onClick={() => openNotePreview(item)}
                className="cursor-pointer transition-all hover:border-accent/55 hover:shadow-md"
              >
                <CardHeader className="flex-row items-start justify-between gap-2 pb-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle className="text-xl truncate">{item.payload.title}</CardTitle>
                      <Badge variant="muted" className="text-[10px]">
                        {CATEGORIES.find((c) => c.id === item.category)?.label || item.category}
                      </Badge>
                      {hasPassword && (
                        <Badge variant="default" className="text-[10px] gap-1">
                          <KeyRound className="h-2.5 w-2.5" />
                          Password attached
                        </Badge>
                      )}
                      {item.is_favorite && (
                        <Heart className="h-3.5 w-3.5 fill-danger text-danger shrink-0" />
                      )}
                    </div>
                    {item.payload.url && <p className="text-xs text-subtle truncate mt-0.5">{item.payload.url}</p>}
                  </div>
                  <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <Button size="icon" variant="ghost" onClick={() => openRecordForm(item)} title="Edit note">
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="text-danger" onClick={() => deleteRecord(item.id)} title="Delete note">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 text-sm">
                  {item.payload.notes ? (
                    <p className="text-sm text-foreground/85 line-clamp-4 whitespace-pre-wrap leading-relaxed">
                      {item.payload.notes}
                    </p>
                  ) : (
                    !item.payload.username &&
                    !item.payload.password &&
                    !item.payload.recovery_codes && (
                      <p className="text-xs text-subtle italic">Empty note — click to open or edit.</p>
                    )
                  )}

                  {item.payload.username && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/50 px-3 py-2 border border-border/60"
                    >
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-subtle">Username</p>
                        <p className="text-xs font-medium truncate">{item.payload.username}</p>
                      </div>
                      <Button size="icon" variant="ghost" onClick={() => copySecret(item.payload.username, "Username")}>
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                  {item.payload.password && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/50 px-3 py-2 border border-border/60"
                    >
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-subtle">Password</p>
                        <p className="text-xs font-mono truncate">
                          {revealed ? item.payload.password : "••••••••••••••••"}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() =>
                            setRevealedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            })
                          }
                        >
                          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </Button>
                        <Button size="icon" variant="ghost" onClick={() => copySecret(item.payload.password, "Password")}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                  {item.payload.recovery_codes && (
                    <p className="text-[11px] font-mono text-muted rounded-lg bg-surface-muted/50 px-3 py-2 border border-border/60 truncate">
                      {revealed ? item.payload.recovery_codes : "Recovery codes attached — click note to view"}
                    </p>
                  )}
                  <p className="text-[11px] text-subtle pt-1">Click to open full note preview →</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* One-Time Recovery Key Dialog */}
      <Dialog open={Boolean(shownRecoveryKey)} onOpenChange={() => {}}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Save your Recovery Key now</DialogTitle>
            <DialogDescription>
              This is the <strong>only</strong> way to recover your Private Vault if you forget your Master Passphrase. It is never stored on our servers and will not be shown again.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-surface-muted border border-border p-4 font-mono text-xs sm:text-sm text-center break-all select-all">
            {shownRecoveryKey}
          </div>
          <div className="flex flex-wrap justify-end gap-2 mt-2">
            <Button variant="outline" onClick={() => shownRecoveryKey && copySecret(shownRecoveryKey, "Recovery Key")}>
              <Copy className="h-4 w-4" />
              Copy key
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                if (!shownRecoveryKey) return;
                const blob = new Blob(
                  [`KARMCHIVE Private Vault Recovery Key\nKeep this offline in a secure location.\n\n${shownRecoveryKey}\n`],
                  { type: "text/plain" }
                );
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "karmchive-vault-recovery-key.txt";
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              <Download className="h-4 w-4" />
              Download .txt
            </Button>
            <Button onClick={() => setShownRecoveryKey(null)}>I saved it safely</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Full Note Preview Dialog */}
      <Dialog
        open={Boolean(previewItem)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewItem(null);
            setPreviewShowSecret(false);
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          {previewItem && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <Badge variant="muted" className="text-[10px]">
                    {CATEGORIES.find((c) => c.id === previewItem.category)?.label || previewItem.category}
                  </Badge>
                  {previewItem.payload.password && (
                    <Badge variant="default" className="text-[10px] gap-1">
                      <KeyRound className="h-2.5 w-2.5" />
                      Password attached
                    </Badge>
                  )}
                  {previewItem.is_favorite && (
                    <Badge variant="danger" className="text-[10px] gap-1">
                      <Heart className="h-2.5 w-2.5 fill-current" />
                      Favorite
                    </Badge>
                  )}
                </div>
                <DialogTitle className="text-2xl sm:text-3xl leading-snug break-words">
                  {previewItem.payload.title}
                </DialogTitle>
                <DialogDescription>
                  Updated{" "}
                  {new Date(previewItem.updated_at).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="rounded-xl border border-border bg-surface-muted/35 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Note
                    </span>
                    {previewItem.payload.notes && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => copySecret(previewItem.payload.notes, "Note")}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy note
                      </Button>
                    )}
                  </div>
                  {previewItem.payload.notes ? (
                    <div className="max-h-[42dvh] overflow-y-auto whitespace-pre-wrap text-sm sm:text-[15px] leading-relaxed text-foreground pr-1">
                      {previewItem.payload.notes}
                    </div>
                  ) : (
                    <p className="text-xs text-subtle italic py-2">
                      No note body added for this entry.
                    </p>
                  )}
                </div>

                {(previewItem.payload.username ||
                  previewItem.payload.password ||
                  previewItem.payload.url ||
                  previewItem.payload.recovery_codes) && (
                  <div className="space-y-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Attached Credentials
                    </p>
                    {previewItem.payload.username && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/50 px-3 py-2.5 border border-border/60">
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-subtle">Username / Email</p>
                          <p className="text-sm font-medium break-all">{previewItem.payload.username}</p>
                        </div>
                        <Button size="icon" variant="ghost" onClick={() => copySecret(previewItem.payload.username, "Username")}>
                          <Copy className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                    {previewItem.payload.password && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/50 px-3 py-2.5 border border-border/60">
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-subtle">Password / Secret</p>
                          <p className="text-sm font-mono break-all">
                            {previewShowSecret ? previewItem.payload.password : "••••••••••••••••"}
                          </p>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => setPreviewShowSecret((v) => !v)}
                            aria-label={previewShowSecret ? "Hide password" : "Show password"}
                          >
                            {previewShowSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </Button>
                          <Button size="icon" variant="ghost" onClick={() => copySecret(previewItem.payload.password, "Password")}>
                            <Copy className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    )}
                    {previewItem.payload.url && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/50 px-3 py-2.5 border border-border/60">
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-subtle">Website</p>
                          <a
                            href={previewItem.payload.url.startsWith("http") ? previewItem.payload.url : `https://${previewItem.payload.url}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sm text-foreground underline underline-offset-4 break-all inline-flex items-center gap-1"
                          >
                            {previewItem.payload.url}
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          </a>
                        </div>
                      </div>
                    )}
                    {previewItem.payload.recovery_codes && (
                      <div className="rounded-lg bg-surface-muted/50 p-3 border border-border/60 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] uppercase tracking-wider text-subtle">Recovery Codes</p>
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => setPreviewShowSecret((v) => !v)}
                            >
                              {previewShowSecret ? "Hide" : "Reveal"}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => copySecret(previewItem.payload.recovery_codes, "Recovery codes")}
                            >
                              <Copy className="h-3 w-3" />
                              Copy
                            </Button>
                          </div>
                        </div>
                        <pre className="text-xs font-mono whitespace-pre-wrap break-all">
                          {previewShowSecret ? previewItem.payload.recovery_codes : "••••-•••• ••••-••••"}
                        </pre>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-danger hover:bg-danger-soft"
                    onClick={() => void deleteRecord(previewItem.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete
                  </Button>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        const target = previewItem;
                        setPreviewItem(null);
                        setPreviewShowSecret(false);
                        openRecordForm(target);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                      Edit note
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        setPreviewItem(null);
                        setPreviewShowSecret(false);
                      }}
                    >
                      Close
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Add/Edit Note Dialog */}
      <Dialog open={recOpen} onOpenChange={setRecOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit private note" : "New private note"}</DialogTitle>
            <DialogDescription>
              Encrypted locally in your browser before saving — passwords are optional.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveRecord} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Title</Label>
                <Input
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  placeholder="Note title…"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Category</Label>
                <select
                  value={recCat}
                  onChange={(e) => {
                    const next = e.target.value as VaultCategory;
                    setRecCat(next);
                    if (next === "login" || next === "recovery_codes") {
                      setIncludeCredentials(true);
                    }
                  }}
                  className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Private Note</Label>
              <Textarea
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
                placeholder="Write your private note, thoughts, PINs, or secrets…"
                className="min-h-[180px] leading-relaxed"
              />
            </div>

            <div className="rounded-xl border border-border bg-surface-muted/35 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label htmlFor="v-inc-creds" className="cursor-pointer font-medium">
                    Attach password or login details
                  </Label>
                  <p className="text-[11px] text-subtle">Optional — turn on if you want to store a password with this note.</p>
                </div>
                <Switch
                  id="v-inc-creds"
                  checked={includeCredentials}
                  onCheckedChange={setIncludeCredentials}
                />
              </div>

              {includeCredentials && (
                <div className="space-y-3 pt-2 border-t border-border/70">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Username / Email</Label>
                      <Input value={recUser} onChange={(e) => setRecUser(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Website / URL</Label>
                      <Input value={recUrl} onChange={(e) => setRecUrl(e.target.value)} placeholder="https://…" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Password / Secret</Label>
                    <div className="flex gap-2">
                      <Input
                        type={recShowPass ? "text" : "password"}
                        value={recPass}
                        onChange={(e) => setRecPass(e.target.value)}
                        className="font-mono"
                      />
                      <Button type="button" variant="outline" size="icon" onClick={() => setRecShowPass((v) => !v)}>
                        {recShowPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        title="Generate strong password"
                        onClick={() => {
                          const pw = generateStrongPassword({ length: 20, uppercase: true, lowercase: true, digits: true, symbols: true, excludeAmbiguous: true });
                          setRecPass(pw);
                          setRecShowPass(true);
                        }}
                      >
                        <RefreshCw className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Recovery codes (optional)</Label>
                    <Textarea value={recCodes} onChange={(e) => setRecCodes(e.target.value)} className="font-mono text-xs min-h-[70px]" />
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="v-fav" className="cursor-pointer">Favorite</Label>
              <Switch id="v-fav" checked={recFav} onCheckedChange={setRecFav} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRecOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={recSaving}>{recSaving ? "Encrypting…" : "Save securely"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Password Generator Dialog */}
      <Dialog open={genOpen} onOpenChange={setGenOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Strong Password Generator</DialogTitle>
            <DialogDescription>Generated locally with cryptographically secure randomness.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-lg bg-surface-muted border border-border p-3">
              <code className="flex-1 text-sm font-mono break-all">{genPreview}</code>
              <Button size="icon" variant="ghost" onClick={regenerateGen}><RefreshCw className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" onClick={() => copySecret(genPreview, "Password")}><Copy className="h-4 w-4" /></Button>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span>Length</span>
                <span className="font-mono">{genLen}</span>
              </div>
              <input type="range" min={12} max={48} value={genLen} onChange={(e) => setGenLen(Number(e.target.value))} className="w-full" />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2"><input type="checkbox" checked={genUpper} onChange={(e) => setGenUpper(e.target.checked)} /> Uppercase</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={genLower} onChange={(e) => setGenLower(e.target.checked)} /> Lowercase</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={genDigits} onChange={(e) => setGenDigits(e.target.checked)} /> Numbers</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={genSymbols} onChange={(e) => setGenSymbols(e.target.checked)} /> Symbols</label>
              <label className="flex items-center gap-2 col-span-2"><input type="checkbox" checked={genNoAmbig} onChange={(e) => setGenNoAmbig(e.target.checked)} /> Exclude ambiguous (0, O, 1, l, I)</label>
            </div>
            <Button className="w-full" onClick={regenerateGen}>Generate new</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Vault Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Vault Security Settings</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Auto-lock after inactivity (minutes)</Label>
              <Input type="number" min={1} max={60} value={settingAutoLock} onChange={(e) => setSettingAutoLock(Number(e.target.value))} />
            </div>
            <div className="space-y-1.5 pt-2 border-t border-border">
              <Label>Change Master Passphrase (optional)</Label>
              <Input type="password" value={changePassNew} onChange={(e) => setChangePassNew(e.target.value)} placeholder="New passphrase (min 10 chars)" />
            </div>
            {changePassNew && (
              <div className="flex items-center justify-between text-xs">
                <Label htmlFor="regen-rk">Also generate a new Recovery Key</Label>
                <Switch id="regen-rk" checked={regenRec} onCheckedChange={setRegenRec} />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button>
              <Button onClick={saveVaultSettings}>Save settings</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
