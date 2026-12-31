import { toast } from "sonner";
import { downloadZipFromApi } from "@/lib/api";
import type { MediaItem } from "@/lib/types";

const MAX_NATIVE_SHARE_FILES = 10;

export async function shareMediaItems(items: MediaItem[]): Promise<void> {
  if (items.length === 0) return;

  const target = items.slice(0, MAX_NATIVE_SHARE_FILES);
  if (items.length > MAX_NATIVE_SHARE_FILES) {
    toast.info(`Sharing the first ${MAX_NATIVE_SHARE_FILES} items (device limit).`);
  }

  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const canTryWebShare =
    Boolean(nav) && typeof nav?.share === "function" && typeof nav?.canShare === "function";

  if (canTryWebShare && nav) {
    const toastId = toast.loading(
      target.length === 1 ? "Preparing file to share…" : `Preparing ${target.length} files to share…`
    );
    try {
      const files: File[] = [];
      for (const item of target) {
        const resp = await fetch(item.original_url);
        if (!resp.ok) throw new Error(`Could not fetch ${item.original_filename}`);
        const blob = await resp.blob();
        const type = item.mime_type || blob.type || "application/octet-stream";
        files.push(new File([blob], item.original_filename, { type }));
      }
      toast.dismiss(toastId);

      if (nav.canShare({ files })) {
        await nav.share({ files, title: "KARMCHIVE" });
        return;
      }
    } catch (err) {
      toast.dismiss(toastId);
      if (err instanceof DOMException && err.name === "AbortError") {
        // User dismissed the native share sheet.
        return;
      }
      // Fall through to download fallback cleanly.
    }
  }

  // Fallback for desktop browsers that don't support native file sharing.
  if (target.length === 1) {
    const item = target[0];
    const a = document.createElement("a");
    a.href = item.download_url;
    a.download = item.original_filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success("Downloaded file — ready to share.");
    return;
  }

  try {
    await downloadZipFromApi(
      "/media/bulk/download",
      { media_ids: target.map((i) => i.id) },
      "karmchive_shared.zip"
    );
    toast.success("Downloaded ZIP — ready to share.");
  } catch {
    toast.error("Could not prepare files to share.");
  }
}
