import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { put } from "@vercel/blob/client";
import { toast } from "sonner";
import { apiRequest, ApiError, uploadWithProgress } from "@/lib/api";
import type { MediaItem } from "@/lib/types";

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
const CONCURRENCY = 4;

interface DirectInitResponse {
  mode: "vercel_blob" | "proxy";
  media_id?: string | null;
  storage_key?: string | null;
  pathname?: string | null;
  mime_type?: string | null;
  upload_grant_token?: string | null;
}

export interface PendingUploadItem {
  tempId: string;
  file: File;
  isVideo: boolean;
  originalFilename: string;
  fileSizeBytes: number;
  previewUrl: string | null;
  albumId?: string;
  takenDate?: string;
  status: "uploading" | "error";
  progress: number;
  error?: string;
}

export interface UploadedEvent {
  item: MediaItem;
  albumId?: string;
  takenDate?: string;
}

type UploadedListener = (event: UploadedEvent) => void;

interface UploadQueueContextValue {
  items: PendingUploadItem[];
  activeCount: number;
  errorCount: number;
  sessionTotal: number;
  completedCount: number;
  enqueueFiles: (
    fileList: FileList | File[],
    options?: { albumId?: string; takenDate?: string }
  ) => number;
  retryUpload: (tempId: string) => void;
  retryAllFailed: () => void;
  dismissUpload: (tempId: string) => void;
  subscribeUploaded: (listener: UploadedListener) => () => void;
}

const UploadQueueContext = createContext<UploadQueueContextValue | null>(null);

function isSupportedMediaFile(file: File): { ok: boolean; isVideo: boolean } {
  const lower = file.name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_EXTS.includes(ext) && !ALLOWED_MIME_TYPES.has(mime)) {
    return { ok: false, isVideo: false };
  }
  const isVideo = VIDEO_EXTS.has(ext) || mime.startsWith("video/");
  return { ok: true, isVideo };
}

interface ThumbResult {
  blob: Blob;
  width: number;
  height: number;
  previewUrl: string;
}

async function createFastPhotoThumb(file: File): Promise<ThumbResult | null> {
  const lower = file.name.toLowerCase();
  const mime = (file.type || "").toLowerCase();
  if (lower.endsWith(".heic") || lower.endsWith(".heif") || mime === "image/heic" || mime === "image/heif") {
    return null;
  }

  let source: ImageBitmap | HTMLImageElement | null = null;
  let tempUrl: string | null = null;
  try {
    let origW = 0;
    let origH = 0;

    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      origW = bitmap.width;
      origH = bitmap.height;
    } else {
      tempUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = tempUrl!;
      });
      source = img;
      origW = img.naturalWidth;
      origH = img.naturalHeight;
    }

    if (!origW || !origH) return null;
    const scale = Math.min(1, 600 / Math.max(origW, origH));
    const tw = Math.max(1, Math.round(origW * scale));
    const th = Math.max(1, Math.round(origH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, tw, th);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82)
    );
    if (!blob) return null;
    return {
      blob,
      width: origW,
      height: origH,
      previewUrl: URL.createObjectURL(blob),
    };
  } catch {
    return null;
  } finally {
    if (source && "close" in source && typeof source.close === "function") {
      source.close();
    }
    if (tempUrl) URL.revokeObjectURL(tempUrl);
  }
}

