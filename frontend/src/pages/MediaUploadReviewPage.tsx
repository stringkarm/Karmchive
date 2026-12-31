import { useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, CheckCircle2, ChevronLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PendingUploadCard } from "@/components/archive/PendingUploadCard";
import { useUploadQueue } from "@/contexts/UploadQueueContext";

/** Dedicated page shown after picking multiple photos/videos: live progress for the whole batch. */
export function MediaUploadReviewPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = (location.state as { returnTo?: string } | null)?.returnTo || "/media";
  const { items, sessionTotal, completedCount, errorCount, activeCount, duplicatePrompt, retryUpload, retryAllFailed, dismissUpload } =
    useUploadQueue();

  const peakRef = useRef(0);
  peakRef.current = Math.max(peakRef.current, sessionTotal, completedCount + items.length);
  const total = peakRef.current;
  const finished = items.length === 0 && total > 0;
  const done = finished ? total : Math.min(total, completedCount);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  // Nothing was queued (e.g. every file was skipped as a duplicate): go back.
  useEffect(() => {
    if (total > 0 || duplicatePrompt) return;
    const t = window.setTimeout(() => navigate(returnTo, { replace: true }), 5000);
    return () => window.clearTimeout(t);
  }, [total, duplicatePrompt, navigate, returnTo]);

  // When everything has saved successfully, return automatically after a short pause.
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (finished) {
      timer.current = window.setTimeout(() => navigate(returnTo, { replace: true }), 1400);
    }
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [finished, navigate, returnTo]);

  const sorted = useMemo(() => [...items].reverse(), [items]);

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(returnTo)}
          className="inline-flex items-center gap-1 text-sm text-accent font-medium cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" /> Photos
        </button>
        <Button size="sm" variant={finished ? "default" : "outline"} onClick={() => navigate(returnTo)}>
          {finished ? "Done" : "Continue in background"}
        </Button>
      </div>

      <div>
        <h2 className="font-display text-3xl font-semibold text-foreground">
          {finished ? "All saved" : total === 0 ? "Preparing…" : "Uploading"}
        </h2>
        <p className="text-sm text-muted mt-0.5">
          {finished
            ? `${done} item${done === 1 ? "" : "s"} saved to your archive.`
            : `${done} of ${total} saved${activeCount > 0 ? " · keep this tab open until finished" : ""}`}
        </p>
        <div className="mt-3 h-2 rounded-full bg-surface-muted overflow-hidden">
          <div className="h-full bg-accent transition-all duration-300" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {errorCount > 0 && (
        <div className="rounded-xl border border-danger/40 bg-danger-soft p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm text-danger">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4" /> {errorCount} upload{errorCount === 1 ? "" : "s"} failed
          </span>
          <Button size="sm" variant="outline" onClick={retryAllFailed}>
            Retry all
          </Button>
        </div>
      )}

      {finished ? (
        <div className="py-16 flex flex-col items-center gap-2 text-muted">
          <CheckCircle2 className="h-10 w-10 text-accent" />
          <p className="text-sm">Taking you back to your photos…</p>
        </div>
      ) : (
        <>
          {activeCount > 0 && (
            <p className="inline-flex items-center gap-2 text-xs text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving {activeCount} item{activeCount === 1 ? "" : "s"}…
            </p>
          )}
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1">
            {sorted.map((p) => (
              <PendingUploadCard key={p.tempId} item={p} onRetry={retryUpload} onDismiss={dismissUpload} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
