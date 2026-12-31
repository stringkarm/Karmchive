import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Calendar, Download, Film, MapPin, X } from "lucide-react";
import { KarmchiveLogo } from "@/components/brand/KarmchiveLogo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiRequest, ApiError } from "@/lib/api";
import type { PublicSharedAlbum, SharedAlbumMediaItem } from "@/lib/types";

export function PublicSharedAlbumPage() {
  const { token } = useParams<{ token: string }>();
  const [album, setAlbum] = useState<PublicSharedAlbum | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewItem, setPreviewItem] = useState<SharedAlbumMediaItem | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!token) {
        setError("Invalid share link.");
        setLoading(false);
        return;
      }
      try {
        const data = await apiRequest<PublicSharedAlbum>(`/sharing/links/${encodeURIComponent(token)}`, {
          auth: false,
        });
        if (active) setAlbum(data);
      } catch (err) {
        if (active) {
          setError(err instanceof ApiError ? err.message : "This shared album link is unavailable or expired.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted">
        Loading shared album…
      </div>
    );
  }

  if (error || !album) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <KarmchiveLogo />
        <h1 className="mt-6 font-display text-3xl font-semibold">Album unavailable</h1>
        <p className="mt-2 max-w-sm text-sm text-muted">{error || "This link may have expired or been revoked."}</p>
        <Link to="/" className="mt-6">
          <Button variant="outline">Back to KARMCHIVE</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-surface/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <Link to="/"><KarmchiveLogo size="sm" /></Link>
          <Badge variant="muted">Expires {new Date(album.expires_at).toLocaleDateString()}</Badge>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-5 py-8">
        <div className="rounded-2xl card-surface p-6 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{album.category}</Badge>
            <Badge variant="muted">Shared album</Badge>
          </div>
          <h1 className="font-display text-4xl font-semibold">{album.title}</h1>
          <p className="text-xs text-muted">Shared by {album.owner_display_name} • {album.media_count} item(s)</p>
          {album.description && <p className="text-sm text-muted max-w-2xl">{album.description}</p>}
          <div className="flex flex-wrap gap-4 text-xs text-subtle pt-1">
            {album.event_date && (
              <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{album.event_date}</span>
            )}
            {album.location_label && (
              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{album.location_label}</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {album.media.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setPreviewItem(m)}
              className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-surface-muted cursor-pointer"
            >
              {m.thumbnail_url ? (
                <img
                  src={m.thumbnail_url}
                  alt={m.caption || m.original_filename}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted">
                  <Film className="h-7 w-7" />
                </div>
              )}
            </button>
          ))}
        </div>

        <footer className="border-t border-border pt-6 text-center text-xs text-muted">
          KARMCHIVE — “Your life, your stories, your memories — kept forever.”
        </footer>
      </main>

      {previewItem && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-4">
          <button
            type="button"
            onClick={() => setPreviewItem(null)}
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20 cursor-pointer"
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="max-h-[90vh] max-w-4xl space-y-3 text-center text-white">
            {previewItem.media_type === "video" && previewItem.preview_url ? (
              <video src={previewItem.preview_url} controls className="max-h-[75vh] mx-auto rounded-lg" />
            ) : (
              <img
                src={previewItem.preview_url || previewItem.thumbnail_url || ""}
                alt={previewItem.caption || previewItem.original_filename}
                className="max-h-[75vh] mx-auto rounded-lg object-contain"
              />
            )}
            <div className="flex items-center justify-center gap-3 text-xs text-white/80">
              <span>{previewItem.caption || previewItem.original_filename}</span>
              {album.allow_download && previewItem.download_url && (
                <a
                  href={previewItem.download_url}
                  className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 hover:bg-white/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
