import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  CheckCircle2,
  Compass,
  Image as ImageIcon,
  ImagePlus,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import type { MediaItem, MediaListResponse, PlaceDetail, PlaceListResponse, SavedPlace } from "@/lib/types";
import { cn } from "@/lib/utils";

function makePinIcon(visited: boolean) {
  const bg = visited ? "#111111" : "#737373";
  return L.divIcon({
    className: "karmchive-map-pin",
    html: `<div style="width:18px;height:18px;border-radius:9999px;background:${bg};border:2.5px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,0.4);"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

export function PlacesPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [places, setPlaces] = useState<SavedPlace[]>([]);
  const [collections, setCollections] = useState<string[]>([]);
  const [selected, setSelected] = useState<PlaceDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  const [visitedFilter, setVisitedFilter] = useState<"all" | "visited" | "saved">("all");
  const [collectionFilter, setCollectionFilter] = useState("All");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SavedPlace | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [hasVisited, setHasVisited] = useState(false);
  const [visitedDate, setVisitedDate] = useState("");
  const [collection, setCollection] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [allMedia, setAllMedia] = useState<MediaItem[]>([]);
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());

  const openForm = useCallback((place: SavedPlace | null, presetCoords?: { lat: number; lng: number }) => {
    setEditing(place);
    setName(place?.name || "");
    setAddress(place?.address_label || "");
    setLat(place?.latitude != null ? String(place.latitude) : presetCoords ? presetCoords.lat.toFixed(5) : "");
    setLng(place?.longitude != null ? String(place.longitude) : presetCoords ? presetCoords.lng.toFixed(5) : "");
    setHasVisited(place ? place.has_visited : false);
    setVisitedDate(place?.visited_date || "");
    setCollection(place?.travel_collection || "");
    setDescription(place?.description || "");
    setNotes(place?.travel_notes || "");
    setTagsText((place?.tags || []).join(", "));
    setFormOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      openForm(null);
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, openForm]);

  const loadPlaces = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (visitedFilter === "visited") params.set("visited", "true");
      if (visitedFilter === "saved") params.set("visited", "false");
      if (collectionFilter !== "All") params.set("collection", collectionFilter);
      const resp = await apiRequest<PlaceListResponse>(`/places?${params.toString()}`);
      setPlaces(resp.items);
      setCollections(resp.collections);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load places.");
    } finally {
      setLoading(false);
    }
  }, [query, visitedFilter, collectionFilter]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const detail = await apiRequest<PlaceDetail>(`/places/${id}`);
      setSelected(detail);
      if (detail.latitude != null && detail.longitude != null && mapRef.current) {
        mapRef.current.flyTo([detail.latitude, detail.longitude], 11, { duration: 0.7 });
      }
    } catch {
      setSelected(null);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadPlaces(), 150);
    return () => clearTimeout(t);
  }, [loadPlaces]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, { zoomControl: true }).setView([14.5995, 120.9842], 5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      openForm(null, { lat: e.latlng.lat, lng: e.latlng.lng });
    });
    mapRef.current = map;
    markersLayerRef.current = layer;
    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, [openForm]);

  useEffect(() => {
    if (!markersLayerRef.current) return;
    markersLayerRef.current.clearLayers();
    places.forEach((p) => {
      if (p.latitude == null || p.longitude == null) return;
      const marker = L.marker([p.latitude, p.longitude], { icon: makePinIcon(p.has_visited) });
      marker.bindTooltip(`${p.name} (${p.has_visited ? "Visited" : "Saved"})`);
      marker.on("click", () => void loadDetail(p.id));
      marker.addTo(markersLayerRef.current!);
    });
  }, [places, loadDetail]);

  const useCurrentGps = () => {
    if (!user?.preferences.location_tracking_enabled) {
      toast.info("Location access is disabled in Privacy Settings. Enable it there first or enter coordinates manually.");
      return;
    }
    if (!navigator.geolocation) {
      toast.error("Geolocation is not supported by this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
        toast.success("Coordinates attached from your browser.");
      },
      () => toast.error("Location permission was denied.")
    );
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        address_label: address.trim() || null,
        latitude: lat.trim() ? Number(lat) : null,
        longitude: lng.trim() ? Number(lng) : null,
        has_visited: hasVisited,
        visited_date: hasVisited && visitedDate ? visitedDate : null,
        travel_collection: collection.trim() || null,
        description: description.trim() || null,
        travel_notes: notes.trim() || null,
        tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
      };
      const saved = editing
        ? await apiRequest<SavedPlace>(`/places/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await apiRequest<SavedPlace>("/places", { method: "POST", body: JSON.stringify(payload) });
      toast.success(editing ? "Place updated." : "Place saved.");
      setFormOpen(false);
      void loadPlaces();
      void loadDetail(saved.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save place.");
    } finally {
      setSaving(false);
    }
  };

  const openMediaPicker = async () => {
    if (!selected) return;
    setPickedIds(new Set());
    setPickerOpen(true);
    const resp = await apiRequest<MediaListResponse>("/media?limit=200").catch(() => ({ items: [] as MediaItem[] }));
    const existing = new Set(selected.media.map((m) => m.id));
    setAllMedia(resp.items.filter((m) => !existing.has(m.id)));
  };

  const linkMedia = async () => {
    if (!selected || pickedIds.size === 0) return;
    await apiRequest(`/places/${selected.id}/media`, {
      method: "POST",
      body: JSON.stringify({ ids: Array.from(pickedIds) }),
    });
    toast.success("Attached memories to place.");
    setPickerOpen(false);
    void loadPlaces();
    void loadDetail(selected.id);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Places & Location Memories</h2>
          <p className="text-sm text-muted mt-0.5">
            Click anywhere on the map to pin a location, or enter places manually. Saved places are never assumed visited until you mark them.
          </p>
        </div>
        <Button size="sm" onClick={() => openForm(null)}>
          <Plus className="h-4 w-4" />
          Save place
        </Button>
      </div>

      <div className="rounded-2xl overflow-hidden border border-border card-surface relative">
        <div ref={mapContainerRef} className="h-[340px] sm:h-[400px] w-full z-0" />
        <div className="absolute bottom-3 left-3 z-[400] rounded-lg bg-surface/92 backdrop-blur-sm border border-border px-3 py-1.5 text-[11px] flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#111111] dark:bg-[#FAFAFA]" />
            Visited
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#737373]" />
            Saved / Wishlist
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-3">
          <div className="rounded-xl card-surface p-3 space-y-2.5">
            <div className="relative">
              <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search places, trips, notes…" className="pl-9 h-9" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["all", "visited", "saved"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setVisitedFilter(v)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11px] font-medium capitalize border cursor-pointer",
                    visitedFilter === v ? "bg-accent-soft text-accent border-accent/40" : "bg-surface-muted text-muted border-border"
                  )}
                >
                  {v === "saved" ? "Saved only" : v}
                </button>
              ))}
              {collections.length > 0 && (
                <select
                  value={collectionFilter}
                  onChange={(e) => setCollectionFilter(e.target.value)}
                  className="ml-auto h-6.5 rounded-md border border-border bg-surface px-2 text-[11px]"
                >
                  <option value="All">All collections</option>
                  {collections.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {loading ? (
            <div className="h-36 rounded-xl bg-surface-muted animate-pulse border border-border" />
          ) : places.length === 0 ? (
            <EmptyState
              icon={<MapPin className="h-5 w-5" />}
              title="No places saved yet"
              description="Click the map or tap Save place to preserve destinations and travel stories."
            />
          ) : (
            <div className="rounded-xl card-surface divide-y divide-border/70">
              {places.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => void loadDetail(p.id)}
                  className={cn(
                    "w-full p-3.5 text-left flex items-start justify-between gap-3 hover:bg-surface-muted/60 cursor-pointer transition-colors",
                    selected?.id === p.id && "bg-accent-soft/50"
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">{p.name}</p>
                    <p className="text-xs text-subtle truncate">{p.address_label || p.travel_collection || "Location"}</p>
                  </div>
                  <Badge variant={p.has_visited ? "success" : "muted"} className="shrink-0 text-[10px]">
                    {p.has_visited ? "Visited" : "Saved"}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7">
          {!selected ? (
            <Card>
              <CardContent className="py-14">
                <EmptyState
                  icon={<Compass className="h-6 w-6" />}
                  title="Select a saved place"
                  description="View travel notes, coordinates, and linked photos from each destination."
                />
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="flex-row items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <CardTitle className="text-3xl">{selected.name}</CardTitle>
                    <Badge variant={selected.has_visited ? "success" : "muted"}>
                      {selected.has_visited ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" />
                          Visited {selected.visited_date ? `· ${selected.visited_date}` : ""}
                        </>
                      ) : (
                        "Saved (Not yet visited)"
                      )}
                    </Badge>
                  </div>
                  <CardDescription className="mt-1">
                    {selected.address_label}
                    {selected.travel_collection ? ` · Collection: ${selected.travel_collection}` : ""}
                  </CardDescription>
                </div>
                <div className="flex gap-1">
                  <Button size="icon" variant="ghost" onClick={() => openForm(selected)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-danger"
                    onClick={async () => {
                      await apiRequest(`/places/${selected.id}`, { method: "DELETE" });
                      toast.success("Place deleted.");
                      setSelected(null);
                      void loadPlaces();
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                {selected.description && <p className="text-sm text-foreground/90">{selected.description}</p>}
                {selected.travel_notes && (
                  <div className="rounded-lg bg-surface-muted/50 border border-border p-3.5 text-sm text-muted whitespace-pre-wrap">
                    {selected.travel_notes}
                  </div>
                )}
                <div className="space-y-2.5 pt-2 border-t border-border/70">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold">Attached photos & videos ({selected.media.length})</h4>
                    <Button size="sm" variant="outline" onClick={openMediaPicker}>
                      <ImagePlus className="h-3.5 w-3.5" />
                      Attach media
                    </Button>
                  </div>
                  {selected.media.length === 0 ? (
                    <p className="text-xs text-subtle">No photos or videos linked to this place yet.</p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {selected.media.map((m) => (
                        <div key={m.id} className="aspect-square rounded-lg overflow-hidden border border-border bg-surface-muted">
                          {m.thumbnail_url ? <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center"><ImageIcon className="h-5 w-5 text-accent" /></div>}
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
            <DialogTitle>{editing ? "Edit Location" : "Save a Place"}</DialogTitle>
            <DialogDescription>Enter manually or attach optional GPS coordinates with your consent.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pl-name">Place name</Label>
              <Input id="pl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Sagada Echo Valley" required />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pl-addr">Address / Region</Label>
                <Input id="pl-addr" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Mountain Province, PH" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-col">Travel collection</Label>
                <Input id="pl-col" value={collection} onChange={(e) => setCollection(e.target.value)} placeholder="North Luzon Trip" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-lat">Latitude</Label>
                <Input id="pl-lat" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="14.5995" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-lng">Longitude</Label>
                <Input id="pl-lng" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="120.9842" />
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={useCurrentGps}>
              <Navigation className="h-3.5 w-3.5" />
              Use my current GPS location (optional)
            </Button>

            <div className="rounded-lg bg-surface-muted/50 border border-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="pl-vis" className="cursor-pointer">I have personally visited this place</Label>
                <Switch id="pl-vis" checked={hasVisited} onCheckedChange={setHasVisited} />
              </div>
              {hasVisited && (
                <div className="space-y-1">
                  <Label htmlFor="pl-vdate" className="text-xs">Date visited</Label>
                  <Input id="pl-vdate" type="date" value={visitedDate} onChange={(e) => setVisitedDate(e.target.value)} />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pl-desc">Description</Label>
              <Input id="pl-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pl-notes">Travel notes</Label>
              <Textarea id="pl-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Memories, food spots, tips…" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pl-tags">Tags</Label>
              <Input id="pl-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="mountains, roadtrip" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save place"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Attach media to {selected?.name}</DialogTitle>
            <DialogDescription>Select photos or videos from your archive.</DialogDescription>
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
            <Button variant="outline" onClick={() => setPickerOpen(false)}>Cancel</Button>
            <Button onClick={linkMedia} disabled={pickedIds.size === 0}>Attach ({pickedIds.size})</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
