import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Info,
  Pause,
  Play,
  Share2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import { shareMediaItems } from "@/lib/shareMedia";
import type { MediaItem } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

interface Props {
  items: MediaItem[];
  currentIndex: number | null;
  initialSlideshow?: boolean;
  onClose: () => void;
  onIndexChange: (idx: number) => void;
  onUpdated: (item: MediaItem) => void;
  onTrashed: (id: string) => void;
}

export function MediaViewerModal({
  items,
  currentIndex,
  initialSlideshow = false,
  onClose,
  onIndexChange,
  onUpdated,
  onTrashed,
}: Props) {
  const [showInfo, setShowInfo] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [slideshow, setSlideshow] = useState(initialSlideshow);
  const [saving, setSaving] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const item = currentIndex !== null ? items[currentIndex] : null;

  const [caption, setCaption] = useState("");
  const [description, setDescription] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [takenDate, setTakenDate] = useState("");

  useEffect(() => {
    setSlideshow(initialSlideshow);
  }, [initialSlideshow, currentIndex === null]);

  useEffect(() => {
    if (item) {
      setCaption(item.caption || "");
      setDescription(item.description || "");
      setTagsText((item.tags || []).join(", "));
      setLocationLabel(item.location_label || "");
      setTakenDate(item.taken_at ? item.taken_at.slice(0, 10) : "");
      setZoomed(false);
    }
  }, [item]);

  useEffect(() => {
    if (currentIndex === null || !slideshow || items.length < 2) return;
    if (item?.media_type === "video") return;
    const timer = setInterval(() => {
      onIndexChange((currentIndex + 1) % items.length);
    }, 4000);
    return () => clearInterval(timer);
  }, [currentIndex, slideshow, items.length, item?.media_type, onIndexChange]);

  useEffect(() => {
    if (currentIndex === null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && items.length > 1) onIndexChange((currentIndex + 1) % items.length);
      if (e.key === "ArrowLeft" && items.length > 1) onIndexChange((currentIndex - 1 + items.length) % items.length);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [currentIndex, items.length, onClose, onIndexChange]);

  if (currentIndex === null || !item) return null;

  const toggleFavorite = async () => {
    try {
      const updated = await apiRequest<MediaItem>(`/media/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_favorite: !item.is_favorite }),
      });
      onUpdated(updated);
      toast.success(updated.is_favorite ? "Added to favorites." : "Removed from favorites.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to update favorite.");
    }
  };

  const saveMetadata = async () => {
    setSaving(true);
    try {
      const updated = await apiRequest<MediaItem>(`/media/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          caption: caption.trim() || null,
          description: description.trim() || null,
          tags: tagsText
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          location_label: locationLabel.trim() || null,
          taken_at: takenDate ? `${takenDate}T12:00:00Z` : null,
        }),
      });
      onUpdated(updated);
      toast.success("Memory details saved.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save details.");
    } finally {
      setSaving(false);
    }
  };

  const deleteItem = async (permanent: boolean) => {
    setDeleting(true);
    try {
      await apiRequest(`/media/${item.id}${permanent ? "?permanent=true" : ""}`, {
        method: "DELETE",
      });
      toast.success(permanent ? "Permanently deleted." : "Moved to Trash.");
      setDeleteDialogOpen(false);
      onTrashed(item.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete item.");
    } finally {
      setDeleting(false);
    }
  };

  const prev = () => onIndexChange((currentIndex - 1 + items.length) % items.length);
  const next = () => onIndexChange((currentIndex + 1) % items.length);

  return (
    <div className="fixed inset-0 z-50 bg-[#080808]/96 text-[#F5F5F5] flex flex-col">
      {/* Top Toolbar */}
      <div className="min-h-14 pt-[env(safe-area-inset-top)] px-4 border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{item.caption || item.original_filename}</p>
          <p className="text-[11px] text-white/55">
            {currentIndex + 1} / {items.length} · {formatBytes(item.file_size_bytes)}
            {item.width && item.height ? ` · ${item.width}×${item.height}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-1">
          {items.length > 1 && (
            <button
              onClick={() => setSlideshow((v) => !v)}
              className="p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              title={slideshow ? "Pause slideshow" : "Start slideshow"}
            >
              {slideshow ? <Pause className="h-4.5 w-4.5 text-white" /> : <Play className="h-4.5 w-4.5" />}
            </button>
          )}
          {item.media_type === "photo" && (
            <button
              onClick={() => setZoomed((z) => !z)}
              className="p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              title={zoomed ? "Zoom out" : "Zoom in"}
            >
              {zoomed ? <ZoomOut className="h-4.5 w-4.5" /> : <ZoomIn className="h-4.5 w-4.5" />}
            </button>
          )}
          <button
            onClick={toggleFavorite}
            className="p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            title="Favorite"
          >
            <Heart className={cn("h-4.5 w-4.5", item.is_favorite && "fill-[#E07A70] text-[#E07A70]")} />
          </button>
          <button
            onClick={() => void shareMediaItems([item])}
            className="p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            title="Share"
            aria-label="Share"
          >
            <Share2 className="h-4.5 w-4.5" />
          </button>
          <a
            href={item.download_url}
            download={item.original_filename}
            className="p-2 rounded-lg hover:bg-white/10 transition-colors"
            title="Download original"
          >
            <Download className="h-4.5 w-4.5" />
          </a>
          <button
            onClick={() => setShowInfo((s) => !s)}
            className={cn("p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer", showInfo && "bg-white/15")}
            title="Edit details"
          >
            <Info className="h-4.5 w-4.5" />
          </button>
          <button
            onClick={() => setDeleteDialogOpen(true)}
            className="p-2 rounded-lg hover:bg-red-500/20 text-white/80 hover:text-red-300 transition-colors cursor-pointer"
            title="Delete"
            aria-label="Delete"
          >
            <Trash2 className="h-4.5 w-4.5" />
          </button>
          <button
            onClick={onClose}
            className="ml-1 p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close viewer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <div className="flex-1 flex items-center justify-center p-4 sm:p-8 relative overflow-auto">
          {items.length > 1 && (
            <button
              onClick={prev}
              className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-10 h-10 w-10 rounded-full bg-black/45 hover:bg-black/70 flex items-center justify-center text-white transition-colors cursor-pointer"
              aria-label="Previous"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {item.media_type === "video" ? (
            <video
              key={item.id}
              src={item.original_url}
              controls
              playsInline
              preload="auto"
              poster={item.thumbnail_url || undefined}
              className="max-h-full max-w-full rounded-lg shadow-2xl bg-black"
            />
          ) : (
            <img
              key={item.id}
              src={
                item.mime_type === "image/heic"
                  ? item.preview_url || item.original_url
                  : item.original_url
              }
              alt={item.caption || item.original_filename}
              onClick={() => setZoomed((z) => !z)}
              className={cn(
                "rounded-lg shadow-2xl transition-transform duration-200 select-none cursor-zoom-in",
                zoomed ? "scale-150 cursor-zoom-out" : "max-h-full max-w-full object-contain"
              )}
            />
          )}

          {items.length > 1 && (
            <button
              onClick={next}
              className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-10 h-10 w-10 rounded-full bg-black/45 hover:bg-black/70 flex items-center justify-center text-white transition-colors cursor-pointer"
              aria-label="Next"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Metadata Drawer */}
        {showInfo && (
          <aside className="w-80 max-w-[90vw] border-l border-white/10 bg-[#1B1815] p-5 overflow-y-auto space-y-4 shrink-0">
            <h3 className="font-display text-xl font-semibold">Memory Details</h3>
            <div className="space-y-1.5">
              <Label className="text-white/80">Caption</Label>
              <Input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                className="bg-white/5 border-white/15 text-white placeholder:text-white/35"
                placeholder="Add a caption…"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-white/80">Description</Label>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="bg-white/5 border-white/15 text-white placeholder:text-white/35"
                placeholder="Tell the story behind this moment…"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-white/80">Date taken</Label>
              <Input
                type="date"
                value={takenDate}
                onChange={(e) => setTakenDate(e.target.value)}
                className="bg-white/5 border-white/15 text-white"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-white/80">Location</Label>
              <Input
                value={locationLabel}
                onChange={(e) => setLocationLabel(e.target.value)}
                className="bg-white/5 border-white/15 text-white placeholder:text-white/35"
                placeholder="City, place…"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-white/80">Tags (comma-separated)</Label>
              <Input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                className="bg-white/5 border-white/15 text-white placeholder:text-white/35"
                placeholder="travel, beach, friends"
              />
            </div>
            <Button onClick={saveMetadata} disabled={saving} className="w-full">
              {saving ? "Saving…" : "Save details"}
            </Button>
            <div className="pt-3 border-t border-white/10 text-[11px] text-white/50 space-y-1">
              <p>File: {item.original_filename}</p>
              <p>MIME: {item.mime_type}</p>
              <p>Original size: {formatBytes(item.file_size_bytes)}</p>
            </div>
          </aside>
        )}
      </div>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-xl">Delete this memory?</DialogTitle>
            <DialogDescription>
              Move <strong>{item.original_filename}</strong> to Trash (recoverable for 30 days) or
              delete it permanently right now.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button onClick={() => void deleteItem(false)} disabled={deleting}>
              Move to Trash (30 days)
            </Button>
            <Button
              variant="danger"
              onClick={() => void deleteItem(true)}
              disabled={deleting}
            >
              Delete Permanently
            </Button>
            <Button
              variant="ghost"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={deleting}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
