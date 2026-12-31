import { CopyCheck, Film, Image as ImageIcon, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUploadQueue } from "@/contexts/UploadQueueContext";
import { formatBytes } from "@/lib/utils";

export function DuplicateResolveModal() {
  const { duplicatePrompt, resolveDuplicates } = useUploadQueue();
  const open = Boolean(duplicatePrompt && duplicatePrompt.items.length > 0);
  const items = duplicatePrompt?.items || [];

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) resolveDuplicates("skip");
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="h-9 w-9 rounded-full bg-surface-muted text-accent flex items-center justify-center shrink-0">
              <ShieldAlert className="h-4.5 w-4.5" />
            </div>
            <DialogTitle className="text-xl leading-tight">
              {items.length === 1 ? "Duplicate detected" : `${items.length} duplicates detected`}
            </DialogTitle>
          </div>
          <DialogDescription>
            {items.length === 1
              ? "This file is already saved in KARMCHIVE. Would you like to replace it or skip it?"
              : "These files are already saved in KARMCHIVE. Replace existing copies or skip duplicates?"}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
          {items.map((entry, idx) => (
            <div
              key={`${entry.existingId}-${idx}`}
              className="flex items-center gap-3 rounded-lg border border-border bg-surface-muted/40 p-2.5"
            >
              <div className="h-11 w-11 rounded-md overflow-hidden border border-border bg-surface flex items-center justify-center shrink-0">
                {entry.existingThumbnailUrl ? (
                  <img
                    src={entry.existingThumbnailUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : entry.isVideo ? (
                  <Film className="h-4.5 w-4.5 text-muted" />
                ) : (
                  <ImageIcon className="h-4.5 w-4.5 text-muted" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-foreground truncate">
                  {entry.file.name}
                </p>
                <p className="text-[11px] text-subtle">
                  Already in archive · {formatBytes(entry.file.size)}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <Button
            type="button"
            onClick={() => resolveDuplicates("skip")}
            className="w-full"
          >
            <CopyCheck className="h-4 w-4" />
            Skip {items.length === 1 ? "duplicate" : "duplicates"} (Recommended)
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => resolveDuplicates("replace")}
            className="w-full"
          >
            <RefreshCw className="h-4 w-4" />
            Replace existing {items.length === 1 ? "file" : "files"}
          </Button>
          <button
            type="button"
            onClick={() => resolveDuplicates("keep")}
            className="mt-1 text-xs text-muted hover:text-foreground underline underline-offset-4 cursor-pointer self-center"
          >
            Keep both copies
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
