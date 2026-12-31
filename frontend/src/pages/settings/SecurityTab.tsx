import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Copy, KeyRound, Laptop, Lock, ShieldCheck, ShieldOff, Smartphone, Tablet, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import type { SessionInfo, TwoFactorSetupResponse } from "@/lib/types";
import { formatRelativeDateTime } from "@/lib/utils";

export function SecurityTab() {
  const { user, refreshUser } = useAuth();
  const timezone = user?.preferences.timezone || "Asia/Manila";
  const timeFormat = user?.preferences.time_format || "12h";

  // Change password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwSubmitting, setPwSubmitting] = useState(false);

  // 2FA state
  const [setupData, setSetupData] = useState<TwoFactorSetupResponse | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [twoFaBusy, setTwoFaBusy] = useState(false);

  // Sessions state
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);

  const loadSessions = useCallback(async () => {
    try {
      const list = await apiRequest<SessionInfo[]>("/auth/sessions");
      setSessions(list);
    } catch {
      // ignore silently
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match.");
      return;
    }
    setPwSubmitting(true);
    try {
      const resp = await apiRequest<{ message: string }>("/users/me/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          revoke_other_sessions: true,
        }),
      });
      toast.success(resp.message);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      void loadSessions();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update password.");
    } finally {
      setPwSubmitting(false);
    }
  };

  const start2FASetup = async () => {
    setTwoFaBusy(true);
    try {
      const data = await apiRequest<TwoFactorSetupResponse>("/auth/2fa/setup", { method: "POST" });
      setSetupData(data);
      setVerifyCode("");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not start 2FA setup.");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const enable2FA = async (e: FormEvent) => {
    e.preventDefault();
    setTwoFaBusy(true);
    try {
      const resp = await apiRequest<{ message: string; recovery_codes: string[] }>("/auth/2fa/enable", {
        method: "POST",
        body: JSON.stringify({ code: verifyCode.trim() }),
      });
      setRecoveryCodes(resp.recovery_codes);
      setSetupData(null);
      toast.success("Two-factor authentication enabled.");
      await refreshUser();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Invalid verification code.");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const disable2FA = async (e: FormEvent) => {
    e.preventDefault();
    setTwoFaBusy(true);
    try {
      await apiRequest("/auth/2fa/disable", {
        method: "POST",
        body: JSON.stringify({ password: disablePassword, code: disableCode.trim() }),
      });
      setDisableOpen(false);
      setDisablePassword("");
      setDisableCode("");
      toast.success("Two-factor authentication disabled.");
      await refreshUser();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not disable 2FA.");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const revokeSession = async (id: string) => {
    try {
      await apiRequest(`/auth/sessions/${id}`, { method: "DELETE" });
      toast.success("Session signed out.");
      void loadSessions();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revoke session.");
    }
  };

  const revokeOthers = async () => {
    try {
      const resp = await apiRequest<{ message: string }>("/auth/sessions/revoke-others", {
        method: "POST",
      });
      toast.success(resp.message);
      void loadSessions();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revoke sessions.");
    }
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    toast.success(`${label} copied.`);
  };

  const deviceIcon = (type: string) => {
    if (type === "mobile") return <Smartphone className="h-4.5 w-4.5 text-accent" />;
    if (type === "tablet") return <Tablet className="h-4.5 w-4.5 text-accent" />;
    return <Laptop className="h-4.5 w-4.5 text-accent" />;
  };

  return (
    <div className="space-y-5">
      {/* Change Password */}
      <Card>
        <CardHeader>
          <CardTitle>Change Password</CardTitle>
          <CardDescription>
            Updating your password automatically signs out all other active devices.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="cur-pw">Current password</Label>
              <Input
                id="cur-pw"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-pw">New password</Label>
              <Input
                id="new-pw"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cfm-pw">Confirm new password</Label>
              <Input
                id="cfm-pw"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={pwSubmitting}>
                <KeyRound className="h-4 w-4" />
                {pwSubmitting ? "Updating…" : "Update password"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Two-Factor Authentication */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Two-Factor Authentication (2FA)</CardTitle>
            <CardDescription>
              Protect your archive with time-based one-time codes (TOTP) from an authenticator app.
            </CardDescription>
          </div>
          <Badge variant={user?.totp_enabled ? "success" : "muted"}>
            {user?.totp_enabled ? "Enabled" : "Not enabled"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          {user?.totp_enabled ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-success-soft/70 border border-success/20 p-4">
              <div className="flex items-center gap-2.5 text-sm text-success">
                <ShieldCheck className="h-5 w-5" />
                <span>Your archive is protected by an authenticator app.</span>
              </div>
              <Button variant="danger-outline" size="sm" onClick={() => setDisableOpen(true)}>
                <ShieldOff className="h-4 w-4" />
                Disable 2FA
              </Button>
            </div>
          ) : setupData ? (
            <form onSubmit={enable2FA} className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-5 items-start rounded-xl bg-surface-muted/60 border border-border p-4">
                <img
                  src={setupData.qr_code_data_uri}
                  alt="2FA QR Code"
                  className="h-40 w-40 rounded-lg border border-border bg-white p-1.5 shrink-0"
                />
                <div className="space-y-3 min-w-0">
                  <p className="text-sm text-foreground font-medium">
                    1. Scan this QR code with Google Authenticator, Authy, 1Password, or Bitwarden.
                  </p>
                  <div className="space-y-1">
                    <p className="text-xs text-muted">Or enter this setup key manually:</p>
                    <div className="flex items-center gap-2">
                      <code className="text-xs bg-surface border border-border rounded px-2.5 py-1.5 font-mono break-all">
                        {setupData.secret}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => copyText(setupData.secret, "Setup key")}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1.5 max-w-xs">
                    <Label htmlFor="verify-2fa-code">2. Enter the 6-digit code to confirm</Label>
                    <Input
                      id="verify-2fa-code"
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value)}
                      placeholder="123456"
                      maxLength={8}
                      required
                    />
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={twoFaBusy}>
                  {twoFaBusy ? "Verifying…" : "Verify & enable 2FA"}
                </Button>
                <Button type="button" variant="outline" onClick={() => setSetupData(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button onClick={start2FASetup} disabled={twoFaBusy}>
              <ShieldCheck className="h-4 w-4" />
              {twoFaBusy ? "Preparing…" : "Set up authenticator app"}
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Private Vault */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Private Vault</CardTitle>
            <CardDescription>
              Zero-knowledge client-side encrypted storage (AES-256-GCM + PBKDF2-SHA256, 600k iterations) for passwords, recovery codes, and confidential notes.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to="/vault">
              <Lock className="h-3.5 w-3.5" />
              Open Vault
            </Link>
          </Button>
        </CardHeader>
      </Card>

      {/* Active Sessions */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Active Sessions & Connected Devices</CardTitle>
            <CardDescription>
              If you lose a phone or computer, revoke its session here immediately.
            </CardDescription>
          </div>
          {sessions.length > 1 && (
            <Button variant="outline" size="sm" onClick={revokeOthers}>
              Sign out other devices
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {loadingSessions ? (
            <p className="text-sm text-muted py-4">Loading active sessions…</p>
          ) : (
            <ul className="divide-y divide-border/70">
              {sessions.map((s) => (
                <li key={s.id} className="py-3.5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 rounded-lg bg-accent-soft flex items-center justify-center shrink-0">
                      {deviceIcon(s.device_type)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium text-foreground">{s.device_name}</p>
                        {s.is_current && <Badge variant="success">Current device</Badge>}
                      </div>
                      <p className="text-xs text-subtle">
                        {s.ip_address || "Local"} · Active{" "}
                        {formatRelativeDateTime(s.last_active_at, timezone, timeFormat)}
                      </p>
                    </div>
                  </div>
                  {!s.is_current && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger hover:bg-danger-soft shrink-0"
                      onClick={() => revokeSession(s.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Recovery Codes Modal */}
      <Dialog open={Boolean(recoveryCodes)} onOpenChange={(open) => !open && setRecoveryCodes(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save your recovery codes</DialogTitle>
            <DialogDescription>
              Each code can be used once to sign in if you lose access to your authenticator app.
              These codes will not be shown again.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-muted p-4 border border-border font-mono text-sm">
            {recoveryCodes?.map((c) => (
              <div key={c} className="text-center py-1 rounded bg-surface border border-border/60">
                {c}
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => recoveryCodes && copyText(recoveryCodes.join("\n"), "Recovery codes")}
            >
              <Copy className="h-4 w-4" />
              Copy all
            </Button>
            <Button onClick={() => setRecoveryCodes(null)}>I saved them</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Disable 2FA Dialog */}
      <Dialog open={disableOpen} onOpenChange={setDisableOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disable two-factor authentication</DialogTitle>
            <DialogDescription>
              Confirm your password and a valid authenticator or recovery code.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={disable2FA} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="dis-pw">Password</Label>
              <Input
                id="dis-pw"
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="dis-code">6-digit code or recovery code</Label>
              <Input
                id="dis-code"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDisableOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={twoFaBusy}>
                {twoFaBusy ? "Disabling…" : "Disable 2FA"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
