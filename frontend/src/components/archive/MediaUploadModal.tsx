import { useRef, useState, type DragEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Camera, Images, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUploadQueue } from "@/contexts/UploadQueueContext";
import type { MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export function MediaUploadModal({
  open,
  onOpenChange,
  defaultAlbumId,
  defaultTakenDate,
  initialFilter,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultAlbumId?: string;
  defaultTakenDate?: string;
  initialFilter?: "photo" | "video" | null;
  onUploaded?: (items: MediaItem[]) => void;
}) {
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraPhotoRef = useRef<HTMLInputElement>(null);
  const cameraVideoRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);

  const { enqueueFiles } = useUploadQueue();
  const navigate = useNavigate();
  const location = useLocation();

  const attachImmediately = (fileList: FileList | File[]) => {
    const selected = fileList.length;
    const added = enqueueFiles(fileList, {
      albumId: defaultAlbumId,
      takenDate: defaultTakenDate,
    });
    if (added > 0) {
      onOpenChange(false);
      // Multiple files: open a dedicated progress page for the whole batch.
      if (selected > 1) {
        navigate("/media/upload", {
          state: { returnTo: location.pathname + location.search },
        });
      }
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      attachImmediately(e.dataTransfer.files);
    }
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Memories</DialogTitle>
          <DialogDescription>
            Pick from your gallery or camera — selected photos &amp; videos attach straight to your
            archive automatically.
          </DialogDescription>
        </DialogHeader>

        {/* Native mobile/desktop pickers */}
        <input
          ref={galleryInputRef}
          type="file"
          multiple
          accept={galleryAccept}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) attachImmediately(e.target.files);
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
            if (e.target.files?.length) attachImmediately(e.target.files);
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
            if (e.target.files?.length) attachImmediately(e.target.files);
            e.target.value = "";
          }}
        />

        {(defaultAlbumId || defaultTakenDate) && (
          <div className="mb-3 flex flex-wrap gap-2">
            {defaultAlbumId && (
              <span className="inline-flex items-center rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-muted">
                Adding to this album
              </span>
            )}
            {defaultTakenDate && (
              <span className="inline-flex items-center rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-muted">
                Date: {defaultTakenDate}
              </span>
            )}
          </div>
        )}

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
            Select as many photos or videos as you want — originals are preserved untouched.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
