import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

BackupExportType = Literal[
    "full_archive",
    "album",
    "journals",
    "calendar",
    "documents",
    "metadata",
]

BackupJobStatus = Literal["pending", "processing", "completed", "failed"]


class BackupCreateRequest(BaseModel):
    export_type: BackupExportType
    album_id: uuid.UUID | None = None
    include_media: bool = True
    include_documents: bool = True
    include_vault_ciphertext: bool = False
    include_trash: bool = False


class BackupJobResponse(BaseModel):
    id: uuid.UUID
    export_type: BackupExportType
    status: BackupJobStatus
    label: str
    options: dict = Field(default_factory=dict)
    filename: str | None = None
    mime_type: str | None = None
    file_size_bytes: int = 0
    item_counts: dict[str, int] = Field(default_factory=dict)
    sha256_checksum: str | None = None
    error_message: str | None = None
    download_url: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    expires_at: datetime | None = None


class StorageCategoryBreakdown(BaseModel):
    photos_bytes: int = 0
    videos_bytes: int = 0
    thumbnails_bytes: int = 0
    documents_bytes: int = 0
    avatars_bytes: int = 0
    trash_bytes: int = 0
    exports_bytes: int = 0
    used_bytes: int = 0
    quota_bytes: int = 0
    used_percentage: float = 0.0


class BackupOverviewResponse(BaseModel):
    storage: StorageCategoryBreakdown
    counts: dict[str, int] = Field(default_factory=dict)
    storage_provider: str
    s3_configured: bool
    last_completed_backup_at: datetime | None = None
    active_exports_count: int = 0
    trash_retention_days: int = 30


class BackupInspectResponse(BaseModel):
    valid: bool
    format_version: str | None = None
    exported_at: str | None = None
    export_type: str | None = None
    file_count: int = 0
    total_uncompressed_bytes: int = 0
    sha256_checksum: str
    manifest_counts: dict[str, int] = Field(default_factory=dict)
    restorable_counts: dict[str, int] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class BackupRestoreResponse(BaseModel):
    restored_journals: int = 0
    restored_events: int = 0
    restored_places: int = 0
    restored_people: int = 0
    skipped_duplicates: int = 0
    warnings: list[str] = Field(default_factory=list)
