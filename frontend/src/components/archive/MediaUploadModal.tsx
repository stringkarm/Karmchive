import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { put } from "@vercel/blob/client";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Images,
  Loader2,
  RefreshCw,
  Video,
  X,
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
import { apiRequest, ApiError, uploadWithProgress } from "@/lib/api";
import type { MediaItem } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

const ALLOWED_EXTS = [
  ".jpg",
  ".jpeg",
  ".jfif",
  ".png",
  ".webp",
  ".heic",
  ".heif",
  ".gif",
  ".mp4",
  ".mov",
  ".m4v",
  ".webm",
  ".3gp",
];

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "video/webm",
  "video/3gpp",
]);

const VIDEO_EXTS = new Set([".mp4", ".mov", ".m4v", ".webm", ".3gp"]);
const CONCURRENCY = 2;

interface DirectInitResponse {
  mode: "vercel_blob" | "proxy";
  media_id?: string | null;
  storage_key?: string | null;
  pathname?: string | null;
  mime_type?: string | null;
  upload_grant_token?: string | null;
}

interface QueuedFile {
  id: string;
  file: File;
  isVideo: boolean;
  status: "queued" | "uploading" | "done" | "error" | "cancelled";
  progress: number;
  error?: string;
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
    }, 3500);

    video.onloadeddata = () => {
      video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    };
    video.onseeked = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(video.videoWidth || 480, 720);
        canvas.height = Math.min(video.videoHeight || 270, 720);
        if (video.videoWidth && video.videoHeight) {
          const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        }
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
          0.78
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

