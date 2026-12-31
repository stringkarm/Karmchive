import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Download,
  Eye,
  FileText,
  Lock,
  Pencil,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { apiRequest, ApiError } from "@/lib/api";
import type { DocumentItem, DocumentListResponse } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

const DOC_CATS = ["Certificates", "School", "Identification", "Receipts", "Financial", "Medical", "Legal", "Personal"];

export function DocumentsPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [categories, setCategories] = useState<string[]>(["All", ...DOC_CATS]);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [sort, setSort] = useState<"recent" | "name" | "size">("recent");

  // Upload dialog
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Personal");
  const [description, setDescription] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [isSensitive, setIsSensitive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [replacePromptOpen, setReplacePromptOpen] = useState(false);

  // Edit dialog
  const [editing, setEditing] = useState<DocumentItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCat, setEditCat] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editTags, setEditTags] = useState("");

  // Preview dialog
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (categoryFilter !== "All") params.set("category", categoryFilter);
      params.set("sort", sort);
      const resp = await apiRequest<DocumentListResponse>(`/documents?${params.toString()}`);
      setDocs(resp.items);
      setCategories(["All", ...resp.categories]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load documents.");
    } finally {
      setLoading(false);
    }
  }, [query, categoryFilter, sort]);

  useEffect(() => {
    const t = setTimeout(() => void loadDocs(), 150);
    return () => clearTimeout(t);
  }, [loadDocs]);

  const submitDocUpload = async (replaceExisting: boolean) => {
    if (!file) {
      toast.error("Please select a file.");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (title.trim()) fd.append("title", title.trim());
      fd.append("category", category.trim() || "Personal");
      if (description.trim()) fd.append("description", description.trim());
      if (tagsText.trim()) fd.append("tags", tagsText.trim());
      fd.append("is_sensitive", String(isSensitive));
      if (replaceExisting) fd.append("replace_existing", "true");
      await apiRequest("/documents/upload", { method: "POST", body: fd });
      toast.success(
        replaceExisting
          ? "Existing document replaced safely."
          : isSensitive
            ? "Document encrypted and stored safely."
            : "Document uploaded."
      );
      setReplacePromptOpen(false);
      setUploadOpen(false);
      setFile(null);
      setTitle("");
      setDescription("");
      setTagsText("");
      void loadDocs();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && !replaceExisting) {
        setReplacePromptOpen(true);
      } else {
        toast.error(err instanceof ApiError ? err.message : "Upload failed.");
      }
    } finally {
      setUploading(false);
    }
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    await submitDocUpload(false);
  };

  const handleUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      await apiRequest(`/documents/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle.trim(),
          category: editCat.trim() || "Personal",
          description: editDesc.trim() || null,
          tags: editTags.split(",").map((t) => t.trim()).filter(Boolean),
        }),
      });
      toast.success("Document updated.");
      setEditing(null);
      void loadDocs();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update document.");
    }
  };

  const trashDoc = async (doc: DocumentItem) => {
    try {
      await apiRequest(`/documents/${doc.id}`, { method: "DELETE" });
      toast.success("Moved to Trash.");
      void loadDocs();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete document.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Document Archive</h2>
          <p className="text-sm text-muted mt-0.5">
            Store certificates, IDs, receipts, PDFs, and essential records. Sensitive files are encrypted at rest.
          </p>
        </div>
        <Button size="sm" onClick={() => setUploadOpen(true)}>
          <Upload className="h-4 w-4" />
          Upload document
        </Button>
      </div>

      <div className="rounded-xl card-surface p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles, filenames, tags…" className="pl-9 h-9" />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as "recent" | "name" | "size")}
            className="ml-auto h-9 rounded-md border border-border bg-surface px-2.5 text-xs"
          >
            <option value="recent">Recently updated</option>
            <option value="name">Name (A–Z)</option>
            <option value="size">Largest size</option>
          </select>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={cn(
                "shrink-0 px-3 py-1 rounded-md text-xs font-medium border cursor-pointer",
                categoryFilter === cat ? "bg-accent-soft text-accent border-accent/40" : "bg-surface-muted text-muted border-border"
              )}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-44 rounded-xl bg-surface-muted animate-pulse border border-border" />
      ) : docs.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No documents stored yet"
          description="Keep important IDs, school records, certificates, and receipts safe and accessible from any device."
          action={<Button onClick={() => setUploadOpen(true)}>Upload first document</Button>}
          className="py-16"
        />
      ) : (
        <div className="rounded-xl card-surface divide-y divide-border/70">
          {docs.map((doc) => (
            <div key={doc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="h-11 w-11 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-foreground truncate">{doc.title}</p>
                    <Badge variant="muted" className="text-[10px]">{doc.category}</Badge>
                    {doc.is_encrypted && (
                      <Badge variant="success" className="text-[10px]">
                        <Lock className="h-2.5 w-2.5" />
                        Encrypted
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-subtle truncate">
                    {doc.original_filename} · {formatBytes(doc.file_size_bytes)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button size="sm" variant="outline" onClick={() => setPreviewDoc(doc)}>
                  <Eye className="h-3.5 w-3.5" />
                  Preview
                </Button>
                <a
                  href={doc.download_url}
                  download={doc.original_filename}
                  className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-md border border-border bg-surface hover:bg-surface-muted"
                  title="Download"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => {
                    setEditing(doc);
                    setEditTitle(doc.title);
                    setEditCat(doc.category);
                    setEditDesc(doc.description || "");
                    setEditTags((doc.tags || []).join(", "));
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button size="icon" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => trashDoc(doc)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Upload Dialog */}
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Upload Document</DialogTitle>
            <DialogDescription>PDF, images, TXT, CSV, Word, and Excel files up to 25 MB.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpload} className="space-y-4">
            <div
              onClick={() => fileRef.current?.click()}
              className="rounded-xl border-2 border-dashed border-border bg-surface-muted/40 p-6 text-center cursor-pointer hover:border-accent/50"
            >
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setFile(f);
                  if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ""));
                }}
              />
              <p className="text-sm font-medium text-foreground">
                {file ? `${file.name} (${formatBytes(file.size)})` : "Click to select a document"}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="doc-title">Title</Label>
                <Input id="doc-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Passport Scan" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="doc-cat">Category</Label>
                <Input id="doc-cat" list="doc-cat-list" value={category} onChange={(e) => setCategory(e.target.value)} />
                <datalist id="doc-cat-list">
                  {DOC_CATS.map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="doc-tags">Tags</Label>
              <Input id="doc-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="id, renewal, 2026" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="doc-desc">Description</Label>
              <Textarea id="doc-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="flex items-center justify-between rounded-lg bg-surface-muted/50 border border-border p-3">
              <div>
                <p className="text-sm font-medium">Encrypt at rest (Sensitive)</p>
                <p className="text-xs text-subtle">Authenticated Fernet encryption before saving to storage.</p>
              </div>
              <Switch checked={isSensitive} onCheckedChange={setIsSensitive} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={uploading || !file}>{uploading ? "Uploading…" : "Upload"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Document</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleUpdate} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Input value={editCat} onChange={(e) => setEditCat(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Tags</Label>
              <Input value={editTags} onChange={(e) => setEditTags(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit">Save changes</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Preview Dialog */}
      <Dialog open={Boolean(previewDoc)} onOpenChange={(o) => !o && setPreviewDoc(null)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{previewDoc?.title}</DialogTitle>
            <DialogDescription>{previewDoc?.original_filename}</DialogDescription>
          </DialogHeader>
          {previewDoc && previewDoc.mime_type.startsWith("image/") ? (
            <img src={previewDoc.preview_url} alt={previewDoc.title} className="max-h-[70vh] mx-auto rounded-lg" />
          ) : previewDoc && (previewDoc.mime_type === "application/pdf" || previewDoc.mime_type.startsWith("text/")) ? (
            <iframe
              src={previewDoc.preview_url}
              title={previewDoc.title}
              className="w-full h-[70vh] rounded-lg border border-border bg-white"
            />
          ) : (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm text-muted">Inline preview is not available for this file type.</p>
              <Button asChild>
                <a href={previewDoc?.download_url} download={previewDoc?.original_filename}>
                  <Download className="h-4 w-4" />
                  Download file
                </a>
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Duplicate Document Confirmation */}
      <Dialog open={replacePromptOpen} onOpenChange={setReplacePromptOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-xl">Document already exists</DialogTitle>
            <DialogDescription>
              A document named <strong>{file?.name}</strong> is already stored in your archive.
              Replace it with this version or skip uploading?
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button onClick={() => void submitDocUpload(true)} disabled={uploading}>
              {uploading ? "Replacing…" : "Replace existing document"}
            </Button>
            <Button
              variant="outline"
              onClick={() => setReplacePromptOpen(false)}
              disabled={uploading}
            >
              Skip duplicate
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
