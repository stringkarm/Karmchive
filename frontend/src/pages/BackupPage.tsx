import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertCircle,
  Archive,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Database,
  Download,
  FileJson,
  FileText,
  FolderHeart,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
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
import { Label } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type {
  Album,
  BackupExportType,
  BackupInspectResult,
  BackupJobItem,
  BackupOverview,
  BackupRestoreResult,
} from "@/lib/types";
import { formatBytes } from "@/lib/utils";

function statusBadge(status: BackupJobItem["status"]) {
  switch (status) {
    case "completed":
      return (
        <Badge variant="success">
          <CheckCircle2 className="h-3 w-3" />
          Ready
        </Badge>
      );
    case "processing":
      return (
        <Badge variant="warning">
          <Loader2 className="h-3 w-3 animate-spin" />
          Building
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="danger">
          <AlertCircle className="h-3 w-3" />
          Failed
        </Badge>
      );
    default:
      return (
        <Badge variant="muted">
          <Clock className="h-3 w-3" />
          Queued
        </Badge>
      );
  }
}

export function BackupPage() {
  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [jobs, setJobs] = useState<BackupJobItem[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);

  // Full archive options
  const [includeMedia, setIncludeMedia] = useState(true);
  const [includeDocuments, setIncludeDocuments] = useState(true);
  const [includeVaultCiphertext, setIncludeVaultCiphertext] = useState(false);
  const [includeTrash, setIncludeTrash] = useState(false);

  // Album export selector
  const [selectedAlbumId, setSelectedAlbumId] = useState("");

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<BackupJobItem | null>(null);

  // Inspect & Restore
  const fileRef = useRef<HTMLInputElement>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [inspectResult, setInspectResult] = useState<BackupInspectResult | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [ov, jobList, albumList] = await Promise.all([
        apiRequest<BackupOverview>("/backups/overview"),
        apiRequest<BackupJobItem[]>("/backups"),
        apiRequest<Album[]>("/albums"),
      ]);
      setOverview(ov);
      setJobs(jobList);
      setAlbums(albumList);
      setSelectedAlbumId((prev) => prev || albumList[0]?.id || "");
    } catch (err) {
      if (!silent) {
        toast.error(err instanceof ApiError ? err.message : "Could not load backup overview.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll every 2 seconds while any backup job is pending or processing
  useEffect(() => {
    const hasActive = jobs.some((j) => j.status === "pending" || j.status === "processing");
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void loadAll(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [jobs, loadAll]);

  const handleCreateExport = async (
    exportType: BackupExportType,
    extra: Record<string, unknown> = {}
  ) => {
    setBusyExport(exportType);
    try {
      const created = await apiRequest<BackupJobItem>("/backups", {
        method: "POST",
        body: JSON.stringify({
          export_type: exportType,
          include_media: includeMedia,
          include_documents: includeDocuments,
          include_vault_ciphertext: includeVaultCiphertext,
          include_trash: includeTrash,
          ...extra,
        }),
      });
      setJobs((prev) => [created, ...prev]);
      toast.success("Backup job queued. It will be ready to download shortly.");
      window.setTimeout(() => void loadAll(true), 600);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not start backup export.");
    } finally {
      setBusyExport(null);
    }
  };

  const handleReconcile = async () => {
    setReconciling(true);
    try {
      const updated = await apiRequest<BackupOverview>("/backups/reconcile-storage", {
        method: "POST",
      });
      setOverview(updated);
      toast.success("Storage usage recalculated from your persisted files.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not recalculate storage.");
    } finally {
      setReconciling(false);
    }
  };

  const handleDeleteJob = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/backups/${deleteTarget.id}`, { method: "DELETE" });
      setJobs((prev) => prev.filter((j) => j.id !== deleteTarget.id));
      toast.success("Backup export deleted.");
      void loadAll(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete backup export.");
    } finally {
      setDeleteTarget(null);
    }
  };

  const handleInspect = async () => {
    if (!restoreFile) return;
    setInspecting(true);
    setRestoreResult(null);
    try {
      const formData = new FormData();
      formData.append("file", restoreFile);
      const res = await apiRequest<BackupInspectResult>("/backups/inspect", {
        method: "POST",
        body: formData,
      });
      setInspectResult(res);
      if (res.valid) toast.success("Valid KARMCHIVE backup archive verified.");
      else toast.error("Archive is missing a valid KARMCHIVE manifest.");
    } catch (err) {
      setInspectResult(null);
      toast.error(err instanceof ApiError ? err.message : "Failed to inspect ZIP archive.");
    } finally {
      setInspecting(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreFile) return;
    setRestoring(true);
    try {
      const formData = new FormData();
      formData.append("file", restoreFile);
      const res = await apiRequest<BackupRestoreResult>("/backups/restore", {
        method: "POST",
        body: formData,
      });
      setRestoreResult(res);
      toast.success(
        `Restored ${res.restored_journals} journals, ${res.restored_events} events, ${res.restored_places} places, and ${res.restored_people} people.`
      );
      void loadAll(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Restore failed.");
    } finally {
      setRestoring(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="py-16 text-center text-sm text-muted">Loading Backup &amp; Export Center…</div>
    );
  }

  const st = overview?.storage;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-widest text-accent">
            <Archive className="h-3.5 w-3.5" />
            <span>Backup &amp; Export Center</span>
          </div>
          <h1 className="mt-1 font-display text-3xl font-semibold text-foreground sm:text-4xl">
            Keep your memories resilient
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Export untouched originals, journals, calendars, documents, or your entire KARMCHIVE archive
            as portable ZIP packages with SHA-256 verification and non-destructive restoration.
          </p>
        </div>
        <Button variant="outline" onClick={handleReconcile} disabled={reconciling}>
          <RefreshCw className={reconciling ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
          Recalculate Storage
        </Button>
      </div>

      {/* Storage & Backup Health Hero */}
      {overview && st && (
        <Card>
          <CardContent className="p-6 space-y-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={overview.s3_configured ? "success" : "warning"}>
                    {overview.s3_configured ? (
                      <Cloud className="h-3 w-3" />
                    ) : (
                      <HardDrive className="h-3 w-3" />
                    )}
                    {overview.s3_configured
                      ? "S3-Compatible Object Storage"
                      : "Local Filesystem Storage"}
                  </Badge>
                  <Badge variant="muted">
                    Trash retention: {overview.trash_retention_days} days
                  </Badge>
                </div>
                <p className="text-sm text-muted">
                  Last completed backup:{" "}
                  <strong className="text-foreground">
                    {overview.last_completed_backup_at
                      ? new Date(overview.last_completed_backup_at).toLocaleString()
                      : "None yet"}
                  </strong>
                  {" • "}
                  Active export ZIPs: <strong className="text-foreground">{overview.active_exports_count}</strong>
                </p>
              </div>
              <div className="text-left md:text-right">
                <div className="font-display text-2xl font-semibold text-foreground">
                  {formatBytes(st.used_bytes)}
                </div>
                <div className="text-xs text-muted">
                  of {formatBytes(st.quota_bytes)} used ({st.used_percentage.toFixed(1)}%)
                </div>
              </div>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${Math.max(st.used_bytes > 0 ? 1.5 : 0, st.used_percentage)}%` }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { label: "Photos", bytes: st.photos_bytes, count: overview.counts.photos },
                { label: "Videos", bytes: st.videos_bytes, count: overview.counts.videos },
                { label: "Thumbnails", bytes: st.thumbnails_bytes },
                { label: "Documents", bytes: st.documents_bytes, count: overview.counts.documents },
                { label: "Avatars", bytes: st.avatars_bytes },
                { label: "Trash", bytes: st.trash_bytes, count: overview.counts.trash },
                { label: "Export ZIPs", bytes: st.exports_bytes },
              ].map((cell) => (
                <div
                  key={cell.label}
                  className="rounded-lg border border-border/70 bg-surface-muted/40 px-3 py-2"
                >
                  <div className="text-[11px] text-muted">{cell.label}</div>
                  <div className="mt-0.5 text-sm font-semibold text-foreground">
                    {formatBytes(cell.bytes)}
                  </div>
                  {cell.count !== undefined && (
                    <div className="text-[10px] text-subtle">{cell.count} items</div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted">
              <span>
                {overview.s3_configured
                  ? "Configure bucket versioning and cross-region replication with your S3 provider for full redundancy."
                  : "Local disk storage is active. For production resilience against hardware failure, configure S3-compatible object storage (MinIO, AWS S3, Cloudflare R2, or Backblaze B2)."}
              </span>
              <Link to="/trash" className="font-medium text-accent hover:underline">
                Manage Trash ({overview.counts.trash || 0})
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Primary Complete Archive Export */}
      <Card className="border-accent/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Archive className="h-5 w-5 text-accent" />
            Complete Archive Backup (ZIP)
          </CardTitle>
          <CardDescription>
            Creates a portable archive with <code>manifest.json</code>, <code>RESTORE_INSTRUCTIONS.txt</code>,
            Markdown journals, RFC 5545 calendar (<code>.ics</code>), metadata JSON, and your selected files.
            Password hashes, TOTP secrets, recovery codes, and session tokens are never exported.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
              <div>
                <p className="text-sm font-medium">Include original photos &amp; videos</p>
                <p className="text-xs text-muted">Preserves untouched full-resolution originals.</p>
              </div>
              <Switch checked={includeMedia} onCheckedChange={setIncludeMedia} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
              <div>
                <p className="text-sm font-medium">Include personal documents</p>
                <p className="text-xs text-muted">Decrypted for you inside the private download.</p>
              </div>
              <Switch checked={includeDocuments} onCheckedChange={setIncludeDocuments} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
              <div>
                <p className="text-sm font-medium">Include Private Vault (ciphertext only)</p>
                <p className="text-xs text-muted">
                  Zero-knowledge AES-256-GCM blobs only — requires your passphrase or Recovery Key.
                </p>
              </div>
              <Switch
                checked={includeVaultCiphertext}
                onCheckedChange={setIncludeVaultCiphertext}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
              <div>
                <p className="text-sm font-medium">Include items in Trash</p>
                <p className="text-xs text-muted">Also exports soft-deleted media, journals, and docs.</p>
              </div>
              <Switch checked={includeTrash} onCheckedChange={setIncludeTrash} />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2 text-xs text-muted">
              <ShieldCheck className="h-4 w-4 text-accent" />
              <span>Locked Future Letters remain redacted until their unlock date arrives.</span>
            </div>
            <Button
              onClick={() => handleCreateExport("full_archive")}
              disabled={busyExport !== null}
            >
              {busyExport === "full_archive" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Archive className="h-4 w-4" />
              )}
              Create Complete Backup
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Targeted Exports */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <FolderHeart className="h-4 w-4 text-accent" />
              Single Album
            </CardTitle>
            <CardDescription>Download one collection with its original files.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <select
              value={selectedAlbumId}
              onChange={(e) => setSelectedAlbumId(e.target.value)}
              disabled={albums.length === 0}
              className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
            >
              {albums.length === 0 ? (
                <option value="">No albums yet</option>
              ) : (
                albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({a.media_count})
                  </option>
                ))
              )}
            </select>
            <Button
              variant="outline"
              className="w-full"
              disabled={!selectedAlbumId || busyExport !== null}
              onClick={() => handleCreateExport("album", { album_id: selectedAlbumId })}
            >
              Export Album ZIP
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <BookOpen className="h-4 w-4 text-accent" />
              Journal Entries
            </CardTitle>
            <CardDescription>Readable Markdown + structured JSON + attached media.</CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={busyExport !== null}
              onClick={() => handleCreateExport("journals")}
            >
              Export Journals ZIP
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="h-4 w-4 text-accent" />
              Memory Calendar
            </CardTitle>
            <CardDescription>Standard <code>.ics</code> (Google/Apple) + JSON backup.</CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={busyExport !== null}
              onClick={() => handleCreateExport("calendar")}
            >
              Export Calendar ZIP
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="h-4 w-4 text-accent" />
              Documents Archive
            </CardTitle>
            <CardDescription>Authorized files grouped by category + metadata index.</CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={busyExport !== null}
              onClick={() => handleCreateExport("documents")}
            >
              Export Documents ZIP
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileJson className="h-4 w-4 text-accent" />
              Metadata Only
            </CardTitle>
            <CardDescription>Fast lightweight JSON + <code>.ics</code> snapshot without binary files.</CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={busyExport !== null}
              onClick={() =>
                handleCreateExport("metadata", { include_media: false, include_documents: false })
              }
            >
              Export Metadata ZIP
            </Button>
          </CardContent>
        </Card>

        <Card className="bg-surface-muted/40">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="h-4 w-4 text-accent" />
              Disaster Recovery
            </CardTitle>
            <CardDescription>Best-practice 3-2-1 backup checklist.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs text-muted">
            <p>• Save downloaded ZIPs off-device (external drive or second cloud).</p>
            <p>• Keep your Private Vault Recovery Key offline.</p>
            <p>• Self-hosters: schedule <code>pg_dump</code> + S3 bucket replication.</p>
          </CardContent>
        </Card>
      </div>

      {/* Backup History */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-lg">Backup History ({jobs.length})</CardTitle>
            <CardDescription>Generated ZIP archives expire automatically after 7 days.</CardDescription>
          </div>
          <Button size="sm" variant="ghost" onClick={() => void loadAll(true)}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {jobs.length === 0 ? (
            <EmptyState
              icon={<Archive className="h-5 w-5" />}
              title="No exports yet"
              description="Run your first backup above to generate a downloadable ZIP archive with a SHA-256 checksum."
            />
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => (
                <div
                  key={job.id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-surface-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">{job.label}</span>
                      {statusBadge(job.status)}
                      <Badge variant="muted" className="capitalize">
                        {job.export_type.replace("_", " ")}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                      <span>Created {new Date(job.created_at).toLocaleString()}</span>
                      {job.file_size_bytes > 0 && <span>{formatBytes(job.file_size_bytes)}</span>}
                      {job.expires_at && job.status === "completed" && (
                        <span>Expires {new Date(job.expires_at).toLocaleDateString()}</span>
                      )}
                    </div>
                    {job.sha256_checksum && (
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-subtle">
                        <span className="truncate max-w-[260px] sm:max-w-md">
                          SHA-256: {job.sha256_checksum}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(job.sha256_checksum || "");
                            toast.success("SHA-256 checksum copied.");
                          }}
                          className="rounded p-0.5 hover:bg-surface-muted hover:text-foreground cursor-pointer"
                          aria-label="Copy SHA-256 checksum"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    {job.error_message && (
                      <p className="text-xs text-danger">{job.error_message}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {job.status === "completed" && job.download_url && (
                      <a
                        href={job.download_url}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-medium text-accent-fg hover:bg-accent-hover transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download ZIP
                      </a>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDeleteTarget(job)}
                      aria-label="Delete export"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Verify & Restore */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Upload className="h-5 w-5 text-accent" />
            Verify &amp; Restore from Backup ZIP
          </CardTitle>
          <CardDescription>
            Inspect a KARMCHIVE backup archive (up to 50 MB) to verify integrity, then non-destructively
            restore journals, calendar events, saved places, and people without creating duplicates.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="restore-zip">Select KARMCHIVE backup (.zip)</Label>
              <input
                ref={fileRef}
                id="restore-zip"
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => {
                  setRestoreFile(e.target.files?.[0] || null);
                  setInspectResult(null);
                  setRestoreResult(null);
                }}
                className="block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-accent-soft file:px-3 file:py-1 file:text-xs file:font-medium file:text-accent cursor-pointer"
              />
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={!restoreFile || inspecting}
                onClick={handleInspect}
              >
                {inspecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Inspect &amp; Verify
              </Button>
              <Button
                disabled={!restoreFile || restoring || (inspectResult !== null && !inspectResult.valid)}
                onClick={handleRestore}
              >
                {restoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                Restore Records
              </Button>
            </div>
          </div>

          {inspectResult && (
            <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={inspectResult.valid ? "success" : "danger"}>
                  {inspectResult.valid ? "Valid KARMCHIVE Backup" : "Invalid Archive"}
                </Badge>
                {inspectResult.format_version && (
                  <Badge variant="muted">v{inspectResult.format_version}</Badge>
                )}
                {inspectResult.export_type && (
                  <Badge variant="muted" className="capitalize">
                    {inspectResult.export_type.replace("_", " ")}
                  </Badge>
                )}
                <span className="text-muted">
                  {inspectResult.file_count} files • {formatBytes(inspectResult.total_uncompressed_bytes)} uncompressed
                </span>
              </div>
              <p className="font-mono text-[11px] text-subtle break-all">
                SHA-256: {inspectResult.sha256_checksum}
              </p>
              {inspectResult.valid && (
                <p className="text-foreground">
                  Restorable: <strong>{inspectResult.restorable_counts.journals || 0}</strong> journals,{" "}
                  <strong>{inspectResult.restorable_counts.events || 0}</strong> calendar events,{" "}
                  <strong>{inspectResult.restorable_counts.places || 0}</strong> places,{" "}
                  <strong>{inspectResult.restorable_counts.people || 0}</strong> people.
                </p>
              )}
              {inspectResult.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-warning space-y-0.5">
                  {inspectResult.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {restoreResult && (
            <div className="rounded-xl border border-success/30 bg-success-soft/60 p-4 text-xs text-foreground space-y-1">
              <p className="font-semibold text-success">Restore completed cleanly</p>
              <p>
                Added {restoreResult.restored_journals} journals, {restoreResult.restored_events} events,{" "}
                {restoreResult.restored_places} places, and {restoreResult.restored_people} people.
                Skipped {restoreResult.skipped_duplicates} duplicate records.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delete Export Dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete backup export?</DialogTitle>
            <DialogDescription>
              This removes the generated ZIP file “{deleteTarget?.label}” from storage. Your original
              memories, journals, photos, and documents are never affected.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDeleteJob}>
              Delete Export
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
