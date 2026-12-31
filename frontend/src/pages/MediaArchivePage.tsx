import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CheckSquare,
  Download,
  FolderHeart,
  FolderPlus,
  Heart,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Play,
  Rows3,
  Search,
  Share2,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { MediaUploadModal } from "@/components/archive/MediaUploadModal";
import { MediaViewerModal } from "@/components/archive/MediaViewerModal";
import { PendingUploadCard } from "@/components/archive/PendingUploadCard";
import { useUploadQueue } from "@/contexts/UploadQueueContext";
import { shareMediaItems } from "@/lib/shareMedia";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input } from "@/components/ui/input";
import { apiRequest, ApiError, downloadZipFromApi } from "@/lib/api";
import type { Album, MediaItem, MediaListResponse } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

type ViewMode = "grid" | "masonry" | "timeline" | "album";

export function MediaArchivePage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const [items, setItems] = useState<MediaItem[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [mediaType, setMediaType] = useState<"all" | "photo" | "video">("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [selectedTag, setSelectedTag] = useState("");
  const [query, setQuery] = useState(() => searchParams.get("q") || "");
  const [sort, setSort] = useState("taken_desc");

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFilter, setUploadFilter] = useState<"photo" | "video" | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [startSlideshow, setStartSlideshow] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);
  const [deletingItems, setDeletingItems] = useState(false);

  const {
    items: pendingUploads,
    retryUpload,
    dismissUpload,
    subscribeUploaded,
  } = useUploadQueue();

  const visiblePending = useMemo(() => {
    return pendingUploads.filter((p) => {
      if (mediaType === "photo" && p.isVideo) return false;
      if (mediaType === "video" && !p.isVideo) return false;
      return true;
    });
  }, [pendingUploads, mediaType]);

  // Swap completed or replaced uploads into the gallery immediately without flashing a skeleton!
  useEffect(() => {
    return subscribeUploaded(({ item, replaced }) => {
      setItems((prev) => {
        if (replaced || prev.some((x) => x.id === item.id)) {
          return prev.map((x) => (x.id === item.id ? item : x));
        }
        return [item, ...prev];
      });
    });
  }, [subscribeUploaded]);

  useEffect(() => {
    const up = searchParams.get("upload");
    if (up === "photo" || up === "video") {
      setUploadFilter(up);
      setUploadOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("upload");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (mediaType !== "all") params.set("media_type", mediaType);
      if (favoritesOnly) params.set("favorite", "true");
      if (selectedTag) params.set("tag", selectedTag);
      if (query.trim()) params.set("q", query.trim());
      params.set("sort", sort);

      const [mediaResp, albumsResp] = await Promise.all([
        apiRequest<MediaListResponse>(`/media?${params.toString()}`),
        apiRequest<Album[]>("/albums"),
      ]);
      setItems(mediaResp.items);
      setAvailableTags(mediaResp.available_tags);
      setAlbums(albumsResp);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load media archive.");
    } finally {
      setLoading(false);
    }
  }, [mediaType, favoritesOnly, selectedTag, query, sort]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadData]);

  const timelineGroups = useMemo(() => {
    const groups: { label: string; items: MediaItem[] }[] = [];
    const map = new Map<string, MediaItem[]>();
    for (const item of items) {
      const ref = item.taken_at || item.created_at;
      const d = new Date(ref);
      const label = Number.isNaN(d.getTime())
        ? "Undated"
        : d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      if (!map.has(label)) {
        map.set(label, []);
        groups.push({ label, items: map.get(label)! });
      }
      map.get(label)!.push(item);
    }
    return groups;
  }, [items]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCardClick = (item: MediaItem) => {
    if (selectMode) {
      toggleSelect(item.id);
      return;
    }
    const idx = items.findIndex((x) => x.id === item.id);
    if (idx >= 0) {
      setStartSlideshow(false);
      setViewerIndex(idx);
    }
  };

  const handleBulkFavorite = async (fav: boolean) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    try {
      await apiRequest("/media/bulk/favorite", {
        method: "POST",
        body: JSON.stringify({ media_ids: ids, is_favorite: fav }),
      });
      toast.success(fav ? "Marked as favorite." : "Removed from favorites.");
      void loadData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Bulk update failed.");
    }
  };

  const confirmDelete = async (permanent: boolean) => {
    if (!deleteTargetIds || deleteTargetIds.length === 0) return;
    setDeletingItems(true);
    try {
      await apiRequest("/media/bulk/trash", {
        method: "POST",
        body: JSON.stringify({ media_ids: deleteTargetIds, permanent }),
      });
      toast.success(
        permanent
          ? `Permanently deleted ${deleteTargetIds.length} item(s).`
          : `Moved ${deleteTargetIds.length} item(s) to Trash.`
      );
      const removed = new Set(deleteTargetIds);
      setItems((prev) => prev.filter((x) => !removed.has(x.id)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        removed.forEach((id) => next.delete(id));
        return next;
      });
      if (selectMode && selectedIds.size <= deleteTargetIds.length) {
        setSelectMode(false);
      }
      setDeleteTargetIds(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete items.");
    } finally {
      setDeletingItems(false);
    }
  };

  const handleBulkShare = () => {
    const picked = items.filter((i) => selectedIds.has(i.id));
    void shareMediaItems(picked);
  };

  const handleBulkDownload = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setDownloadingZip(true);
    try {
      await downloadZipFromApi("/media/bulk/download", { media_ids: ids }, "karmchive_media.zip");
      toast.success("Download started.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create ZIP download.");
    } finally {
      setDownloadingZip(false);
    }
  };

  const assignToAlbum = async (albumId: string) => {
    const ids = Array.from(selectedIds);
    try {
      await apiRequest(`/albums/${albumId}/media`, {
        method: "POST",
        body: JSON.stringify({ media_ids: ids }),
      });
      toast.success(`Added ${ids.length} item(s) to album.`);
      setAlbumPickerOpen(false);
      setSelectedIds(new Set());
      setSelectMode(false);
      void loadData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add items to album.");
    }
  };

  const renderCard = (item: MediaItem, isMasonry = false) => {
    const checked = selectedIds.has(item.id);
    return (
      <div
        key={item.id}
        onClick={() => handleCardClick(item)}
        className={cn(
          "group relative rounded-xl overflow-hidden border bg-surface-muted cursor-pointer transition-all",
          isMasonry ? "mb-3 break-inside-avoid" : "aspect-square",
          checked ? "border-accent ring-2 ring-accent/40" : "border-border hover:border-accent/50"
        )}
      >
        {item.thumbnail_url ? (
          <img
            src={item.thumbnail_url}
            alt={item.caption || item.original_filename}
            loading="lazy"
            className={cn(
              "w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]",
              isMasonry ? "h-auto" : "h-full"
            )}
          />
        ) : item.media_type === "video" ? (
          <video
            src={`${item.original_url}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            className={cn(
              "w-full object-cover bg-black pointer-events-none",
              isMasonry ? "h-48" : "h-full"
            )}
          />
        ) : (
          <img
            src={item.preview_url || item.original_url}
            alt={item.caption || item.original_filename}
            loading="lazy"
            className={cn(
              "w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]",
              isMasonry ? "h-auto" : "h-full"
            )}
          />
        )}

        {/* Video badge */}
        {item.media_type === "video" && (
          <div className="absolute top-2 left-2 rounded-md bg-black/65 text-white px-2 py-0.5 text-[10px] font-medium inline-flex items-center gap-1">
            <Play className="h-2.5 w-2.5 fill-white" />
            Video
          </div>
        )}

        {/* Favorite icon */}
        {item.is_favorite && !selectMode && (
          <div className="absolute top-2 right-2 h-6.5 w-6.5 rounded-full bg-black/55 flex items-center justify-center">
            <Heart className="h-3.5 w-3.5 fill-[#E07A70] text-[#E07A70]" />
          </div>
        )}

        {/* Selection checkbox */}
        {selectMode && (
          <div className="absolute top-2 right-2 h-7 w-7 rounded-md bg-black/60 text-white flex items-center justify-center">
            {checked ? <CheckSquare className="h-4.5 w-4.5 text-[#D4AE8E]" /> : <Square className="h-4.5 w-4.5" />}
          </div>
        )}

        {/* Hover caption & quick Share / Delete */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-2.5 opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white truncate">{item.caption || item.original_filename}</p>
            <p className="text-[10px] text-white/75">{formatBytes(item.file_size_bytes)}</p>
          </div>
          {!selectMode && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void shareMediaItems([item]);
                }}
                className="h-7 w-7 rounded-full bg-black/60 hover:bg-white hover:text-black text-white flex items-center justify-center transition-colors cursor-pointer"
                title="Share"
                aria-label="Share"
              >
                <Share2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleteTargetIds([item.id]);
                }}
                className="h-7 w-7 rounded-full bg-black/60 hover:bg-red-600 text-white flex items-center justify-center transition-colors cursor-pointer"
                title="Delete"
                aria-label="Delete"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Photos & Videos</h2>
          <p className="text-sm text-muted mt-0.5">
            {items.length} item(s) · Originals preserved untouched with separate optimized thumbnails.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {items.length > 0 && viewMode !== "album" && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStartSlideshow(true);
                  setViewerIndex(0);
                }}
              >
                <Play className="h-3.5 w-3.5" />
                Slideshow
              </Button>
              <Button
                variant={selectMode ? "secondary" : "outline"}
                size="sm"
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedIds(new Set());
                }}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {selectMode ? "Done selecting" : "Select"}
              </Button>
            </>
          )}
          <Button
            size="sm"
            onClick={() => {
              setUploadFilter(null);
              setUploadOpen(true);
            }}
          >
            <Upload className="h-4 w-4" />
            Upload media
          </Button>
        </div>
      </div>

      {/* Filter & View Bar */}
      <div className="rounded-xl card-surface p-3.5 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search captions, tags, places…"
              className="pl-9 h-9"
            />
          </div>
          {(["all", "photo", "video"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setMediaType(t)}
              className={cn(
                "px-3 py-1.5 rounded-md text-xs font-medium capitalize border cursor-pointer transition-colors",
                mediaType === t
                  ? "bg-accent-soft text-accent border-accent/40"
                  : "bg-surface-muted text-muted border-border hover:text-foreground"
              )}
            >
              {t === "all" ? "All" : `${t}s`}
            </button>
          ))}
          <button
            onClick={() => setFavoritesOnly((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors",
              favoritesOnly
                ? "bg-danger-soft text-danger border-danger/30"
                : "bg-surface-muted text-muted border-border hover:text-foreground"
            )}
          >
            <Heart className={cn("h-3.5 w-3.5", favoritesOnly && "fill-current")} />
            Favorites
          </button>
          {availableTags.length > 0 && (
            <select
              value={selectedTag}
              onChange={(e) => setSelectedTag(e.target.value)}
              className="h-8.5 rounded-md border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All tags</option>
              {availableTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="h-8.5 rounded-md border border-border bg-surface px-2.5 text-xs text-foreground"
          >
            <option value="taken_desc">Newest taken</option>
            <option value="taken_asc">Oldest taken</option>
            <option value="uploaded_desc">Recently uploaded</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="size_desc">Largest size</option>
          </select>

          <div className="inline-flex items-center rounded-lg bg-surface-muted p-0.5 border border-border">
            {(
              [
                { id: "grid", icon: LayoutGrid, title: "Grid view" },
                { id: "masonry", icon: Rows3, title: "Masonry view" },
                { id: "timeline", icon: List, title: "Timeline view" },
                { id: "album", icon: FolderHeart, title: "Album view" },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              return (
                <button
                  key={mode.id}
                  onClick={() => setViewMode(mode.id)}
                  title={mode.title}
                  className={cn(
                    "p-1.5 rounded-md cursor-pointer transition-colors",
                    viewMode === mode.id
                      ? "bg-surface text-accent shadow-sm"
                      : "text-muted hover:text-foreground"
                  )}
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectMode && selectedIds.size > 0 && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] inset-x-3 lg:sticky lg:top-20 lg:inset-x-auto z-30 rounded-xl bg-foreground text-surface px-4 py-2.5 shadow-lg flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium">{selectedIds.size} selected</span>
            <button
              onClick={() => setSelectedIds(new Set(items.map((i) => i.id)))}
              className="text-xs underline opacity-80 hover:opacity-100 cursor-pointer"
            >
              Select all
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" onClick={handleBulkShare}>
              <Share2 className="h-3.5 w-3.5" />
              Share
            </Button>
            <Button size="sm" variant="secondary" onClick={() => handleBulkFavorite(true)}>
              <Heart className="h-3.5 w-3.5" />
              Favorite
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setAlbumPickerOpen(true)}>
              <FolderPlus className="h-3.5 w-3.5" />
              Album
            </Button>
            <Button size="sm" variant="secondary" onClick={handleBulkDownload} disabled={downloadingZip}>
              <Download className="h-3.5 w-3.5" />
              {downloadingZip ? "ZIP…" : "ZIP"}
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setDeleteTargetIds(Array.from(selectedIds))}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        </div>
      )}

      {/* Body */}
      {viewMode === "album" ? (
        albums.length === 0 ? (
          <EmptyState
            icon={<FolderHeart className="h-6 w-6" />}
            title="No albums yet"
            description="Create your first album to group photos and videos into meaningful collections."
            action={
              <Button asChild>
                <Link to="/albums?create=1">Create album</Link>
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {albums.map((album) => (
              <Link
                key={album.id}
                to={`/albums/${album.id}`}
                className="group rounded-xl card-surface overflow-hidden hover:border-accent/50 transition-all"
              >
                <div className="aspect-[4/3] bg-surface-muted overflow-hidden flex items-center justify-center">
                  {album.cover_url ? (
                    <img
                      src={album.cover_url}
                      alt={album.title}
                      className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  ) : (
                    <FolderHeart className="h-9 w-9 text-accent/60" />
                  )}
                </div>
                <div className="p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-sm text-foreground truncate">{album.title}</p>
                    <Badge variant="muted" className="text-[10px]">
                      {album.media_count}
                    </Badge>
                  </div>
                  <p className="text-xs text-subtle mt-0.5">{album.category}</p>
                </div>
              </Link>
            ))}
          </div>
        )
      ) : loading && visiblePending.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[...Array(10)].map((_, i) => (
            <div key={i} className="aspect-square rounded-xl bg-surface-muted animate-pulse border border-border" />
          ))}
        </div>
      ) : items.length === 0 && visiblePending.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" />}
          title="Your media archive is waiting"
          description="Upload photos and videos to keep originals safe forever — even if your phone is lost or broken."
          action={
            <Button
              onClick={() => {
                setUploadFilter(null);
                setUploadOpen(true);
              }}
            >
              <Upload className="h-4 w-4" />
              Upload first memory
            </Button>
          }
          className="py-16"
        />
      ) : viewMode === "masonry" ? (
        <div className="columns-2 sm:columns-3 lg:columns-4 xl:columns-5 gap-3">
          {visiblePending.map((p) => (
            <PendingUploadCard
              key={p.tempId}
              item={p}
              isMasonry
              onRetry={retryUpload}
              onDismiss={dismissUpload}
            />
          ))}
          {items.map((item) => renderCard(item, true))}
        </div>
      ) : viewMode === "timeline" ? (
        <div className="space-y-8">
          {visiblePending.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-display text-2xl font-semibold text-foreground border-b border-border pb-1.5">
                Just Added
                <span className="ml-2 text-xs font-sans font-normal text-subtle">
                  {visiblePending.length} syncing
                </span>
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {visiblePending.map((p) => (
                  <PendingUploadCard
                    key={p.tempId}
                    item={p}
                    onRetry={retryUpload}
                    onDismiss={dismissUpload}
                  />
                ))}
              </div>
            </div>
          )}
          {timelineGroups.map((group) => (
            <div key={group.label} className="space-y-3">
              <h3 className="font-display text-2xl font-semibold text-foreground border-b border-border pb-1.5">
                {group.label}
                <span className="ml-2 text-xs font-sans font-normal text-subtle">
                  {group.items.length} item(s)
                </span>
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {group.items.map((item) => renderCard(item))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
          {visiblePending.map((p) => (
            <PendingUploadCard
              key={p.tempId}
              item={p}
              onRetry={retryUpload}
              onDismiss={dismissUpload}
            />
          ))}
          {items.map((item) => renderCard(item))}
        </div>
      )}

      {/* Upload Modal */}
      <MediaUploadModal
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        initialFilter={uploadFilter}
        onUploaded={() => void loadData()}
      />

      {/* Fullscreen Viewer */}
      <MediaViewerModal
        items={items}
        currentIndex={viewerIndex}
        initialSlideshow={startSlideshow}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        onUpdated={(updated) =>
          setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
        }
        onTrashed={(id) => {
          setItems((prev) => {
            const next = prev.filter((x) => x.id !== id);
            if (next.length === 0) setViewerIndex(null);
            else if (viewerIndex !== null && viewerIndex >= next.length) setViewerIndex(next.length - 1);
            return next;
          });
        }}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteTargetIds !== null} onOpenChange={(o) => !o && setDeleteTargetIds(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-xl">
              {deleteTargetIds && deleteTargetIds.length > 1
                ? `Delete ${deleteTargetIds.length} items?`
                : "Delete this item?"}
            </DialogTitle>
            <DialogDescription>
              Move to Trash (recoverable for 30 days) or permanently delete to free storage right away.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button onClick={() => void confirmDelete(false)} disabled={deletingItems}>
              Move to Trash (30 days)
            </Button>
            <Button
              variant="danger"
              onClick={() => void confirmDelete(true)}
              disabled={deletingItems}
            >
              Delete Permanently
            </Button>
            <Button
              variant="ghost"
              onClick={() => setDeleteTargetIds(null)}
              disabled={deletingItems}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add to Album Picker */}
      <Dialog open={albumPickerOpen} onOpenChange={setAlbumPickerOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add to album</DialogTitle>
            <DialogDescription>
              Choose a collection for the {selectedIds.size} selected item(s).
            </DialogDescription>
          </DialogHeader>
          {albums.length === 0 ? (
            <p className="text-sm text-muted py-4">No albums yet. Create one in the Albums section first.</p>
          ) : (
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {albums.map((a) => (
                <button
                  key={a.id}
                  onClick={() => assignToAlbum(a.id)}
                  className="w-full flex items-center justify-between gap-2 rounded-lg border border-border px-3.5 py-2.5 text-left hover:bg-accent-soft/60 cursor-pointer transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{a.title}</p>
                    <p className="text-xs text-subtle">{a.category}</p>
                  </div>
                  <Badge variant="muted">{a.media_count}</Badge>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
