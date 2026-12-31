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

interface DuplicateCheckResponse {
  duplicates: {
    index: number;
    existing_id: string;
    original_filename: string;
    file_size_bytes: number;
    media_type: "photo" | "video";
    thumbnail_url: string | null;
    taken_at: string | null;
  }[];
}

export interface DuplicatePromptItem {
  file: File;
  isVideo: boolean;
  existingId: string;
  existingThumbnailUrl: string | null;
}

export interface DuplicatePromptState {
  items: DuplicatePromptItem[];
  albumId?: string;
  takenDate?: string;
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
  replaceMediaId?: string;
  status: "uploading" | "error";
  progress: number;
  error?: string;
}

export interface UploadedEvent {
  item: MediaItem;
  albumId?: string;
  takenDate?: string;
  replaced?: boolean;
}

type UploadedListener = (event: UploadedEvent) => void;

interface UploadQueueContextValue {
  items: PendingUploadItem[];
  activeCount: number;
  errorCount: number;
  sessionTotal: number;
  completedCount: number;
  duplicatePrompt: DuplicatePromptState | null;
  enqueueFiles: (
    fileList: FileList | File[],
    options?: { albumId?: string; takenDate?: string }
  ) => number;
  resolveDuplicates: (action: "skip" | "replace" | "keep") => void;
  retryUpload: (tempId: string) => void;
  retryAllFailed: () => void;
  dismissUpload: (tempId: string) => void;
  subscribeUploaded: (listener: UploadedListener) => () => void;
}

const UploadQueueContext = createContext<UploadQueueContextValue | null>(null);

function friendlyUploadError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (err instanceof ApiError) return err;
  if (/blob|forbidden|403|store|quota|suspend|token/i.test(raw)) {
    return new Error(
      "Cloud storage rejected this upload. The storage may be full or unavailable — please contact the administrator."
    );
  }
  return err instanceof Error ? err : new Error("Upload failed.");
}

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
  if (
    lower.endsWith(".heic") ||
    lower.endsWith(".heif") ||
    mime === "image/heic" ||
    mime === "image/heif"
  ) {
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
    let settled = false;

    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.src = objectUrl;

    const cleanup = () => {
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      URL.revokeObjectURL(objectUrl);
      video.remove();
    };

    const finish = (result: { blob: Blob; previewUrl: string } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(result);
    };

    const drawFrame = () => {
      try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) return false;
        const scale = Math.min(1, 600 / Math.max(vw, vh));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return false;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              finish(null);
              return;
            }
            finish({ blob, previewUrl: URL.createObjectURL(blob) });
          },
          "image/jpeg",
          0.78
        );
        return true;
      } catch {
        return false;
      }
    };

    const timer = setTimeout(() => {
      if (!drawFrame()) finish(null);
    }, 6000);

    video.onloadeddata = () => {
      const targetTime = Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(0.15, video.duration / 4)
        : 0;
      if (targetTime > 0) {
        try {
          video.currentTime = targetTime;
        } catch {
          if (!drawFrame()) finish(null);
        }
      } else {
        if (!drawFrame()) finish(null);
      }
    };
    video.onseeked = () => {
      if (!drawFrame()) finish(null);
    };
    video.onerror = () => finish(null);
    try {
      video.load();
    } catch {
      // ignore load() errors on older browsers
    }
  });
}

