import { useEffect, useRef, useState, type DragEvent } from "react";
import { AlertCircle, CheckCircle2, Film, Image as ImageIcon, Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { apiRequest, ApiError, uploadWithProgress } from "@/lib/api";
import type { Album, MediaItem } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

const ALLOWED_EXTS = [".jpg", ".jpeg", ".png", ".webp", ".heic", ".mp4", ".mov"];
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/quicktime",
]);
const VIDEO_EXTS = [".mp4", ".mov"];

interface QueuedFile {
  id: string;
  file: File;
  isVideo: boolean;
  previewUrl: string | null;
  status: "ready" | "uploading" | "done" | "error" | "cancelled";
  progress: number;
  error?: string;
  controller?: AbortController;
}

function captureVideoPoster(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      video.remove();
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, 4000);

    video.onloadeddata = () => {
      video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    };
    video.onseeked = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 480;
        canvas.height = video.videoHeight || 270;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          cleanup();
          resolve(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            cleanup();
            resolve(blob);
          },
          "image/jpeg",
          0.8
        );
      } catch {
        cleanup();
        resolve(null);
      }
    };
    video.onerror = () => {
      clearTimeout(timer);
      cleanup();
      resolve(null);
    };
  });
}

export function MediaUploadModal({
  open,
  onOpenChange,
  defaultAlbumId,
  defaultTakenDate,
  initialFilter,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultAlbumId?: string;
  defaultTakenDate?: string;
  initialFilter?: "photo" | "video" | null;
  onUploaded: (items: MediaItem[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [albumId, setAlbumId] = useState(defaultAlbumId || "");
  const [caption, setCaption] = useState("");
  const [tags, setTags] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [takenDate, setTakenDate] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (open) {
      setAlbumId(defaultAlbumId || "");
      setTakenDate(defaultTakenDate || "");
      void apiRequest<Album[]>("/albums")
        .then(setAlbums)
        .catch(() => setAlbums([]));
    }
  }, [open, defaultAlbumId, defaultTakenDate]);

  useEffect(() => {
    return () => {
      queue.forEach((q) => {
        if (q.previewUrl) URL.revokeObjectURL(q.previewUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    const additions: QueuedFile[] = [];

    for (const file of incoming) {
      const lower = file.name.toLowerCase();
      const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
      const mime = (file.type || "").toLowerCase();
      if (!ALLOWED_EXTS.includes(ext) && !ALLOWED_MIME_TYPES.has(mime)) {
        toast.error(`Skipped “${file.name}” — unsupported file type.`);
        continue;
      }
      const isVideo = VIDEO_EXTS.includes(ext) || mime.startsWith("video/");
      const isHeic = ext === ".heic" || mime === "image/heic" || mime === "image/heif";
      const previewUrl = !isVideo && !isHeic ? URL.createObjectURL(file) : null;
      additions.push({
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        isVideo,
        previewUrl,
        status: "ready",
        progress: 0,
      });
    }

    setQueue((prev) => [...prev, ...additions]);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const removeItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target?.controller) target.controller.abort();
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((q) => q.id !== id);
    });
  };

  const cancelItem = (id: string) => {
    setQueue((prev) =>
      prev.map((q) => {
        if (q.id === id && q.controller) {
          q.controller.abort();
          return { ...q, status: "cancelled", progress: 0 };
        }
        return q;
      })
    );
  };

  const startUpload = async () => {
    const pending = queue.filter((q) => q.status === "ready" || q.status === "error" || q.status === "cancelled");
    if (pending.length === 0) return;

    setUploading(true);
    const uploadedResults: MediaItem[] = [];

    for (const item of pending) {
      const controller = new AbortController();
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: "uploading", progress: 0, error: undefined, controller } : q))
      );

      try {
        const fd = new FormData();
        fd.append("file", item.file);
        if (albumId) fd.append("album_id", albumId);
        if (caption.trim()) fd.append("caption", caption.trim());
        if (tags.trim()) fd.append("tags", tags.trim());
        if (locationLabel.trim()) fd.append("location_label", locationLabel.trim());
        if (takenDate) fd.append("taken_at", `${takenDate}T12:00:00Z`);

        if (item.isVideo) {
          const posterBlob = await captureVideoPoster(item.file);
          if (posterBlob) fd.append("poster", posterBlob, "poster.jpg");
        }

        const result = await uploadWithProgress<MediaItem>("/media/upload", fd, {
          signal: controller.signal,
          onProgress: (percent) => {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, progress: percent } : q))
            );
          },
        });
        uploadedResults.push(result);
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: "done", progress: 100, controller: undefined } : q))
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: "cancelled", progress: 0, controller: undefined } : q))
          );
        } else {
          const msg = err instanceof ApiError ? err.message : "Upload failed.";
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: "error", error: msg, controller: undefined } : q))
          );
        }
      }
    }

    setUploading(false);
    if (uploadedResults.length > 0) {
      toast.success(`Uploaded ${uploadedResults.length} original memory item(s).`);
      onUploaded(uploadedResults);
    }
  };

  const resetAndClose = (nextOpen: boolean) => {
    if (!nextOpen && !uploading) {
      queue.forEach((q) => {
        if (q.previewUrl) URL.revokeObjectURL(q.previewUrl);
      });
      setQueue([]);
      setCaption("");
      setTags("");
      setLocationLabel("");
      setTakenDate("");
    }
    onOpenChange(nextOpen);
  };

  const acceptAttr =
    initialFilter === "photo"
      ? "image/*,.jpg,.jpeg,.png,.webp,.heic"
      : initialFilter === "video"
        ? "video/*,.mp4,.mov"
        : `image/*,video/*,${ALLOWED_EXTS.join(",")}`;

  const readyCount = queue.filter((q) => q.status === "ready" || q.status === "error" || q.status === "cancelled").length;

  return (
    <Dialog open={open} onOpenChange={resetAndClose}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Upload to KARMCHIVE</DialogTitle>
          <DialogDescription>
            Select or drop multiple photos &amp; videos at once — stored in exact original phone quality with zero compression (up to 50 MB per photo).
          </DialogDescription>
        </DialogHeader>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "rounded-xl border-2 border-dashed p-7 text-center transition-colors cursor-pointer",
            dragActive
              ? "border-accent bg-accent-soft/60"
              : "border-border bg-surface-muted/40 hover:border-accent/50"
          )}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={acceptAttr}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="mx-auto mb-3 h-11 w-11 rounded-full bg-accent-soft text-accent flex items-center justify-center">
            <Upload className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-foreground">
            Drag and drop photos or videos here, or click to browse
          </p>
          <p className="mt-1 text-xs text-subtle">
            Supports JPG, JPEG, PNG, WEBP, HEIC, MP4, MOV
          </p>
        </div>

        {/* Optional Metadata */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="up-album">Add to album (optional)</Label>
            <select
              id="up-album"
              value={albumId}
              onChange={(e) => setAlbumId(e.target.value)}
              className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
            >
              <option value="">No album (Archive only)</option>
              {albums.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title} ({a.category})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="up-date">Date taken (optional)</Label>
            <Input
              id="up-date"
              type="date"
              value={takenDate}
              onChange={(e) => setTakenDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="up-caption">Caption (optional)</Label>
            <Input
              id="up-caption"
              placeholder="A brief memory caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="up-tags">Tags (comma-separated)</Label>
            <Input
              id="up-tags"
              placeholder="family, summer, baguio"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="up-loc">Location (optional)</Label>
            <Input
              id="up-loc"
              placeholder="Where was this memory captured?"
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
            />
          </div>
        </div>

        {/* Queue */}
        {queue.length > 0 && (
          <div className="mt-4 space-y-2 max-h-56 overflow-y-auto pr-1">
            {queue.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface-muted/40 p-2.5"
              >
                <div className="h-12 w-12 rounded-md overflow-hidden bg-surface border border-border flex items-center justify-center shrink-0">
                  {item.previewUrl ? (
                    <img src={item.previewUrl} alt="" className="h-full w-full object-cover" />
                  ) : item.isVideo ? (
                    <Film className="h-5 w-5 text-accent" />
                  ) : (
                    <ImageIcon className="h-5 w-5 text-accent" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-foreground truncate">{item.file.name}</p>
                    <span className="text-[11px] text-subtle shrink-0">{formatBytes(item.file.size)}</span>
                  </div>
                  {item.status === "uploading" && (
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-border overflow-hidden">
                      <div
                        className="h-full bg-accent transition-all duration-150"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  )}
                  {item.status === "error" && (
                    <p className="mt-1 text-[11px] text-danger flex items-center gap-1">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      {item.error}
                    </p>
                  )}
                  {item.status === "cancelled" && (
                    <p className="mt-1 text-[11px] text-warning">Cancelled</p>
                  )}
                  {item.status === "done" && (
                    <p className="mt-1 text-[11px] text-success flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      Preserved safely
                    </p>
                  )}
                </div>
                <div className="shrink-0 flex items-center gap-1">
                  {item.status === "uploading" ? (
                    <Button size="sm" variant="ghost" onClick={() => cancelItem(item.id)}>
                      Cancel
                    </Button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="p-1.5 rounded hover:bg-surface text-muted hover:text-foreground cursor-pointer"
                      aria-label="Remove from queue"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          <p className="text-xs text-subtle">
            {queue.length} file(s) selected
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => resetAndClose(false)} disabled={uploading}>
              {queue.some((q) => q.status === "done") && readyCount === 0 ? "Done" : "Close"}
            </Button>
            <Button onClick={startUpload} disabled={uploading || readyCount === 0}>
              {uploading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Uploading…
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" />
                  Upload {readyCount > 0 ? `(${readyCount})` : ""}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
