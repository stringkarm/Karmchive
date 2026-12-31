import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Film,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  MapPin,
  MoveHorizontal,
  Pencil,
  Play,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AlbumFormModal } from "@/components/archive/AlbumFormModal";
import { AlbumShareModal } from "@/components/archive/AlbumShareModal";
import { MediaUploadModal } from "@/components/archive/MediaUploadModal";
import { MediaViewerModal } from "@/components/archive/MediaViewerModal";
import { PendingUploadCard } from "@/components/archive/PendingUploadCard";
import { useUploadQueue } from "@/contexts/UploadQueueContext";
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
import type { AlbumDetail, MediaItem, MediaListResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

export function AlbumDetailPage() {
  const { albumId } = useParams<{ albumId: string }>();
  const navigate = useNavigate();

  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [allMedia, setAllMedia] = useState<MediaItem[]>([]);
  const [selectedToAdd, setSelectedToAdd] = useState<Set<string>>(new Set());

  const [reorderMode, setReorderMode] = useState(false);
  const [draftOrder, setDraftOrder] = useState<MediaItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [startSlideshow, setStartSlideshow] = useState(false);

  const {
    items: pendingUploads,
    retryUpload,
    dismissUpload,
    subscribeUploaded,
  } = useUploadQueue();
  const albumPending = pendingUploads.filter((p) => p.albumId === albumId);

  useEffect(() => {
    return subscribeUploaded(({ item, albumId: targetAlbumId, replaced }) => {
      if (replaced) {
        setAlbum((prev) =>
          prev ? { ...prev, media: prev.media.map((m) => (m.id === item.id ? item : m)) } : prev
        );
        setDraftOrder((prev) => prev.map((m) => (m.id === item.id ? item : m)));
        return;
      }
      if (targetAlbumId !== albumId) return;
      setAlbum((prev) => {
        if (!prev) return prev;
        if (prev.media.some((m) => m.id === item.id)) return prev;
        return {
          ...prev,
          media_count: prev.media_count + 1,
          media: [...prev.media, item],
        };
      });
      setDraftOrder((prev) => (prev.some((m) => m.id === item.id) ? prev : [...prev, item]));
    });
  }, [albumId, subscribeUploaded]);

  const loadAlbum = useCallback(async () => {
    if (!albumId) return;
    setLoading(true);
    try {
      const data = await apiRequest<AlbumDetail>(`/albums/${albumId}`);
      setAlbum(data);
      setDraftOrder(data.media);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Album not found.");
      navigate("/albums");
    } finally {
      setLoading(false);
    }
  }, [albumId, navigate]);

  useEffect(() => {
    void loadAlbum();
  }, [loadAlbum]);

  const openPicker = async () => {
    setSelectedToAdd(new Set());
    setPickerOpen(true);
    try {
      const resp = await apiRequest<MediaListResponse>("/media?limit=200");
      const existing = new Set((album?.media || []).map((m) => m.id));
      setAllMedia(resp.items.filter((m) => !existing.has(m.id)));
    } catch {
      setAllMedia([]);
    }
  };

  const addSelectedMedia = async () => {
    if (!album || selectedToAdd.size === 0) return;
    try {
      await apiRequest(`/albums/${album.id}/media`, {
        method: "POST",
        body: JSON.stringify({ media_ids: Array.from(selectedToAdd) }),
      });
      toast.success(`Added ${selectedToAdd.size} item(s) to album.`);
      setPickerOpen(false);
      void loadAlbum();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to add media.");
    }
  };

  const removeFromAlbum = async (mediaId: string) => {
    if (!album) return;
    try {
      await apiRequest(`/albums/${album.id}/media/${mediaId}`, { method: "DELETE" });
      toast.success("Removed from album (original kept safely in archive).");
      void loadAlbum();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to remove item.");
    }
  };

  const setAsCover = async (mediaId: string) => {
    if (!album) return;
    try {
      await apiRequest(`/albums/${album.id}`, {
        method: "PATCH",
        body: JSON.stringify({ cover_media_id: mediaId }),
      });
      toast.success("Album cover updated.");
      void loadAlbum();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to set cover.");
    }
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draftOrder.length) return;
    const copy = [...draftOrder];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setDraftOrder(copy);
  };

  const saveOrder = async () => {
    if (!album) return;
    try {
      const updated = await apiRequest<AlbumDetail>(`/albums/${album.id}/reorder`, {
        method: "PATCH",
        body: JSON.stringify({ media_ids: draftOrder.map((m) => m.id) }),
      });
      setAlbum(updated);
      setDraftOrder(updated.media);
      setReorderMode(false);
      toast.success("Album order saved.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save order.");
    }
  };

  const trashAlbum = async () => {
    if (!album) return;
    try {
      const resp = await apiRequest<{ message: string }>(`/albums/${album.id}`, { method: "DELETE" });
      toast.success(resp.message);
      navigate("/albums");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to delete album.");
    }
  };

  if (loading || !album) {
    return <div className="h-64 rounded-xl bg-surface-muted animate-pulse border border-border" />;
  }

  const displayList = reorderMode ? draftOrder : album.media;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/albums" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Albums
        </Link>
      </div>

      {/* Album Header */}
      <div className="rounded-2xl card-surface p-6 flex flex-col md:flex-row justify-between gap-6">
        <div className="space-y-2.5 max-w-2xl">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge>{album.category}</Badge>
            {album.is_favorite && (
              <Badge variant="danger">
                <Heart className="h-3 w-3 fill-current" />
                Favorite
              </Badge>
            )}
          </div>
          <h2 className="font-display text-4xl font-semibold text-foreground">{album.title}</h2>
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

        <div className="flex flex-wrap items-start gap-2 shrink-0">
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <Upload className="h-3.5 w-3.5" />
            Upload here
          </Button>
          <Button size="sm" variant="outline" onClick={openPicker}>
            <ImagePlus className="h-3.5 w-3.5" />
            Add existing
          </Button>
          {album.media.length > 1 && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setStartSlideshow(true);
                  setViewerIndex(0);
                }}
              >
                <Play className="h-3.5 w-3.5" />
                Slideshow
              </Button>
              {reorderMode ? (
                <Button size="sm" variant="secondary" onClick={saveOrder}>
                  Save order
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setReorderMode(true)}>
                  <MoveHorizontal className="h-3.5 w-3.5" />
                  Rearrange
                </Button>
              )}
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => setShareOpen(true)}>
            <Share2 className="h-3.5 w-3.5" />
            Share
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditOpen(true)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={trashAlbum}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Media Grid */}
      {displayList.length === 0 && albumPending.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" />}
          title="This album is empty"
          description="Upload new memories directly into this album or add photos and videos already in your archive."
          action={
            <div className="flex gap-2">
              <Button onClick={() => setUploadOpen(true)}>Upload here</Button>
              <Button variant="outline" onClick={openPicker}>Add existing</Button>
            </div>
          }
          className="py-14"
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {!reorderMode &&
            albumPending.map((p) => (
              <PendingUploadCard
                key={p.tempId}
                item={p}
                onRetry={retryUpload}
                onDismiss={dismissUpload}
              />
            ))}
          {displayList.map((item, idx) => (
            <div
              key={item.id}
              className="group relative aspect-square rounded-xl overflow-hidden border border-border bg-surface-muted"
            >
              <button
                type="button"
                onClick={() => {
                  if (!reorderMode) {
                    setStartSlideshow(false);
                    setViewerIndex(idx);
                  }
                }}
                className="w-full h-full block cursor-pointer"
              >
                {item.thumbnail_url ? (
                  <img
                    src={item.thumbnail_url}
                    alt={item.caption || item.original_filename}
                    className="w-full h-full object-cover"
                  />
                ) : item.media_type === "video" ? (
                  <video
                    src={`${item.original_url}#t=0.1`}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover bg-black pointer-events-none"
                  />
                ) : (
                  <img
                    src={item.preview_url || item.original_url}
                    alt={item.caption || item.original_filename}
                    className="w-full h-full object-cover"
                  />
                )}
              </button>

              {reorderMode ? (
                <div className="absolute inset-x-0 bottom-0 bg-black/70 p-1.5 flex items-center justify-center gap-2">
                  <button
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    className="p-1.5 rounded bg-white/15 text-white disabled:opacity-30 cursor-pointer"
                    aria-label="Move left"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="text-[11px] text-white/80 font-mono">{idx + 1}</span>
                  <button
                    disabled={idx === displayList.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    className="p-1.5 rounded bg-white/15 text-white disabled:opacity-30 cursor-pointer"
                    aria-label="Move right"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  {item.media_type === "photo" && (
                    <button
                      onClick={() => setAsCover(item.id)}
                      title="Set as album cover"
                      className="p-1.5 rounded-md bg-black/65 text-white hover:bg-accent cursor-pointer"
                    >
                      <Star className={cn("h-3.5 w-3.5", album.cover_media_id === item.id && "fill-current")} />
                    </button>
                  )}
                  <button
                    onClick={() => removeFromAlbum(item.id)}
                    title="Remove from album (keeps original)"
                    className="p-1.5 rounded-md bg-black/65 text-white hover:bg-danger cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <MediaUploadModal
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        defaultAlbumId={album.id}
        onUploaded={() => void loadAlbum()}
      />

      <AlbumFormModal
        open={editOpen}
        onOpenChange={setEditOpen}
        album={album}
        onSaved={() => void loadAlbum()}
      />
      <AlbumShareModal
        albumId={album.id}
        albumTitle={album.title}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />

      <MediaViewerModal
        items={album.media}
        currentIndex={viewerIndex}
        initialSlideshow={startSlideshow}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        onUpdated={() => void loadAlbum()}
        onTrashed={() => {
          setViewerIndex(null);
          void loadAlbum();
        }}
      />

      {/* Existing Media Picker */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add existing media</DialogTitle>
            <DialogDescription>Select photos or videos already in your archive.</DialogDescription>
          </DialogHeader>
          {allMedia.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">No additional media items available to add.</p>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[50vh] overflow-y-auto pr-1">
              {allMedia.map((m) => {
                const picked = selectedToAdd.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setSelectedToAdd((prev) => {
                        const next = new Set(prev);
                        if (next.has(m.id)) next.delete(m.id);
                        else next.add(m.id);
                        return next;
                      })
                    }
                    className={cn(
                      "aspect-square rounded-lg overflow-hidden border-2 cursor-pointer",
                      picked ? "border-accent ring-2 ring-accent/40" : "border-border"
                    )}
                  >
                    {m.thumbnail_url ? (
                      <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-surface-muted text-accent">
                        {m.media_type === "video" ? <Film className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPickerOpen(false)}>Cancel</Button>
            <Button onClick={addSelectedMedia} disabled={selectedToAdd.size === 0}>
              Add ({selectedToAdd.size})
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