export function UploadQueueProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<PendingUploadItem[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [completedCount, setCompletedCount] = useState(0);
  const [duplicatePrompt, setDuplicatePrompt] = useState<DuplicatePromptState | null>(null);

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

  const uploadViaBlob = useCallback(
    async (
      entry: PendingUploadItem,
      init: DirectInitResponse,
      thumbPromise: Promise<{
        blob: Blob;
        previewUrl: string;
        width?: number;
        height?: number;
      } | null>,
      takenAtIso: string | undefined
    ): Promise<MediaItem> => {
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
        put(init.pathname!, entry.file, {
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
      fd.append("media_id", init.media_id!);
      fd.append("storage_key", init.storage_key!);
      fd.append("original_filename", entry.originalFilename);
      if (init.mime_type || entry.file.type) {
        fd.append("mime_type", init.mime_type || entry.file.type);
      }
      if (entry.albumId) fd.append("album_id", entry.albumId);
      if (entry.replaceMediaId) fd.append("replace_media_id", entry.replaceMediaId);
      if (takenAtIso) fd.append("taken_at", takenAtIso);
      if (thumb?.width) fd.append("width", String(thumb.width));
      if (thumb?.height) fd.append("height", String(thumb.height));
      if (thumb?.blob) fd.append("poster", thumb.blob, "thumb.jpg");

      updateItem(entry.tempId, { progress: 96 });
      return await apiRequest<MediaItem>("/media/direct/complete", {
        method: "POST",
        body: fd,
      });
    },
    [updateItem]
  );

  const uploadSingle = useCallback(
    async (entry: PendingUploadItem): Promise<MediaItem> => {
      const takenAtIso = entry.takenDate ? `${entry.takenDate}T12:00:00Z` : undefined;

      const thumbPromise = entry.isVideo
        ? captureVideoPoster(entry.file).then((res) =>
            res
              ? { blob: res.blob, previewUrl: res.previewUrl, width: undefined, height: undefined }
              : null
          )
        : createFastPhotoThumb(entry.file);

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
          replace_media_id: entry.replaceMediaId || null,
        }),
      });

      if (
        init.mode === "vercel_blob" &&
        init.media_id &&
        init.storage_key &&
        init.pathname &&
        init.upload_grant_token
      ) {
        try {
          return await uploadViaBlob(entry, init, thumbPromise, takenAtIso);
        } catch (err) {
          // Small files can still go through the API when direct cloud upload is unavailable.
          if (entry.fileSizeBytes > 4 * 1024 * 1024) throw friendlyUploadError(err);
        }
      }

      // Local dev / S3 proxy fallback
      const fd = new FormData();
      fd.append("file", entry.file);
      if (entry.albumId) fd.append("album_id", entry.albumId);
      if (entry.replaceMediaId) fd.append("replace_media_id", entry.replaceMediaId);
      if (takenAtIso) fd.append("taken_at", takenAtIso);
      if (entry.isVideo) {
        const thumb = await thumbPromise;
        if (thumb?.blob) fd.append("poster", thumb.blob, "poster.jpg");
      }

      return await uploadWithProgress<MediaItem>("/media/upload", fd, {
        onProgress: (percent) => {
          updateItem(entry.tempId, { progress: Math.max(4, percent) });
        },
      }).catch((err) => {
        throw friendlyUploadError(err);
      });
    },
    [updateItem, uploadViaBlob]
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
            notifyUploaded({
              item: saved,
              albumId: next.albumId,
              takenDate: next.takenDate,
              replaced: Boolean(next.replaceMediaId),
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
                count === 1
                  ? "Saved 1 memory to KARMCHIVE."
                  : `Saved ${count} memories to KARMCHIVE.`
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

  const startEntries = useCallback(
    (entries: PendingUploadItem[]) => {
      if (entries.length === 0) return;
      setItemsSynced((prev) => [...entries, ...prev]);
      setSessionTotal((t) => t + entries.length);
      pumpWorkers();
    },
    [pumpWorkers, setItemsSynced]
  );

  const enqueueFiles = useCallback(
    (
      fileList: FileList | File[],
      options?: { albumId?: string; takenDate?: string }
    ): number => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return 0;

      const valid: { file: File; isVideo: boolean }[] = [];
      const seenKeys = new Set<string>();
      let skippedUnsupported = 0;
      let skippedSelfDup = 0;

      for (const file of incoming) {
        const check = isSupportedMediaFile(file);
        if (!check.ok) {
          skippedUnsupported += 1;
          continue;
        }
        const dedupeKey = `${(file.name || "").trim().toLowerCase()}::${file.size}`;
        if (seenKeys.has(dedupeKey)) {
          skippedSelfDup += 1;
          continue;
        }
        seenKeys.add(dedupeKey);
        valid.push({ file, isVideo: check.isVideo });
      }

      if (skippedUnsupported > 0) {
        toast.error(`Skipped ${skippedUnsupported} unsupported file(s).`);
      }
      if (skippedSelfDup > 0) {
        toast.info(`Skipped ${skippedSelfDup} duplicate file(s) from your selection.`);
      }
      if (valid.length === 0) return 0;

      // Also skip files already actively uploading in the queue.
      const activeKeys = new Set(
        itemsRef.current.map((q) => `${q.originalFilename.trim().toLowerCase()}::${q.fileSizeBytes}`)
      );
      const candidates = valid.filter(
        (v) => !activeKeys.has(`${(v.file.name || "").trim().toLowerCase()}::${v.file.size}`)
      );
      if (candidates.length === 0) {
        toast.info("Those files are already uploading.");
        return 0;
      }

      const toPending = (
        c: { file: File; isVideo: boolean },
        replaceMediaId?: string
      ): PendingUploadItem => ({
        tempId: `up-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file: c.file,
        isVideo: c.isVideo,
        originalFilename: c.file.name || (c.isVideo ? "video.mp4" : "photo.jpg"),
        fileSizeBytes: c.file.size,
        previewUrl: null,
        albumId: options?.albumId,
        takenDate: options?.takenDate,
        replaceMediaId,
        status: "uploading",
        progress: 2,
      });

      // Check archive for duplicates asynchronously; immediately upload non-duplicates.
      void (async () => {
        try {
          const resp = await apiRequest<DuplicateCheckResponse>("/media/check-duplicates", {
            method: "POST",
            body: JSON.stringify({
              files: candidates.map((c) => ({
                filename: c.file.name || (c.isVideo ? "video.mp4" : "photo.jpg"),
                file_size_bytes: c.file.size,
              })),
            }),
          });
          const dupMap = new Map(resp.duplicates.map((d) => [d.index, d]));
          const uniqueEntries: PendingUploadItem[] = [];
          const dupItems: DuplicatePromptItem[] = [];

          candidates.forEach((c, idx) => {
            const match = dupMap.get(idx);
            if (match) {
              dupItems.push({
                file: c.file,
                isVideo: c.isVideo,
                existingId: match.existing_id,
                existingThumbnailUrl: match.thumbnail_url,
              });
            } else {
              uniqueEntries.push(toPending(c));
            }
          });

          if (uniqueEntries.length > 0) {
            startEntries(uniqueEntries);
          }
          if (dupItems.length > 0) {
            setDuplicatePrompt({
              items: dupItems,
              albumId: options?.albumId,
              takenDate: options?.takenDate,
            });
          }
        } catch {
          // If duplicate check fails (network blip), never block uploading.
          startEntries(candidates.map((c) => toPending(c)));
        }
      })();

      return candidates.length;
    },
    [startEntries]
  );

  const resolveDuplicates = useCallback(
    (action: "skip" | "replace" | "keep") => {
      const prompt = duplicatePrompt;
      setDuplicatePrompt(null);
      if (!prompt || prompt.items.length === 0) return;

      if (action === "skip") {
        toast.info(
          prompt.items.length === 1
            ? "Skipped duplicate file."
            : `Skipped ${prompt.items.length} duplicate files.`
        );
        return;
      }

      const entries: PendingUploadItem[] = prompt.items.map((d) => ({
        tempId: `up-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file: d.file,
        isVideo: d.isVideo,
        originalFilename: d.file.name || (d.isVideo ? "video.mp4" : "photo.jpg"),
        fileSizeBytes: d.file.size,
        previewUrl: null,
        albumId: prompt.albumId,
        takenDate: prompt.takenDate,
        replaceMediaId: action === "replace" ? d.existingId : undefined,
        status: "uploading",
        progress: 2,
      }));
      startEntries(entries);
    },
    [duplicatePrompt, startEntries]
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
        duplicatePrompt,
        enqueueFiles,
        resolveDuplicates,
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
