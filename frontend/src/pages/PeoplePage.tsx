import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Cake,
  Camera,
  Film,
  FolderHeart,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { MediaViewerModal } from "@/components/archive/MediaViewerModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState, UserAvatar } from "@/components/ui/empty-and-avatar";
import { Input, Label, Textarea } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { Album, MediaItem, MediaListResponse, Person, PersonDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

const RELATIONSHIPS = ["Family", "Friend", "Partner", "Mentor", "Colleague", "Other"];

export function PeoplePage() {
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [selected, setSelected] = useState<PersonDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  const [relFilter, setRelFilter] = useState("All");
  const [favOnly, setFavOnly] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Person | null>(null);
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("Family");
  const [birthday, setBirthday] = useState("");
  const [notes, setNotes] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);

  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const [allMedia, setAllMedia] = useState<MediaItem[]>([]);
  const [allAlbums, setAllAlbums] = useState<Album[]>([]);
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());

  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const loadPeople = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (relFilter !== "All") params.set("relationship", relFilter);
      if (favOnly) params.set("favorite", "true");
      const list = await apiRequest<Person[]>(`/people?${params.toString()}`);
      setPeople(list);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load People archive.");
    } finally {
      setLoading(false);
    }
  }, [query, relFilter, favOnly]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const detail = await apiRequest<PersonDetail>(`/people/${id}`);
      setSelected(detail);
    } catch {
      setSelected(null);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadPeople(), 150);
    return () => clearTimeout(t);
  }, [loadPeople]);

  const openForm = (person: Person | null) => {
    setEditing(person);
    setName(person?.name || "");
    setRelationship(person?.relationship_label || "Family");
    setBirthday(person?.birthday || "");
    setNotes(person?.notes || "");
    setTagsText((person?.tags || []).join(", "));
    setFormOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        relationship_label: relationship.trim() || null,
        birthday: birthday || null,
        notes: notes.trim() || null,
        tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
      };
      const saved = editing
        ? await apiRequest<Person>(`/people/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await apiRequest<Person>("/people", { method: "POST", body: JSON.stringify(payload) });
      toast.success(editing ? "Person updated." : `Added ${saved.name}.`);
      setFormOpen(false);
      void loadPeople();
      void loadDetail(saved.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save person.");
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selected) return;
    try {
      const fd = new FormData();
      fd.append("file", file);
      await apiRequest(`/people/${selected.id}/avatar`, { method: "POST", body: fd });
      toast.success("Profile picture updated.");
      void loadPeople();
      void loadDetail(selected.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not upload photo.");
    } finally {
      e.target.value = "";
    }
  };

  const deletePerson = async (person: Person) => {
    try {
      await apiRequest(`/people/${person.id}`, { method: "DELETE" });
      toast.success("Person removed.");
      if (selected?.id === person.id) setSelected(null);
      void loadPeople();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not remove person.");
    }
  };

  const openMediaPicker = async () => {
    if (!selected) return;
    setPickedIds(new Set());
    setMediaPickerOpen(true);
    const resp = await apiRequest<MediaListResponse>("/media?limit=200").catch(() => ({ items: [] as MediaItem[] }));
    const existing = new Set(selected.media.map((m) => m.id));
    setAllMedia(resp.items.filter((m) => !existing.has(m.id)));
  };

  const openAlbumPicker = async () => {
    if (!selected) return;
    setPickedIds(new Set());
    setAlbumPickerOpen(true);
    const list = await apiRequest<Album[]>("/albums").catch(() => []);
    const existing = new Set(selected.albums.map((a) => a.id));
    setAllAlbums(list.filter((a) => !existing.has(a.id)));
  };

  const linkMedia = async () => {
    if (!selected || pickedIds.size === 0) return;
    await apiRequest(`/people/${selected.id}/media`, {
      method: "POST",
      body: JSON.stringify({ ids: Array.from(pickedIds) }),
    });
    toast.success("Linked memories.");
    setMediaPickerOpen(false);
    void loadPeople();
    void loadDetail(selected.id);
  };

  const linkAlbums = async () => {
    if (!selected || pickedIds.size === 0) return;
    await apiRequest(`/people/${selected.id}/albums`, {
      method: "POST",
      body: JSON.stringify({ ids: Array.from(pickedIds) }),
    });
    toast.success("Linked albums.");
    setAlbumPickerOpen(false);
    void loadPeople();
    void loadDetail(selected.id);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">People Archive</h2>
          <p className="text-sm text-muted mt-0.5">
            A private space for the people who matter most and the memories you share.
          </p>
        </div>
        <Button size="sm" onClick={() => openForm(null)}>
          <UserPlus className="h-4 w-4" />
          Add person
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-3">
          <div className="rounded-xl card-surface p-3 space-y-2.5">
            <div className="relative">
              <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search people, relationships, notes…"
                className="pl-9 h-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {["All", ...RELATIONSHIPS].map((rel) => (
                <button
                  key={rel}
                  onClick={() => setRelFilter(rel)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer",
                    relFilter === rel ? "bg-accent-soft text-accent border-accent/40" : "bg-surface-muted text-muted border-border"
                  )}
                >
                  {rel}
                </button>
              ))}
              <button
                onClick={() => setFavOnly((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer",
                  favOnly ? "bg-danger-soft text-danger border-danger/30" : "bg-surface-muted text-muted border-border"
                )}
              >
                <Heart className={cn("h-3 w-3", favOnly && "fill-current")} />
                Favorites
              </button>
            </div>
          </div>

          {loading ? (
            <div className="h-40 rounded-xl bg-surface-muted animate-pulse border border-border" />
          ) : people.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No people saved yet"
              description="Add profiles for family, friends, and loved ones to connect shared photos and albums."
              action={<Button size="sm" onClick={() => openForm(null)}>Add first person</Button>}
            />
          ) : (
            <div className="rounded-xl card-surface divide-y divide-border/70">
              {people.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => void loadDetail(person.id)}
                  className={cn(
                    "w-full p-3.5 flex items-center gap-3 text-left hover:bg-surface-muted/60 transition-colors cursor-pointer",
                    selected?.id === person.id && "bg-accent-soft/50"
                  )}
                >
                  <UserAvatar src={person.avatar_url} name={person.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-foreground truncate">{person.name}</p>
                      {person.is_favorite && <Heart className="h-3.5 w-3.5 fill-danger text-danger shrink-0" />}
                    </div>
                    <p className="text-xs text-subtle">
                      {person.relationship_label || "Person"} · {person.media_count} photo(s) · {person.albums_count} album(s)
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7">
          {!selected ? (
            <Card>
              <CardContent className="py-16">
                <EmptyState
                  icon={<Users className="h-6 w-6" />}
                  title="Select a person"
                  description="Choose someone from the list to view their notes, birthday, and shared memories together."
                />
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="flex-row items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="relative">
                    <UserAvatar src={selected.avatar_url} name={selected.name} size="lg" />
                    <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                    <button
                      onClick={() => avatarInputRef.current?.click()}
                      className="absolute -bottom-1 -right-1 h-7 w-7 rounded-full bg-accent text-accent-fg flex items-center justify-center shadow cursor-pointer"
                      title="Change photo"
                    >
                      <Camera className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div>
                    <CardTitle className="text-3xl">{selected.name}</CardTitle>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      {selected.relationship_label && <Badge>{selected.relationship_label}</Badge>}
                      {selected.birthday && (
                        <span className="text-xs text-muted inline-flex items-center gap-1">
                          <Cake className="h-3.5 w-3.5 text-accent" />
                          {selected.birthday}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={async () => {
                      await apiRequest(`/people/${selected.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({ is_favorite: !selected.is_favorite }),
                      });
                      void loadPeople();
                      void loadDetail(selected.id);
                    }}
                  >
                    <Heart className={cn("h-4 w-4", selected.is_favorite && "fill-danger text-danger")} />
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => openForm(selected)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" className="text-danger" onClick={() => deletePerson(selected)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                {selected.notes && (
                  <div className="rounded-lg bg-surface-muted/50 border border-border p-3.5 text-sm text-foreground/90 whitespace-pre-wrap">
                    {selected.notes}
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold">Memories together ({selected.media.length})</h4>
                    <Button size="sm" variant="outline" onClick={openMediaPicker}>
                      <ImagePlus className="h-3.5 w-3.5" />
                      Link media
                    </Button>
                  </div>
                  {selected.media.length === 0 ? (
                    <p className="text-xs text-subtle">No photos or videos linked yet.</p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {selected.media.map((m, idx) => (
                        <div key={m.id} className="group relative aspect-square rounded-lg overflow-hidden border border-border bg-surface-muted">
                          <button type="button" onClick={() => setViewerIndex(idx)} className="w-full h-full cursor-pointer">
                            {m.thumbnail_url ? (
                              <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-accent">
                                {m.media_type === "video" ? <Film className="h-5 w-5" /> : <ImageIcon className="h-5 w-5" />}
                              </div>
                            )}
                          </button>
                          <button
                            onClick={async () => {
                              await apiRequest(`/people/${selected.id}/media/${m.id}`, { method: "DELETE" });
                              void loadPeople();
                              void loadDetail(selected.id);
                            }}
                            className="absolute top-1 right-1 p-1 rounded bg-black/65 text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                            title="Unlink"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2.5 pt-3 border-t border-border/70">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold">Shared albums ({selected.albums.length})</h4>
                    <Button size="sm" variant="outline" onClick={openAlbumPicker}>
                      <Plus className="h-3.5 w-3.5" />
                      Link album
                    </Button>
                  </div>
                  {selected.albums.length === 0 ? (
                    <p className="text-xs text-subtle">No albums linked yet.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {selected.albums.map((a) => (
                        <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted/40 p-2.5">
                          <Link to={`/albums/${a.id}`} className="flex items-center gap-2.5 min-w-0 flex-1">
                            <FolderHeart className="h-4 w-4 text-accent shrink-0" />
                            <span className="text-sm font-medium truncate hover:text-accent">{a.title}</span>
                          </Link>
                          <button
                            onClick={async () => {
                              await apiRequest(`/people/${selected.id}/albums/${a.id}`, { method: "DELETE" });
                              void loadPeople();
                              void loadDetail(selected.id);
                            }}
                            className="p-1 text-muted hover:text-danger cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Person" : "Add Person"}</DialogTitle>
            <DialogDescription>Keep private notes, birthdays, and memories for someone special.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="p-name">Name</Label>
                <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-rel">Relationship</Label>
                <Input id="p-rel" value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Family, Best Friend…" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-bday">Birthday</Label>
                <Input id="p-bday" type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-tags">Tags</Label>
                <Input id="p-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="college, family" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-notes">Personal notes</Label>
              <Textarea id="p-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Favorite coffee, stories, things to remember…" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={mediaPickerOpen} onOpenChange={setMediaPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Link photos & videos</DialogTitle>
            <DialogDescription>Select archived memories featuring {selected?.name}.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[50vh] overflow-y-auto">
            {allMedia.map((m) => {
              const picked = pickedIds.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    setPickedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(m.id)) next.delete(m.id);
                      else next.add(m.id);
                      return next;
                    })
                  }
                  className={cn("aspect-square rounded-lg overflow-hidden border-2 cursor-pointer", picked ? "border-accent" : "border-border")}
                >
                  {m.thumbnail_url ? <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full bg-surface-muted flex items-center justify-center"><ImageIcon className="h-5 w-5 text-accent" /></div>}
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setMediaPickerOpen(false)}>Cancel</Button>
            <Button onClick={linkMedia} disabled={pickedIds.size === 0}>Link ({pickedIds.size})</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={albumPickerOpen} onOpenChange={setAlbumPickerOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Link albums</DialogTitle>
            <DialogDescription>Associate albums shared with {selected?.name}.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {allAlbums.map((a) => {
              const picked = pickedIds.has(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    setPickedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(a.id)) next.delete(a.id);
                      else next.add(a.id);
                      return next;
                    })
                  }
                  className={cn("w-full flex items-center justify-between p-2.5 rounded-lg border text-left cursor-pointer", picked ? "border-accent bg-accent-soft/50" : "border-border")}
                >
                  <span className="text-sm font-medium">{a.title}</span>
                  <Badge variant="muted">{a.category}</Badge>
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAlbumPickerOpen(false)}>Cancel</Button>
            <Button onClick={linkAlbums} disabled={pickedIds.size === 0}>Link ({pickedIds.size})</Button>
          </div>
        </DialogContent>
      </Dialog>

      {selected && (
        <MediaViewerModal
          items={selected.media}
          currentIndex={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
          onUpdated={() => void loadDetail(selected.id)}
          onTrashed={() => {
            setViewerIndex(null);
            void loadDetail(selected.id);
          }}
        />
      )}
    </div>
  );
}