function isSupportedMediaFile(file: File): { ok: boolean; isVideo: boolean } {
  const lower = file.name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  const extOk = ALLOWED_EXTS.includes(ext);
  const mimeOk = ALLOWED_MIME_TYPES.has(mime);
  if (!extOk && !mimeOk) return { ok: false, isVideo: false };
  const isVideo = VIDEO_EXTS.has(ext) || mime.startsWith("video/");
  return { ok: true, isVideo };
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
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraPhotoRef = useRef<HTMLInputElement>(null);
  const cameraVideoRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [activeCount, setActiveCount] = useState(0);

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const queueRef = useRef<QueuedFile[]>([]);
  const runningWorkersRef = useRef(0);
  const batchUploadedRef = useRef<MediaItem[]>([]);
  const albumIdRef = useRef(defaultAlbumId);
  const takenDateRef = useRef(defaultTakenDate);
  const onUploadedRef = useRef(onUploaded);

  useEffect(() => {
    albumIdRef.current = defaultAlbumId;
    takenDateRef.current = defaultTakenDate;
    onUploadedRef.current = onUploaded;
  }, [defaultAlbumId, defaultTakenDate, onUploaded]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const updateItem = useCallback((id: string, patch: Partial<QueuedFile>) => {
    setQueue((prev) => {
      const next = prev.map((q) => (q.id === id ? { ...q, ...patch } : q));
      queueRef.current = next;
      return next;
    });
  }, []);

  const uploadSingleFile = useCallback(
    async (item: QueuedFile): Promise<MediaItem> => {
      const controller = new AbortController();
      controllersRef.current.set(item.id, controller);

      const albumId = albumIdRef.current;
      const takenDate = takenDateRef.current;
      const takenAtIso = takenDate ? `${takenDate}T12:00:00Z` : undefined;

      try {
        const init = await apiRequest<DirectInitResponse>("/media/direct/init", {
          method: "POST",
          body: JSON.stringify({
            filename: item.file.name,
            mime_type: item.file.type || null,
            file_size_bytes: item.file.size,
            album_id: albumId || null,
          }),
          signal: controller.signal,
        });

        if (
          init.mode === "vercel_blob" &&
          init.media_id &&
          init.storage_key &&
          init.pathname &&
          init.upload_grant_token
        ) {
          // 1. Fetch a short-lived private Blob client token from the uploader service.
          const tokenResp = await fetch("/api/v1/media/direct/token", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ upload_grant_token: init.upload_grant_token }),
            signal: controller.signal,
          });
          if (!tokenResp.ok) {
            let msg = `Could not authorize upload (${tokenResp.status})`;
            try {
              const errJson = await tokenResp.json();
              if (typeof errJson?.detail === "string") msg = errJson.detail;
            } catch {
              // ignore
            }
            throw new ApiError(msg, tokenResp.status);
          }
          const { clientToken } = (await tokenResp.json()) as { clientToken: string };

          // 2. Upload straight from the phone/browser to private Vercel Blob (no 4.5 MB cap!).
          await put(init.pathname, item.file, {
            access: "private",
            token: clientToken,
            contentType: init.mime_type || item.file.type || undefined,
            multipart: item.file.size > 4 * 1024 * 1024,
            abortSignal: controller.signal,
            onUploadProgress: ({ percentage }) => {
              const scaled = Math.min(92, Math.max(2, Math.round(percentage * 0.92)));
              updateItem(item.id, { progress: scaled });
            },
          });

          // 3. For videos, capture a small poster frame for instant grid previews.
          const completeFd = new FormData();
          completeFd.append("media_id", init.media_id);
          completeFd.append("storage_key", init.storage_key);
          completeFd.append("original_filename", item.file.name);
          if (init.mime_type || item.file.type) {
            completeFd.append("mime_type", init.mime_type || item.file.type);
          }
          if (albumId) completeFd.append("album_id", albumId);
          if (takenAtIso) completeFd.append("taken_at", takenAtIso);

          if (item.isVideo) {
            const posterBlob = await captureVideoPoster(item.file);
            if (posterBlob) completeFd.append("poster", posterBlob, "poster.jpg");
          }

          updateItem(item.id, { progress: 96 });
          return await apiRequest<MediaItem>("/media/direct/complete", {
            method: "POST",
            body: completeFd,
            signal: controller.signal,
          });
        }

        // Local dev / S3 proxy fallback
        const fd = new FormData();
        fd.append("file", item.file);
        if (albumId) fd.append("album_id", albumId);
        if (takenAtIso) fd.append("taken_at", takenAtIso);

        if (item.isVideo) {
          const posterBlob = await captureVideoPoster(item.file);
          if (posterBlob) fd.append("poster", posterBlob, "poster.jpg");
        }

        return await uploadWithProgress<MediaItem>("/media/upload", fd, {
          signal: controller.signal,
          onProgress: (percent) => {
            updateItem(item.id, { progress: percent });
          },
        });
      } finally {
        controllersRef.current.delete(item.id);
      }
    },
    [updateItem]
  );

  const pumpQueue = useCallback(() => {
    const startWorker = async () => {
      runningWorkersRef.current += 1;
      setActiveCount(runningWorkersRef.current);

      try {
        while (true) {
          const nextItem = queueRef.current.find(
            (q) => q.status === "queued" && !cancelledIdsRef.current.has(q.id)
          );
          if (!nextItem) break;

          updateItem(nextItem.id, { status: "uploading", progress: 1, error: undefined });
          try {
            const saved = await uploadSingleFile(nextItem);
            if (cancelledIdsRef.current.has(nextItem.id)) continue;
            updateItem(nextItem.id, { status: "done", progress: 100 });
            batchUploadedRef.current.push(saved);
          } catch (err) {
            if (
              cancelledIdsRef.current.has(nextItem.id) ||
              (err instanceof DOMException && err.name === "AbortError")
            ) {
              updateItem(nextItem.id, { status: "cancelled", progress: 0 });
            } else {
              const msg =
                err instanceof ApiError
                  ? err.message
                  : err instanceof Error
                    ? err.message
                    : "Upload failed.";
              updateItem(nextItem.id, { status: "error", error: msg });
            }
          }
        }
      } finally {
        runningWorkersRef.current -= 1;
        setActiveCount(runningWorkersRef.current);

        if (runningWorkersRef.current === 0 && batchUploadedRef.current.length > 0) {
          const doneBatch = [...batchUploadedRef.current];
          batchUploadedRef.current = [];
          toast.success(
            doneBatch.length === 1
              ? "1 memory added to KARMCHIVE."
              : `${doneBatch.length} memories added to KARMCHIVE.`
          );
          onUploadedRef.current(doneBatch);
        }
      }
    };

    while (runningWorkersRef.current < CONCURRENCY) {
      const hasQueued = queueRef.current.some(
        (q) => q.status === "queued" && !cancelledIdsRef.current.has(q.id)
      );
      if (!hasQueued) break;
      void startWorker();
    }
  }, [updateItem, uploadSingleFile]);

  const enqueueAndStart = useCallback(
    (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const additions: QueuedFile[] = [];
      let skipped = 0;

      for (const file of incoming) {
        const check = isSupportedMediaFile(file);
        if (!check.ok) {
          skipped += 1;
          continue;
        }
        additions.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          file,
          isVideo: check.isVideo,
          status: "queued",
          progress: 0,
        });
      }

      if (skipped > 0) {
        toast.error(`Skipped ${skipped} unsupported file(s).`);
      }
      if (additions.length === 0) return;

      const nextQueue = [...queueRef.current, ...additions];
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      pumpQueue();
    },
    [pumpQueue]
  );

  const retryFailed = () => {
    const nextQueue = queueRef.current.map((q) => {
      if (q.status === "error" || q.status === "cancelled") {
        cancelledIdsRef.current.delete(q.id);
        return { ...q, status: "queued" as const, progress: 0, error: undefined };
      }
      return q;
    });
    queueRef.current = nextQueue;
    setQueue(nextQueue);
    pumpQueue();
  };

  const cancelItem = (id: string) => {
    cancelledIdsRef.current.add(id);
    const controller = controllersRef.current.get(id);
    if (controller) controller.abort();
    updateItem(id, { status: "cancelled", progress: 0 });
  };

  const removeItem = (id: string) => {
    cancelItem(id);
    const nextQueue = queueRef.current.filter((q) => q.id !== id);
    queueRef.current = nextQueue;
    setQueue(nextQueue);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      enqueueAndStart(e.dataTransfer.files);
    }
  };

  const uploading = activeCount > 0;
  const doneCount = queue.filter((q) => q.status === "done").length;
  const errorCount = queue.filter((q) => q.status === "error" || q.status === "cancelled").length;
  const totalCount = queue.length;
  const overallPercent =
    totalCount === 0
      ? 0
      : Math.round(
          queue.reduce((acc, q) => acc + (q.status === "done" ? 100 : q.progress), 0) / totalCount
        );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !uploading) {
      cancelledIdsRef.current.clear();
      queueRef.current = [];
      setQueue([]);
    }
    onOpenChange(nextOpen);
  };

  const galleryAccept =
    initialFilter === "photo"
      ? "image/*"
      : initialFilter === "video"
        ? "video/*"
        : "image/*,video/*";

  const showPhotoCamera = initialFilter !== "video";
  const showVideoCamera = initialFilter !== "photo";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add Memories</DialogTitle>
          <DialogDescription>
            Choose from your gallery or camera — photos &amp; videos attach automatically in
            original quality.
          </DialogDescription>
        </DialogHeader>

        {/* Hidden native mobile/desktop pickers */}
        <input
          ref={galleryInputRef}
          type="file"
          multiple
          accept={galleryAccept}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueAndStart(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={cameraPhotoRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueAndStart(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={cameraVideoRef}
          type="file"
          accept="video/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueAndStart(e.target.files);
            e.target.value = "";
          }}
        />

        {(defaultAlbumId || defaultTakenDate) && (
          <div className="mb-3 flex flex-wrap gap-2">
            {defaultAlbumId && (
              <span className="inline-flex items-center rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-muted">
                Saving to this album
              </span>
            )}
            {defaultTakenDate && (
              <span className="inline-flex items-center rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-muted">
                Date: {defaultTakenDate}
              </span>
            )}
          </div>
        )}

        {/* Direct Gallery / Camera Chooser (also supports desktop drag & drop) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={cn(
            "rounded-2xl border-2 border-dashed p-5 transition-colors space-y-3",
            dragActive ? "border-accent bg-accent-soft/60" : "border-border bg-surface-muted/35"
          )}
        >
          <Button
            type="button"
            size="lg"
            className="w-full h-14 text-base font-semibold gap-2.5 rounded-xl"
            onClick={() => galleryInputRef.current?.click()}
          >
            <Images className="h-5 w-5" />
            {initialFilter === "photo"
              ? "Open Photo Gallery"
              : initialFilter === "video"
                ? "Open Video Gallery"
                : "Choose Photos & Videos"}
          </Button>

          {(showPhotoCamera || showVideoCamera) && (
            <div
              className={cn(
                "grid gap-2.5",
                showPhotoCamera && showVideoCamera ? "grid-cols-2" : "grid-cols-1"
              )}
            >
              {showPhotoCamera && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 gap-2 rounded-xl bg-surface"
                  onClick={() => cameraPhotoRef.current?.click()}
                >
                  <Camera className="h-4.5 w-4.5" />
                  Take Photo
                </Button>
              )}
              {showVideoCamera && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 gap-2 rounded-xl bg-surface"
                  onClick={() => cameraVideoRef.current?.click()}
                >
                  <Video className="h-4.5 w-4.5" />
                  Record Video
                </Button>
              )}
            </div>
          )}

          <p className="text-center text-[11px] text-subtle">
            Select as many photos or videos as you want — JPG, PNG, HEIC, WEBP, GIF, MP4, MOV.
            Original quality preserved.
          </p>
        </div>

        {/* Live Automatic Upload Progress */}
        {totalCount > 0 && (
          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground flex items-center gap-1.5">
                  {uploading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                      Saving {doneCount} of {totalCount}…
                    </>
                  ) : errorCount > 0 ? (
                    <>
                      <AlertCircle className="h-3.5 w-3.5 text-warning" />
                      {doneCount} saved · {errorCount} failed
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                      All {doneCount} saved to KARMCHIVE
                    </>
                  )}
                </span>
                <span className="text-subtle tabular-nums">{overallPercent}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-surface-muted overflow-hidden">
                <div
                  className={cn(
                    "h-full transition-all duration-200",
                    !uploading && errorCount === 0 ? "bg-success" : "bg-accent"
                  )}
                  style={{ width: `${overallPercent}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {queue.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-muted/35 px-3 py-2"
                >
                  <div className="h-8 w-8 rounded-md bg-surface border border-border flex items-center justify-center shrink-0">
                    {item.isVideo ? (
                      <Film className="h-4 w-4 text-accent" />
                    ) : (
                      <ImageIcon className="h-4 w-4 text-accent" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-foreground truncate">{item.file.name}</p>
                      <span className="text-[11px] text-subtle shrink-0">
                        {formatBytes(item.file.size)}
                      </span>
                    </div>
                    {item.status === "queued" && (
                      <p className="text-[11px] text-subtle">Waiting…</p>
                    )}
                    {item.status === "uploading" && (
                      <div className="mt-1 h-1 w-full rounded-full bg-border overflow-hidden">
                        <div
                          className="h-full bg-accent transition-all duration-150"
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                    )}
                    {item.status === "done" && (
                      <p className="text-[11px] text-success flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        Added
                      </p>
                    )}
                    {item.status === "error" && (
                      <p className="text-[11px] text-danger flex items-center gap-1 truncate">
                        <AlertCircle className="h-3 w-3 shrink-0" />
                        <span className="truncate">{item.error}</span>
                      </p>
                    )}
                    {item.status === "cancelled" && (
                      <p className="text-[11px] text-warning">Cancelled</p>
                    )}
                  </div>
                  <div className="shrink-0">
                    {item.status === "uploading" || item.status === "queued" ? (
                      <button
                        type="button"
                        onClick={() => cancelItem(item.id)}
                        className="p-1.5 rounded text-muted hover:bg-surface hover:text-foreground cursor-pointer"
                        aria-label="Cancel upload"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : item.status === "error" || item.status === "cancelled" ? (
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="p-1.5 rounded text-muted hover:bg-surface hover:text-foreground cursor-pointer"
                        aria-label="Remove item"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          <div className="flex gap-2">
            {totalCount > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => galleryInputRef.current?.click()}
              >
                Add more
              </Button>
            )}
            {!uploading && errorCount > 0 && (
              <Button type="button" variant="outline" size="sm" onClick={retryFailed}>
                <RefreshCw className="h-3.5 w-3.5" />
                Retry failed
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant={uploading ? "outline" : "default"}
            onClick={() => handleOpenChange(false)}
            disabled={uploading}
          >
            {uploading ? "Uploading…" : totalCount > 0 ? "Done" : "Close"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