function captureVideoPoster(file: File): Promise<{ blob: Blob; previewUrl: string } | null> {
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
        const vw = video.videoWidth || 480;
        const vh = video.videoHeight || 270;
        const scale = Math.min(1, 600 / Math.max(vw, vh));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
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
            if (!blob) {
              resolve(null);
              return;
            }
            resolve({ blob, previewUrl: URL.createObjectURL(blob) });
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

export function UploadQueueProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<PendingUploadItem[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [completedCount, setCompletedCount] = useState(0);

  const itemsRef = useRef<PendingUploadItem[]>([]);
  const startedIdsRef = useRef<Set<string>>(new Set());
  const runningWorkersRef = useRef(0);
  const batchCompletedRef = useRef(0);
  const listenersRef = useRef<Set<UploadedListener>>(new Set());

  const setItemsSynced = useCallback(
    (updater: (prev: PendingUploadItem[]) => PendingUploadItem[]) => {
      setItems((prev) => {
        const next = updater(prev);
        itemsRef.current = next;
        return next;
      });
    },
    []
  );

  const updateItem = useCallback(
    (tempId: string, patch: Partial<PendingUploadItem>) => {
      setItemsSynced((prev) =>
        prev.map((q) => (q.tempId === tempId ? { ...q, ...patch } : q))
      );
    },
    [setItemsSynced]
  );

  const notifyUploaded = useCallback((event: UploadedEvent) => {
    listenersRef.current.forEach((fn) => {
      try {
        fn(event);
      } catch {
        // isolate subscriber errors
      }
    });
  }, []);

  const uploadSingle = useCallback(
    async (entry: PendingUploadItem): Promise<MediaItem> => {
      const takenAtIso = entry.takenDate ? `${entry.takenDate}T12:00:00Z` : undefined;

      // Start generating tiny preview thumbnail immediately in parallel with init!
      const thumbPromise = entry.isVideo
        ? captureVideoPoster(entry.file).then((res) =>
            res ? { blob: res.blob, previewUrl: res.previewUrl, width: undefined, height: undefined } : null
          )
        : createFastPhotoThumb(entry.file);

      // Update card preview as soon as tiny JPEG thumbnail is ready (typically <80ms)
      void thumbPromise.then((res) => {
        if (res?.previewUrl && itemsRef.current.some((q) => q.tempId === entry.tempId)) {
          updateItem(entry.tempId, { previewUrl: res.previewUrl });
        }
      });

      const init = await apiRequest<DirectInitResponse>("/media/direct/init", {
        method: "POST",
        body: JSON.stringify({
          filename: entry.originalFilename,
          mime_type: entry.file.type || null,
          file_size_bytes: entry.fileSizeBytes,
          album_id: entry.albumId || null,
        }),
      });

      if (
        init.mode === "vercel_blob" &&
        init.media_id &&
        init.storage_key &&
        init.pathname &&
        init.upload_grant_token
      ) {
        const tokenResp = await fetch("/api/v1/media/direct/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ upload_grant_token: init.upload_grant_token }),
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

        const [, thumb] = await Promise.all([
          put(init.pathname, entry.file, {
            access: "private",
            token: clientToken,
            contentType: init.mime_type || entry.file.type || undefined,
            multipart: entry.fileSizeBytes > 4 * 1024 * 1024,
            onUploadProgress: ({ percentage }) => {
              const scaled = Math.min(92, Math.max(4, Math.round(percentage * 0.92)));
              updateItem(entry.tempId, { progress: scaled });
            },
          }),
          thumbPromise,
        ]);

        const fd = new FormData();
        fd.append("media_id", init.media_id);
        fd.append("storage_key", init.storage_key);
        fd.append("original_filename", entry.originalFilename);
        if (init.mime_type || entry.file.type) {
          fd.append("mime_type", init.mime_type || entry.file.type);
        }
        if (entry.albumId) fd.append("album_id", entry.albumId);
        if (takenAtIso) fd.append("taken_at", takenAtIso);
        if (thumb?.width) fd.append("width", String(thumb.width));
        if (thumb?.height) fd.append("height", String(thumb.height));
        if (thumb?.blob) fd.append("poster", thumb.blob, "thumb.jpg");

        updateItem(entry.tempId, { progress: 96 });
        return await apiRequest<MediaItem>("/media/direct/complete", {
          method: "POST",
          body: fd,
        });
      }

      // Local dev / S3 proxy fallback
      const fd = new FormData();
      fd.append("file", entry.file);
      if (entry.albumId) fd.append("album_id", entry.albumId);
      if (takenAtIso) fd.append("taken_at", takenAtIso);
      if (entry.isVideo) {
        const thumb = await thumbPromise;
        if (thumb?.blob) fd.append("poster", thumb.blob, "poster.jpg");
      }

      return await uploadWithProgress<MediaItem>("/media/upload", fd, {
        onProgress: (percent) => {
          updateItem(entry.tempId, { progress: Math.max(4, percent) });
        },
      });
    },
    [updateItem]
  );

  const pumpWorkers = useCallback(() => {
    const startWorker = async () => {
      runningWorkersRef.current += 1;
      try {
        while (true) {
          const next = itemsRef.current.find(
            (q) => q.status === "uploading" && !startedIdsRef.current.has(q.tempId)
          );
          if (!next) break;
          startedIdsRef.current.add(next.tempId);

          try {
            const saved = await uploadSingle(next);
            // Notify subscribers first so the real item appears right as the pending card clears!
            notifyUploaded({
              item: saved,
              albumId: next.albumId,
              takenDate: next.takenDate,
            });
            setItemsSynced((prev) => {
              const target = prev.find((q) => q.tempId === next.tempId);
              if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
              return prev.filter((q) => q.tempId !== next.tempId);
            });
            startedIdsRef.current.delete(next.tempId);
            batchCompletedRef.current += 1;
            setCompletedCount((c) => c + 1);
          } catch (err) {
            startedIdsRef.current.delete(next.tempId);
            const msg =
              err instanceof ApiError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : "Upload failed.";
            updateItem(next.tempId, { status: "error", error: msg, progress: 0 });
          }
        }
      } finally {
        runningWorkersRef.current -= 1;
        if (runningWorkersRef.current === 0) {
          const hasMore = itemsRef.current.some((q) => q.status === "uploading");
          if (hasMore) {
            pumpWorkers();
          } else {
            const count = batchCompletedRef.current;
            batchCompletedRef.current = 0;
            const remainingErrors = itemsRef.current.some((q) => q.status === "error");
            if (count > 0 && !remainingErrors) {
              toast.success(
                count === 1 ? "Added 1 memory to KARMCHIVE." : `Added ${count} memories to KARMCHIVE.`
              );
              setSessionTotal(0);
              setCompletedCount(0);
            }
          }
        }
      }
    };

    while (runningWorkersRef.current < CONCURRENCY) {
      const hasWaiting = itemsRef.current.some(
        (q) => q.status === "uploading" && !startedIdsRef.current.has(q.tempId)
      );
      if (!hasWaiting) break;
      void startWorker();
    }
  }, [notifyUploaded, setItemsSynced, updateItem, uploadSingle]);

  const enqueueFiles = useCallback(
    (
      fileList: FileList | File[],
      options?: { albumId?: string; takenDate?: string }
    ): number => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return 0;

      const additions: PendingUploadItem[] = [];
      let skipped = 0;

      for (const file of incoming) {
        const check = isSupportedMediaFile(file);
        if (!check.ok) {
          skipped += 1;
          continue;
        }
        additions.push({
          tempId: `up-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          file,
          isVideo: check.isVideo,
          originalFilename: file.name || (check.isVideo ? "video.mp4" : "photo.jpg"),
          fileSizeBytes: file.size,
          previewUrl: null,
          albumId: options?.albumId,
          takenDate: options?.takenDate,
          status: "uploading",
          progress: 2,
        });
      }

      if (skipped > 0) {
        toast.error(`Skipped ${skipped} unsupported file(s).`);
      }
      if (additions.length === 0) return 0;

      setItemsSynced((prev) => [...additions, ...prev]);
      setSessionTotal((t) => t + additions.length);
      pumpWorkers();
      return additions.length;
    },
    [pumpWorkers, setItemsSynced]
  );

  const retryUpload = useCallback(
    (tempId: string) => {
      startedIdsRef.current.delete(tempId);
      updateItem(tempId, { status: "uploading", error: undefined, progress: 2 });
      pumpWorkers();
    },
    [pumpWorkers, updateItem]
  );

  const retryAllFailed = useCallback(() => {
    setItemsSynced((prev) =>
      prev.map((q) => {
        if (q.status === "error") {
          startedIdsRef.current.delete(q.tempId);
          return { ...q, status: "uploading" as const, error: undefined, progress: 2 };
        }
        return q;
      })
    );
    pumpWorkers();
  }, [pumpWorkers, setItemsSynced]);

  const dismissUpload = useCallback(
    (tempId: string) => {
      startedIdsRef.current.delete(tempId);
      setItemsSynced((prev) => {
        const target = prev.find((q) => q.tempId === tempId);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        return prev.filter((q) => q.tempId !== tempId);
      });
    },
    [setItemsSynced]
  );

  const subscribeUploaded = useCallback((listener: UploadedListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const activeCount = items.filter((q) => q.status === "uploading").length;
  const errorCount = items.filter((q) => q.status === "error").length;

  return (
    <UploadQueueContext.Provider
      value={{
        items,
        activeCount,
        errorCount,
        sessionTotal,
        completedCount,
        enqueueFiles,
        retryUpload,
        retryAllFailed,
        dismissUpload,
        subscribeUploaded,
      }}
    >
      {children}
    </UploadQueueContext.Provider>
  );
}

export function useUploadQueue() {
  const ctx = useContext(UploadQueueContext);
  if (!ctx) throw new Error("useUploadQueue must be used inside UploadQueueProvider");
  return ctx;
}
