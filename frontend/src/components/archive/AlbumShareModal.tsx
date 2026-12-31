import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Link2, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { AlbumSharingSettings, CollaboratorRole } from "@/lib/types";

interface AlbumShareModalProps {
  albumId: string;
  albumTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AlbumShareModal({ albumId, albumTitle, open, onOpenChange }: AlbumShareModalProps) {
  const [settings, setSettings] = useState<AlbumSharingSettings | null>(null);
  const [loading, setLoading] = useState(false);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<CollaboratorRole>("viewer");
  const [inviting, setInviting] = useState(false);

  // Share link form
  const [linkLabel, setLinkLabel] = useState("");
  const [linkDays, setLinkDays] = useState(14);
  const [allowDownload, setAllowDownload] = useState(false);
  const [creatingLink, setCreatingLink] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<AlbumSharingSettings>(`/sharing/albums/${albumId}`);
      setSettings(data);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load sharing settings.");
    } finally {
      setLoading(false);
    }
  }, [albumId]);

  useEffect(() => {
    if (open) void loadSettings();
  }, [open, loadSettings]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    try {
      await apiRequest(`/sharing/albums/${albumId}/collaborators`, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setInviteEmail("");
      toast.success("Invitation sent.");
      void loadSettings();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not send invitation.");
    } finally {
      setInviting(false);
    }
  };

  const handleToggleRole = async (collabId: string, currentRole: CollaboratorRole) => {
    const nextRole: CollaboratorRole = currentRole === "editor" ? "viewer" : "editor";
    try {
      await apiRequest(`/sharing/albums/${albumId}/collaborators/${collabId}`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      toast.success(`Updated collaborator to ${nextRole}.`);
      void loadSettings();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update role.");
    }
  };

  const handleRevokeCollab = async (collabId: string) => {
    try {
      await apiRequest(`/sharing/albums/${albumId}/collaborators/${collabId}`, { method: "DELETE" });
      toast.success("Collaborator removed.");
      void loadSettings();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revoke access.");
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingLink(true);
    try {
      await apiRequest(`/sharing/albums/${albumId}/links`, {
        method: "POST",
        body: JSON.stringify({
          label: linkLabel.trim() || undefined,
          expires_in_days: linkDays,
          allow_download: allowDownload,
        }),
      });
      setLinkLabel("");
      toast.success("Private share link created.");
      void loadSettings();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create share link.");
    } finally {
      setCreatingLink(false);
    }
  };

  const handleRevokeLink = async (linkId: string) => {
    try {
      await apiRequest(`/sharing/albums/${albumId}/links/${linkId}`, { method: "DELETE" });
      toast.success("Share link revoked.");
      void loadSettings();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revoke link.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Share “{albumTitle}”</DialogTitle>
          <DialogDescription>
            Invite trusted collaborators or create expiring private links for this album only.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-muted/60 p-3 text-xs text-muted">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <span>
              Everything else in your KARMCHIVE stays completely private. Sharing this album never
              exposes your other albums, photos, journals, documents, or Private Vault.
            </span>
          </div>

          {loading && !settings ? (
            <p className="py-4 text-center text-xs text-muted">Loading sharing settings…</p>
          ) : (
            <>
              {/* Collaborators */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Users className="h-4 w-4 text-accent" />
                  Trusted Collaborators
                </div>

                <form onSubmit={handleInvite} className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    type="email"
                    required
                    placeholder="friend@example.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    className="flex-1"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as CollaboratorRole)}
                    className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                  >
                    <option value="viewer">Viewer (read-only)</option>
                    <option value="editor">Editor (can add own media)</option>
                  </select>
                  <Button type="submit" disabled={inviting}>
                    <UserPlus className="h-4 w-4" />
                    Invite
                  </Button>
                </form>

                {settings && settings.collaborators.length > 0 ? (
                  <div className="space-y-2">
                    {settings.collaborators.map((c) => (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-surface-muted/35 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">
                            {c.invited_display_name || c.invited_email}
                          </div>
                          <div className="truncate text-muted">{c.invited_email}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={c.status === "accepted" ? "success" : "warning"}>
                            {c.status}
                          </Badge>
                          <button
                            type="button"
                            onClick={() => handleToggleRole(c.id, c.role)}
                            className="rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-medium capitalize hover:bg-surface-muted cursor-pointer"
                            title="Switch role"
                          >
                            {c.role}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevokeCollab(c.id)}
                            className="rounded-md p-1 text-danger hover:bg-danger-soft cursor-pointer"
                            aria-label="Revoke collaborator"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted">No collaborators invited yet.</p>
                )}
              </div>

              {/* Expiring Share Links */}
              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Link2 className="h-4 w-4 text-accent" />
                  Expiring Private Links
                </div>

                <form onSubmit={handleCreateLink} className="space-y-3 rounded-lg border border-border bg-surface-muted/35 p-3">
                  <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
                    <div className="space-y-1">
                      <Label htmlFor="link-label" className="text-xs">Label (optional)</Label>
                      <Input
                        id="link-label"
                        placeholder="e.g. Family reunion"
                        value={linkLabel}
                        onChange={(e) => setLinkLabel(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="link-days" className="text-xs">Expires (days)</Label>
                      <Input
                        id="link-days"
                        type="number"
                        min={1}
                        max={90}
                        value={linkDays}
                        onChange={(e) => setLinkDays(Math.max(1, Math.min(90, Number(e.target.value) || 14)))}
                        className="h-9"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-muted">
                      <Switch checked={allowDownload} onCheckedChange={setAllowDownload} />
                      <span>Allow downloads via this link</span>
                    </div>
                    <Button type="submit" size="sm" disabled={creatingLink}>
                      Create Link
                    </Button>
                  </div>
                </form>

                {settings && settings.links.length > 0 ? (
                  <div className="space-y-2">
                    {settings.links.map((link) => {
                      const fullUrl = `${window.location.origin}${link.share_url}`;
                      return (
                        <div
                          key={link.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-surface-muted/35 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-medium text-foreground">
                                {link.label || "Private Album Link"}
                              </span>
                              <Badge variant={link.is_active ? "success" : "muted"}>
                                {link.is_active ? "Active" : link.revoked_at ? "Revoked" : "Expired"}
                              </Badge>
                              {link.allow_download && <Badge variant="default">Downloads</Badge>}
                            </div>
                            <p className="text-[11px] text-muted">
                              {link.view_count} view{link.view_count === 1 ? "" : "s"} • Expires{" "}
                              {new Date(link.expires_at).toLocaleDateString()}
                            </p>
                          </div>
                          {link.is_active && (
                            <div className="flex items-center gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(fullUrl);
                                  toast.success("Share link copied.");
                                }}
                                aria-label="Copy link"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </Button>
                              <a
                                href={fullUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-muted"
                                aria-label="Open link"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-danger hover:bg-danger-soft"
                                onClick={() => handleRevokeLink(link.id)}
                                aria-label="Revoke link"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted">No share links created yet.</p>
                )}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
