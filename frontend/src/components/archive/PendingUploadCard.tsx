import { AlertCircle, Film, Image as ImageIcon, RefreshCw, X } from "lucide-react";
import type { PendingUploadItem } from "@/contexts/UploadQueueContext";
import { cn } from "@/lib/utils";

export function PendingUploadCard({
  item,
  isMasonry = false,
  onRetry,
  onDismiss,
}: {
  item: PendingUploadItem;
  isMasonry?: boolean;
  onRetry: (tempId: string) => void;
  onDismiss: (tempId: string) => void;
}) {
  const isError = item.status === "error";

  return (
    <div
      className={cn(
        "relative rounded-xl overflow-hidden border bg-surface-muted select-none",
        isMasonry ? "mb-3 break-inside-avoid h-44" : "aspect-square",
        isError ? "border-danger/60" : "border-border"
      )}
    >
      {item.previewUrl ? (
        <img
          src={item.previewUrl}
          alt={item.originalFilename}
          className={cn(
            "w-full h-full object-cover transition-opacity",
            isError ? "opacity-45" : "opacity-90"
          )}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-muted bg-surface-muted">
          {item.isVideo ? <Film className="h-7 w-7" /> : <ImageIcon className="h-7 w-7" />}
          <span className="text-[10px] px-2 text-center truncate max-w-full">
            {item.originalFilename}
          </span>
        </div>
      )}

      {item.isVideo && !isError && (
        <div className="absolute top-2 left-2 rounded-md bg-black/65 text-white px-2 py-0.5 text-[10px] font-medium">
          Video
        </div>
      )}

      {/* Subtle hairline progress bar at the bottom while syncing */}
      {!isError && (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-black/30">
          <div
            className="h-full bg-white transition-all duration-150"
            style={{ width: `${Math.max(6, item.progress)}%` }}
          />
        </div>
      )}

      {/* Retry / Dismiss overlay ONLY if failed */}
      {isError && (
        <div className="absolute inset-0 bg-black/65 flex flex-col items-center justify-center gap-1.5 p-2 text-center text-white">
          <AlertCircle className="h-4.5 w-4.5 text-red-300" />
          <p className="text-[10px] leading-tight line-clamp-2 opacity-90">
            {item.error || "Upload failed"}
          </p>
          <div className="flex items-center gap-1.5 mt-0.5">
            <button
              type="button"
              onClick={() => onRetry(item.tempId)}
              className="inline-flex items-center gap-1 rounded-full bg-white text-black px-2.5 py-1 text-[10px] font-semibold cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
            <button
              type="button"
              onClick={() => onDismiss(item.tempId)}
              className="rounded-full bg-white/20 hover:bg-white/30 p-1 text-white cursor-pointer"
              aria-label="Remove failed upload"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
