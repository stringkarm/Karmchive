import { useCallback, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { Activity, HardDrive, Image as ImageIcon, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import { formatBytes } from "@/lib/utils";

interface Overview {
  total_users: number;
  active_users: number;
  admin_users: number;
  active_sessions: number;
  total_storage_used_bytes: number;
  total_storage_quota_bytes: number;
  total_photos: number;
  total_videos: number;
  total_albums: number;
}

interface AdminUser {
  id: string;
  email: string;
  role: "user" | "admin";
  is_active: boolean;
  email_verified: boolean;
  totp_enabled: boolean;
  storage_used_bytes: number;
  storage_quota_bytes: number;
  media_count: number;
  created_at: string | null;
}

interface StorageHealth {
  provider: string;
  write: string | null;
  read: string | null;
  delete: string | null;
}

function Stat({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="p-4 flex items-start gap-3">
        <div className="h-10 w-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted">{label}</p>
          <p className="text-2xl font-semibold text-foreground leading-tight">{value}</p>
          {hint && <p className="text-[11px] text-subtle mt-0.5">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

export function AdminPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<StorageHealth | null>(null);
  const [checking, setChecking] = useState(false);
  const [quotaEdit, setQuotaEdit] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, list] = await Promise.all([
        apiRequest<Overview>("/admin/overview"),
        apiRequest<AdminUser[]>(`/admin/users?q=${encodeURIComponent(query.trim())}`),
      ]);
      setOverview(ov);
      setUsers(list);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load admin data.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    if (user?.role !== "admin") return;
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load, user?.role]);

  if (user && user.role !== "admin") return <Navigate to="/dashboard" replace />;

  const patchUser = async (id: string, body: Record<string, unknown>, okMsg: string) => {
    try {
      await apiRequest(`/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      toast.success(okMsg);
      void load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Update failed.");
    }
  };

  const revokeSessions = async (id: string) => {
    try {
      await apiRequest(`/admin/users/${id}/revoke-sessions`, { method: "POST" });
      toast.success("All sessions signed out.");
      void load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revoke sessions.");
    }
  };

  const runHealth = async () => {
    setChecking(true);
    try {
      setHealth(await apiRequest<StorageHealth>("/admin/storage-health"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Storage check failed.");
    } finally {
      setChecking(false);
    }
  };

  const saveQuota = (u: AdminUser) => {
    const gb = Number(quotaEdit[u.id]);
    if (!Number.isFinite(gb) || gb <= 0) {
      toast.error("Enter a quota in GB greater than 0.");
      return;
    }
    void patchUser(u.id, { storage_quota_bytes: Math.round(gb * 1024 ** 3) }, "Quota updated.");
    setQuotaEdit((p) => {
      const n = { ...p };
      delete n[u.id];
      return n;
    });
  };

  const usedPct =
    overview && overview.total_storage_quota_bytes > 0
      ? Math.min(100, Math.round((overview.total_storage_used_bytes / overview.total_storage_quota_bytes) * 100))
      : 0;

  const statusCell = (v: string | null) =>
    v === null ? <span className="text-subtle">—</span> : v === "ok" ? (
      <Badge variant="success">OK</Badge>
    ) : (
      <span className="text-danger text-xs break-all">{v}</span>
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-3xl font-semibold text-foreground">Administration</h2>
            <Badge variant="default" className="gap-1">
              <ShieldCheck className="h-3 w-3" /> Admin
            </Badge>
          </div>
          <p className="text-sm text-muted mt-0.5">
            Platform statistics and account management. Private content, notes and vault data are never shown here.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat icon={<Users className="h-5 w-5" />} label="Users" value={String(overview.total_users)} hint={`${overview.active_users} active · ${overview.admin_users} admin`} />
          <Stat icon={<Activity className="h-5 w-5" />} label="Active sessions" value={String(overview.active_sessions)} />
          <Stat icon={<ImageIcon className="h-5 w-5" />} label="Photos / Videos" value={`${overview.total_photos} / ${overview.total_videos}`} hint={`${overview.total_albums} albums`} />
          <Stat
            icon={<HardDrive className="h-5 w-5" />}
            label="Storage used"
            value={formatBytes(overview.total_storage_used_bytes)}
            hint={`${usedPct}% of ${formatBytes(overview.total_storage_quota_bytes)} allocated`}
          />
        </div>
      )}

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3">
          <div>
            <CardTitle className="text-xl">Cloud storage health</CardTitle>
            <CardDescription>Runs a write, read and delete test against the configured storage (Vercel Blob, S3, or local).</CardDescription>
          </div>
          <Button size="sm" onClick={() => void runHealth()} disabled={checking}>
            {checking ? "Testing…" : "Run test"}
          </Button>
        </CardHeader>
        {health && (
          <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div><p className="text-xs text-muted">Provider</p><p className="font-medium">{health.provider}</p></div>
            <div><p className="text-xs text-muted">Write</p>{statusCell(health.write)}</div>
            <div><p className="text-xs text-muted">Read</p>{statusCell(health.read)}</div>
            <div><p className="text-xs text-muted">Delete</p>{statusCell(health.delete)}</div>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="text-xl">Accounts</CardTitle>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by email…"
              className="sm:w-64 h-9"
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {users.length === 0 && !loading && <p className="text-sm text-muted py-4">No accounts found.</p>}
          {users.map((u) => {
            const isSelf = u.id === user?.id;
            const pct = u.storage_quota_bytes > 0 ? Math.min(100, (u.storage_used_bytes / u.storage_quota_bytes) * 100) : 0;
            return (
              <div key={u.id} className="rounded-xl border border-border p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">
                      {u.email} {isSelf && <span className="text-xs text-subtle font-normal">(you)</span>}
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      <Badge variant={u.role === "admin" ? "default" : "muted"}>{u.role}</Badge>
                      <Badge variant={u.is_active ? "success" : "danger"}>{u.is_active ? "Active" : "Deactivated"}</Badge>
                      {u.email_verified && <Badge variant="muted">Verified</Badge>}
                      {u.totp_enabled && <Badge variant="muted">2FA</Badge>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" disabled={isSelf} onClick={() => void patchUser(u.id, { role: u.role === "admin" ? "user" : "admin" }, "Role updated.")}>
                      {u.role === "admin" ? "Remove admin" : "Make admin"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void revokeSessions(u.id)}>
                      Sign out everywhere
                    </Button>
                    <Button
                      size="sm"
                      variant={u.is_active ? "danger" : "secondary"}
                      disabled={isSelf}
                      onClick={() => void patchUser(u.id, { is_active: !u.is_active }, u.is_active ? "Account deactivated." : "Account reactivated.")}
                    >
                      {u.is_active ? "Deactivate" : "Reactivate"}
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted">
                  <span>{u.media_count} media items</span>
                  <span>Joined {u.created_at ? new Date(u.created_at).toLocaleDateString() : "—"}</span>
                  <div className="flex items-center gap-2 min-w-[220px]">
                    <div className="h-1.5 flex-1 rounded-full bg-surface-muted overflow-hidden">
                      <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
                    </div>
                    <span>{formatBytes(u.storage_used_bytes)} / {formatBytes(u.storage_quota_bytes)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      placeholder="Quota GB"
                      value={quotaEdit[u.id] ?? ""}
                      onChange={(e) => setQuotaEdit((p) => ({ ...p, [u.id]: e.target.value }))}
                      className="h-8 w-24 text-xs"
                    />
                    <Button size="sm" variant="outline" disabled={!quotaEdit[u.id]} onClick={() => saveQuota(u)}>
                      Set quota
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
