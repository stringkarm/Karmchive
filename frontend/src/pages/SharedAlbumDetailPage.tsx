import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import {
  ArrowLeft,
  Calendar,
  Download,
  Film,
  ImagePlus,
  MapPin,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { apiRequest, ApiError } from "@/lib/api";
import type { MediaItem, MediaListResponse, SharedAlbumDetail, SharedAlbumMediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export function SharedAlbumDetailPage() {
  const { albumId } = useParams<{ albumId: string }>();
  const navigate = useNavigate();

  const [album, setAlbum] = useState<SharedAlbumDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewItem, setPreviewItem] = useState<SharedAlbumMediaItem | null>(null);

  // Add my media picker (editor only)
  const [pickerOpen, setPickerOpen] = useState(false);
  const [myMedia, setMyMedia] = useState<MediaItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadAlbum = useCallback(async () => {
    if (!albumId) return;
    setLoading(true);
    try {
      const data = await apiRequest<SharedAlbumDetail>(`/sharing/shared-albums/${albumId}`);
      setAlbum(data);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Shared album unavailable.");
      navigate("/albums?tab=shared");
    } finally {
      setLoading(false);
    }
  }, [albumId, navigate]);

  useEffect(() => {
    void loadAlbum();
  }, [loadAlbum]);

  const openPicker = async () => {
    setSelectedIds(new Set());
    setPickerOpen(true);
    try {
      const resp = await apiRequest<MediaListResponse>("/media?limit=200");
      const existing = new Set((album?.media || []).map((m) => m.id));
      setMyMedia(resp.items.filter((m) => !existing.has(m.id)));
    } catch {
      setMyMedia([]);
    }
  };

  const handleAddMedia = async () => {
    if (!album || selectedIds.size === 0) return;
    try {
      const updated = await apiRequest<SharedAlbumDetail>(`/sharing/shared-albums/${album.album_id}/media`, {
        method: "POST",
        body: JSON.stringify({ media_ids: Array.from(selectedIds) }),
      });
      setAlbum(updated);
      setPickerOpen(false);
      toast.success(`Added ${selectedIds.size} item(s) to shared album.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add media.");
    }
  };

  const handleRemoveOwn = async (mediaId: string) => {
    if (!album) return;
    try {
      await apiRequest(`/sharing/shared-albums/${album.album_id}/media/${mediaId}`, { method: "DELETE" });
      toast.success("Removed your item from the shared album.");
      void loadAlbum();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not remove item.");
    }
  };

  if (loading || !album) {
    return <div className="h-64 rounded-xl bg-surface-muted animate-pulse border border-border" />;
  }

  return (
    <div className="space-y-6">
      <Link to="/albums?tab=shared" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Shared with Me
      </Link>

      <div className="rounded-2xl card-surface p-6 flex flex-col md:flex-row justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{album.category}</Badge>
            <Badge variant={album.my_role === "editor" ? "success" : "muted"} className="capitalize">
              {album.my_role} access
            </Badge>
          </div>
          <h2 className="font-display text-4xl font-semibold text-foreground">{album.title}</h2>
          <p className="text-xs text-muted">Shared by {album.owner_display_name}</p>
          {album.description && <p className="text-sm text-muted leading-relaxed">{album.description}</p>}
          <div className="flex flex-wrap items-center gap-4 text-xs text-subtle pt-1">
            <span>{album.media_count} item(s)</span>
            {album.event_date && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" />
                {album.event_date}
              </span>
            )}
            {album.location_label && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                {album.location_label}
              </span>
            )}
          </div>
        </div>

        {album.my_role === "editor" && (
          <div className="shrink-0">
            <Button size="sm" onClick={openPicker}>
              <ImagePlus className="h-4 w-4" />
              Add my photos/videos
            </Button>
          </div>
        )}
      </div>

      {album.media.length === 0 ? (
        <EmptyState
          icon={<ImagePlus className="h-5 w-5" />}
          title="No photos or videos yet"
          description={
            album.my_role === "editor"
              ? "Add your own archived memories to collaborate on this album."
              : "The album owner has not added any items yet."
          }
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {album.media.map((m) => (
            <div
              key={m.id}
              className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-surface-muted"
            >
              <button
                type="button"
                onClick={() => setPreviewItem(m)}
                className="block h-full w-full cursor-pointer"
              >
                {m.thumbnail_url ? (
                  <img
                    src={m.thumbnail_url}
                    alt={m.caption || m.original_filename}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted">
                    <Film className="h-7 w-7" />
                  </div>
                )}
              </button>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent p-2.5 text-white">
                <p className="truncate text-xs font-medium">{m.caption || m.original_filename}</p>
                <p className="truncate text-[10px] text-white/75">By {m.contributor_display_name}</p>
              </div>
              {m.can_remove && (
                <button
                  type="button"
                  onClick={() => handleRemoveOwn(m.id)}
                  className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-white opacity-0 transition-opacity hover:bg-danger group-hover:opacity-100 cursor-pointer"
                  aria-label="Remove my contribution"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Preview Lightbox */}
      {previewItem && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-4">
          <button
            type="button"
            onClick={() => setPreviewItem(null)}
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20 cursor-pointer"
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="max-h-[90vh] max-w-4xl space-y-3 text-center text-white">
            {previewItem.media_type === "video" && previewItem.preview_url ? (
              <video src={previewItem.preview_url} controls className="max-h-[75vh] mx-auto rounded-lg" />
            ) : (
              <img
                src={previewItem.preview_url || previewItem.thumbnail_url || ""}
                alt={previewItem.caption || previewItem.original_filename}
                className="max-h-[75vh] mx-auto rounded-lg object-contain"
              />
            )}
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-white/80">
              <span className="font-medium text-white">{previewItem.caption || previewItem.original_filename}</span>
              <span>• By {previewItem.contributor_display_name}</span>
              {previewItem.download_url && (
                <a
                  href={previewItem.download_url}
                  className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 hover:bg-white/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add my media dialog */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add your memories</DialogTitle>
            <DialogDescription>
              Select photos or videos from your own archive to share into “{album.title}”.
            </DialogDescription>
          </DialogHeader>
          {myMedia.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No additional media items available to add.</p>
          ) : (
            <>
              <div className="grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                {myMedia.map((m) => {
                  const selected = selectedIds.has(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(m.id)) next.delete(m.id);
                          else next.add(m.id);
                          return next;
                        })
                      }
                      className={cn(
                        "relative aspect-square overflow-hidden rounded-lg border-2 cursor-pointer",
                        selected ? "border-accent ring-2 ring-accent/35" : "border-transparent"
                      )}
                    >
                      {m.thumbnail_url ? (
                        <img src={m.thumbnail_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-surface-muted text-muted">
                          <Film className="h-5 w-5" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <Button variant="outline" onClick={() => setPickerOpen(false)}>Cancel</Button>
                <Button disabled={selectedIds.size === 0} onClick={handleAddMedia}>
                  Add {selectedIds.size} item(s)
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
