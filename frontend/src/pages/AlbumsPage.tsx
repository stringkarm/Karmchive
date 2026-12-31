import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FolderHeart, FolderPlus, Heart, Pencil, Search, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { AlbumFormModal } from "@/components/archive/AlbumFormModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { Album, SharedWithMeItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export function AlbumsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [albums, setAlbums] = useState<Album[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [favOnly, setFavOnly] = useState(false);

  const [activeTab, setActiveTab] = useState<"mine" | "shared">(() =>
    searchParams.get("tab") === "shared" ? "shared" : "mine"
  );
  const [sharedItems, setSharedItems] = useState<SharedWithMeItem[]>([]);
  const [loadingShared, setLoadingShared] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState<Album | null>(null);

  useEffect(() => {
    if (searchParams.get("tab") === "shared") setActiveTab("shared");
    if (searchParams.get("create") === "1") {
      setEditingAlbum(null);
      setFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadShared = useCallback(async () => {
    setLoadingShared(true);
    try {
      const data = await apiRequest<SharedWithMeItem[]>("/sharing/shared-with-me");
      setSharedItems(data);
    } catch {
      setSharedItems([]);
    } finally {
      setLoadingShared(false);
    }
  }, []);

  useEffect(() => {
    void loadShared();
  }, [loadShared]);

  const respondInvite = async (collabId: string, action: "accept" | "decline") => {
    try {
      await apiRequest(`/sharing/invitations/${collabId}/respond`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      toast.success(action === "accept" ? "Invitation accepted!" : "Invitation declined.");
      void loadShared();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not respond to invitation.");
    }
  };

  const pendingCount = sharedItems.filter((i) => i.status === "pending").length;

  const loadAlbums = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (category !== "All") params.set("category", category);
      if (favOnly) params.set("favorite", "true");

      const [list, cats] = await Promise.all([
        apiRequest<Album[]>(`/albums?${params.toString()}`),
        apiRequest<string[]>("/albums/categories"),
      ]);
      setAlbums(list);
      setCategories(["All", ...cats]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load albums.");
    } finally {
      setLoading(false);
    }
  }, [query, category, favOnly]);

  useEffect(() => {
    const t = setTimeout(() => void loadAlbums(), 150);
    return () => clearTimeout(t);
  }, [loadAlbums]);

  const toggleFavorite = async (album: Album) => {
    try {
      const updated = await apiRequest<Album>(`/albums/${album.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_favorite: !album.is_favorite }),
      });
      setAlbums((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to update album.");
    }
  };

  const trashAlbum = async (album: Album) => {
    try {
      const resp = await apiRequest<{ message: string }>(`/albums/${album.id}`, { method: "DELETE" });
      toast.success(resp.message);
      setAlbums((prev) => prev.filter((a) => a.id !== album.id));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete album.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Albums & Collections</h2>
          <p className="text-sm text-muted mt-0.5">
            Deleting an album never deletes your original photos or videos.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditingAlbum(null);
            setFormOpen(true);
          }}
        >
          <FolderPlus className="h-4 w-4" />
          New album
        </Button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("mine")}
          className={cn(
            "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer",
            activeTab === "mine" ? "bg-accent-soft text-accent" : "text-muted hover:text-foreground"
          )}
        >
          My Albums ({albums.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab("shared");
            void loadShared();
          }}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer",
            activeTab === "shared" ? "bg-accent-soft text-accent" : "text-muted hover:text-foreground"
          )}
        >
          <Users className="h-3.5 w-3.5" />
          Shared with Me ({sharedItems.length})
          {pendingCount > 0 && (
            <span className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-bold text-white leading-none">
              {pendingCount}
            </span>
          )}
        </button>
      </div>

      {activeTab === "shared" ? (
        loadingShared ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[...Array(2)].map((_, i) => (
              <div key={i} className="h-56 rounded-xl bg-surface-muted animate-pulse border border-border" />
            ))}
          </div>
        ) : sharedItems.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title="Nothing shared with you yet"
            description="When trusted family or friends invite you to a collaborative KARMCHIVE album, it will appear here."
            className="py-16"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {sharedItems.map((item) => (
              <div key={item.collaborator_id} className="rounded-xl card-surface overflow-hidden flex flex-col">
                <div className="relative aspect-[4/3] bg-surface-muted flex items-center justify-center overflow-hidden">
                  {item.cover_url ? (
                    <img src={item.cover_url} alt={item.album_title} className="h-full w-full object-cover" />
                  ) : (
                    <FolderHeart className="h-10 w-10 text-accent/55" />
                  )}
                  <Badge variant={item.status === "pending" ? "warning" : "success"} className="absolute top-2.5 left-2.5 bg-surface/90 backdrop-blur-sm capitalize">
                    {item.status === "pending" ? "Invited" : item.role}
                  </Badge>
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="font-display text-xl font-semibold text-foreground line-clamp-1">
                      {item.album_title}
                    </h3>
                    <p className="text-xs text-muted mt-0.5">
                      By {item.owner_display_name} · {item.media_count} item(s)
                    </p>
                  </div>
                  {item.status === "pending" ? (
                    <div className="flex gap-2 pt-2 border-t border-border/60">
                      <Button size="sm" className="flex-1" onClick={() => respondInvite(item.collaborator_id, "accept")}>
                        Accept
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1" onClick={() => respondInvite(item.collaborator_id, "decline")}>
                        Decline
                      </Button>
                    </div>
                  ) : (
                    <Link to={`/albums/shared/${item.album_id}`} className="pt-2 border-t border-border/60">
                      <Button size="sm" variant="outline" className="w-full">
                        Open shared album
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
      <>
      {/* Filters */}
      <div className="rounded-xl card-surface p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search albums, categories, locations…"
              className="pl-9 h-9"
            />
          </div>
          <button
            onClick={() => setFavOnly((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors",
              favOnly
                ? "bg-danger-soft text-danger border-danger/30"
                : "bg-surface-muted text-muted border-border"
            )}
          >
            <Heart className={cn("h-3.5 w-3.5", favOnly && "fill-current")} />
            Favorites
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={cn(
                "shrink-0 px-3 py-1 rounded-md text-xs font-medium border cursor-pointer transition-colors",
                category === cat
                  ? "bg-accent-soft text-accent border-accent/40"
                  : "bg-surface-muted text-muted border-border hover:text-foreground"
              )}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-64 rounded-xl bg-surface-muted animate-pulse border border-border" />
          ))}
        </div>
      ) : albums.length === 0 ? (
        <EmptyState
          icon={<FolderHeart className="h-6 w-6" />}
          title="No albums yet"
          description="Create collections for trips, family gatherings, birthdays, or everyday chapters."
          action={
            <Button
              onClick={() => {
                setEditingAlbum(null);
                setFormOpen(true);
              }}
            >
              <FolderPlus className="h-4 w-4" />
              Create first album
            </Button>
          }
          className="py-16"
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {albums.map((album) => (
            <div key={album.id} className="group rounded-xl card-surface overflow-hidden flex flex-col">
              <Link to={`/albums/${album.id}`} className="relative aspect-[4/3] bg-surface-muted overflow-hidden flex items-center justify-center">
                {album.cover_url ? (
                  <img
                    src={album.cover_url}
                    alt={album.title}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                ) : (
                  <FolderHeart className="h-10 w-10 text-accent/55" />
                )}
                <Badge variant="muted" className="absolute top-2.5 left-2.5 bg-surface/90 backdrop-blur-sm">
                  {album.category}
                </Badge>
              </Link>
              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <Link to={`/albums/${album.id}`} className="font-display text-xl font-semibold text-foreground hover:text-accent transition-colors line-clamp-1">
                    {album.title}
                  </Link>
                  <p className="text-xs text-subtle mt-0.5">
                    {album.media_count} item(s)
                    {album.event_date ? ` · ${album.event_date}` : ""}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-border/60">
                  <button
                    onClick={() => toggleFavorite(album)}
                    className="p-1.5 rounded hover:bg-surface-muted text-muted hover:text-danger cursor-pointer"
                    title="Favorite album"
                  >
                    <Heart className={cn("h-4 w-4", album.is_favorite && "fill-danger text-danger")} />
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setEditingAlbum(album);
                        setFormOpen(true);
                      }}
                      className="p-1.5 rounded hover:bg-surface-muted text-muted hover:text-foreground cursor-pointer"
                      title="Edit album"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => trashAlbum(album)}
                      className="p-1.5 rounded hover:bg-danger-soft text-muted hover:text-danger cursor-pointer"
                      title="Move album to trash"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <AlbumFormModal
        open={formOpen}
        onOpenChange={setFormOpen}
        album={editingAlbum}
        onSaved={() => void loadAlbums()}
      />
      </>
      )}
    </div>
  );
}
