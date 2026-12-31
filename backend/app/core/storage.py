import mimetypes
import os
from abc import ABC, abstractmethod
from collections.abc import Iterator
from pathlib import Path
from typing import Literal
from urllib.parse import quote

from app.core.config import get_settings

BucketKind = Literal["originals", "thumbnails"]


class StorageError(RuntimeError):
    """Raised when an object storage operation fails."""


class StorageProvider(ABC):
    """Abstract storage backend with separate buckets for originals and thumbnails."""

    @abstractmethod
    def put_object(self, bucket_kind: BucketKind, key: str, data: bytes, content_type: str) -> None:
        """Persist bytes under bucket_kind/key."""

    @abstractmethod
    def get_object(self, bucket_kind: BucketKind, key: str) -> tuple[bytes, str]:
        """Return (bytes, content_type) for bucket_kind/key."""

    @abstractmethod
    def delete_object(self, bucket_kind: BucketKind, key: str) -> None:
        """Delete bucket_kind/key if present."""

    @abstractmethod
    def exists(self, bucket_kind: BucketKind, key: str) -> bool:
        """Return True if bucket_kind/key exists."""

    @abstractmethod
    def head_object(self, bucket_kind: BucketKind, key: str) -> int | None:
        """Return stored object size in bytes, or None if missing."""

    def get_range(self, bucket_kind: BucketKind, key: str, start: int, end: int) -> tuple[bytes, str]:
        """Return (bytes[start:end+1], content_type) for byte-range streaming."""
        data, content_type = self.get_object(bucket_kind, key)
        return data[start : end + 1], content_type

    def iter_object(
        self,
        bucket_kind: BucketKind,
        key: str,
        chunk_size: int = 65536,
    ) -> tuple[Iterator[bytes], str, int | None]:
        """Return (chunk_iterator, content_type, content_length) for streaming responses."""
        data, content_type = self.get_object(bucket_kind, key)
        total = len(data)

        def _gen() -> Iterator[bytes]:
            for offset in range(0, total, chunk_size):
                yield data[offset : offset + chunk_size]

        return _gen(), content_type, total


def _validate_key(key: str) -> str:
    cleaned = key.replace("\\", "/").lstrip("/")
    if not cleaned or ".." in cleaned.split("/"):
        raise StorageError("Invalid storage object key.")
    return cleaned


class LocalStorageProvider(StorageProvider):
    """Filesystem storage provider separating originals/ and thumbnails/ directories."""

    def __init__(self, base_path: Path) -> None:
        self.base_path = base_path.resolve()
        (self.base_path / "originals").mkdir(parents=True, exist_ok=True)
        (self.base_path / "thumbnails").mkdir(parents=True, exist_ok=True)

    def _resolve_path(self, bucket_kind: BucketKind, key: str) -> Path:
        safe_key = _validate_key(key)
        bucket_dir = (self.base_path / bucket_kind).resolve()
        target = (bucket_dir / safe_key).resolve()
        if not str(target).startswith(str(bucket_dir)):
            raise StorageError("Resolved path escapes storage bucket root.")
        return target

    def put_object(self, bucket_kind: BucketKind, key: str, data: bytes, content_type: str) -> None:
        target = self._resolve_path(bucket_kind, key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        meta_path = target.with_suffix(target.suffix + ".ctype")
        meta_path.write_text(content_type, encoding="utf-8")

    def get_object(self, bucket_kind: BucketKind, key: str) -> tuple[bytes, str]:
        target = self._resolve_path(bucket_kind, key)
        if not target.exists():
            raise FileNotFoundError(f"Storage object not found: {bucket_kind}/{key}")
        meta_path = target.with_suffix(target.suffix + ".ctype")
        if meta_path.exists():
            content_type = meta_path.read_text(encoding="utf-8").strip()
        else:
            guessed, _ = mimetypes.guess_type(target.name)
            content_type = guessed or "application/octet-stream"
        return target.read_bytes(), content_type

    def delete_object(self, bucket_kind: BucketKind, key: str) -> None:
        target = self._resolve_path(bucket_kind, key)
        if target.exists():
            target.unlink()
        meta_path = target.with_suffix(target.suffix + ".ctype")
        if meta_path.exists():
            meta_path.unlink()

    def exists(self, bucket_kind: BucketKind, key: str) -> bool:
        return self._resolve_path(bucket_kind, key).exists()

    def head_object(self, bucket_kind: BucketKind, key: str) -> int | None:
        target = self._resolve_path(bucket_kind, key)
        if not target.exists():
            return None
        return target.stat().st_size

    def get_range(self, bucket_kind: BucketKind, key: str, start: int, end: int) -> tuple[bytes, str]:
        target = self._resolve_path(bucket_kind, key)
        if not target.exists():
            raise FileNotFoundError(f"Storage object not found: {bucket_kind}/{key}")
        meta_path = target.with_suffix(target.suffix + ".ctype")
        if meta_path.exists():
            content_type = meta_path.read_text(encoding="utf-8").strip()
        else:
            guessed, _ = mimetypes.guess_type(target.name)
            content_type = guessed or "application/octet-stream"
        length = max(0, end - start + 1)
        with target.open("rb") as fh:
            fh.seek(start)
            return fh.read(length), content_type


class S3StorageProvider(StorageProvider):
    """S3-compatible object storage provider (AWS S3, MinIO, Cloudflare R2, Backblaze B2)."""

    def __init__(
        self,
        endpoint_url: str | None,
        access_key: str | None,
        secret_key: str | None,
        region: str,
        bucket_originals: str,
        bucket_thumbnails: str,
    ) -> None:
        try:
            import boto3
            from botocore.config import Config
        except ImportError as exc:
            raise StorageError("boto3 is required for S3 storage provider.") from exc

        self.buckets: dict[BucketKind, str] = {
            "originals": bucket_originals,
            "thumbnails": bucket_thumbnails,
        }
        self.client = boto3.client(
            "s3",
            endpoint_url=endpoint_url or None,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name=region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )

    def _bucket(self, bucket_kind: BucketKind) -> str:
        return self.buckets[bucket_kind]

    def put_object(self, bucket_kind: BucketKind, key: str, data: bytes, content_type: str) -> None:
        safe_key = _validate_key(key)
        self.client.put_object(
            Bucket=self._bucket(bucket_kind),
            Key=safe_key,
            Body=data,
            ContentType=content_type,
        )

    def get_object(self, bucket_kind: BucketKind, key: str) -> tuple[bytes, str]:
        safe_key = _validate_key(key)
        response = self.client.get_object(Bucket=self._bucket(bucket_kind), Key=safe_key)
        data = response["Body"].read()
        content_type = response.get("ContentType") or "application/octet-stream"
        return data, content_type

    def delete_object(self, bucket_kind: BucketKind, key: str) -> None:
        safe_key = _validate_key(key)
        self.client.delete_object(Bucket=self._bucket(bucket_kind), Key=safe_key)

    def exists(self, bucket_kind: BucketKind, key: str) -> bool:
        from botocore.exceptions import ClientError

        safe_key = _validate_key(key)
        try:
            self.client.head_object(Bucket=self._bucket(bucket_kind), Key=safe_key)
            return True
        except ClientError:
            return False

    def head_object(self, bucket_kind: BucketKind, key: str) -> int | None:
        from botocore.exceptions import ClientError

        safe_key = _validate_key(key)
        try:
            resp = self.client.head_object(Bucket=self._bucket(bucket_kind), Key=safe_key)
            return int(resp["ContentLength"])
        except ClientError:
            return None

    def get_range(self, bucket_kind: BucketKind, key: str, start: int, end: int) -> tuple[bytes, str]:
        safe_key = _validate_key(key)
        response = self.client.get_object(
            Bucket=self._bucket(bucket_kind),
            Key=safe_key,
            Range=f"bytes={start}-{end}",
        )
        data = response["Body"].read()
        content_type = response.get("ContentType") or "application/octet-stream"
        return data, content_type


class VercelBlobStorageProvider(StorageProvider):
    """Private Vercel Blob object storage provider with originals/ and thumbnails/ prefixes."""

    def __init__(self) -> None:
        try:
            from vercel.blob import BlobNotFoundError
            from vercel.blob import sync as blob_sync
        except ImportError as exc:
            raise StorageError("The 'vercel' package is required for vercel_blob storage.") from exc

        self._blob_sync = blob_sync
        self._not_found_error = BlobNotFoundError

    def _pathname(self, bucket_kind: BucketKind, key: str) -> str:
        safe_key = _validate_key(key)
        return f"{bucket_kind}/{safe_key}"

    def put_object(self, bucket_kind: BucketKind, key: str, data: bytes, content_type: str) -> None:
        pathname = self._pathname(bucket_kind, key)
        self._blob_sync.put_blob(
            pathname,
            data,
            access="private",
            content_length=len(data),
            content_type=content_type,
            add_random_suffix=False,
            allow_overwrite=True,
        )

    def get_object(self, bucket_kind: BucketKind, key: str) -> tuple[bytes, str]:
        pathname = self._pathname(bucket_kind, key)
        try:
            result = self._blob_sync.get_blob(pathname, access="private")
        except self._not_found_error as exc:
            raise FileNotFoundError(f"Storage object not found: {pathname}") from exc
        content_type = result.metadata.content_type
        if not content_type:
            guessed, _ = mimetypes.guess_type(pathname)
            content_type = guessed or "application/octet-stream"
        return result.body, content_type

    def delete_object(self, bucket_kind: BucketKind, key: str) -> None:
        pathname = self._pathname(bucket_kind, key)
        try:
            self._blob_sync.delete_blob(pathname)
        except self._not_found_error:
            return

    def exists(self, bucket_kind: BucketKind, key: str) -> bool:
        pathname = self._pathname(bucket_kind, key)
        try:
            self._blob_sync.head_blob(pathname)
            return True
        except self._not_found_error:
            return False

    def head_object(self, bucket_kind: BucketKind, key: str) -> int | None:
        pathname = self._pathname(bucket_kind, key)
        try:
            info = self._blob_sync.head_blob(pathname)
            return int(info.size)
        except self._not_found_error:
            return None

    def get_range(self, bucket_kind: BucketKind, key: str, start: int, end: int) -> tuple[bytes, str]:
        pathname = self._pathname(bucket_kind, key)
        token = (os.getenv("BLOB_READ_WRITE_TOKEN") or os.getenv("VERCEL_BLOB_READ_WRITE_TOKEN") or "").strip()
        if token.startswith("vercel_blob_rw_"):
            parts = token.split("_")
            if len(parts) >= 5 and parts[3]:
                store_id = parts[3].removeprefix("store_").lower()
                url = f"https://{store_id}.private.blob.vercel-storage.com/{quote(pathname, safe='/')}"
                try:
                    import httpx

                    resp = httpx.get(
                        url,
                        headers={
                            "Authorization": f"Bearer {token}",
                            "Range": f"bytes={start}-{end}",
                        },
                        timeout=30.0,
                        follow_redirects=False,
                    )
                    if resp.status_code == 404:
                        raise FileNotFoundError(f"Storage object not found: {pathname}")
                    if resp.status_code in (200, 206):
                        content_type = resp.headers.get("content-type")
                        if not content_type:
                            guessed, _ = mimetypes.guess_type(pathname)
                            content_type = guessed or "application/octet-stream"
                        body = resp.content
                        if resp.status_code == 200:
                            body = body[start : end + 1]
                        return body, content_type
                except FileNotFoundError:
                    raise
                except Exception:
                    pass
        # Fallback if token format unavailable or direct range failed
        data, content_type = self.get_object(bucket_kind, key)
        return data[start : end + 1], content_type

    def iter_object(
        self,
        bucket_kind: BucketKind,
        key: str,
        chunk_size: int = 65536,
    ) -> tuple[Iterator[bytes], str, int | None]:
        pathname = self._pathname(bucket_kind, key)
        try:
            head = self._blob_sync.head_blob(pathname)
        except self._not_found_error as exc:
            raise FileNotFoundError(f"Storage object not found: {pathname}") from exc

        content_type = head.content_type
        if not content_type:
            guessed, _ = mimetypes.guess_type(pathname)
            content_type = guessed or "application/octet-stream"
        total = int(head.size)

        def _gen() -> Iterator[bytes]:
            with self._blob_sync.stream_blob(pathname, access="private") as download:
                for chunk in download:
                    if chunk:
                        yield chunk

        return _gen(), content_type, total


_storage_instance: StorageProvider | None = None


def get_storage_provider() -> StorageProvider:
    """Return the configured StorageProvider singleton."""
    global _storage_instance
    if _storage_instance is None:
        settings = get_settings()
        use_vercel_blob = settings.STORAGE_PROVIDER == "vercel_blob" or (
            bool(os.getenv("VERCEL"))
            and settings.STORAGE_PROVIDER == "local"
            and bool(os.getenv("BLOB_READ_WRITE_TOKEN") or os.getenv("BLOB_STORE_ID"))
        )
        if use_vercel_blob:
            _storage_instance = VercelBlobStorageProvider()
        elif settings.STORAGE_PROVIDER == "s3":
            _storage_instance = S3StorageProvider(
                endpoint_url=settings.S3_ENDPOINT_URL,
                access_key=settings.S3_ACCESS_KEY,
                secret_key=settings.S3_SECRET_KEY,
                region=settings.S3_REGION,
                bucket_originals=settings.S3_BUCKET_ORIGINALS,
                bucket_thumbnails=settings.S3_BUCKET_THUMBNAILS,
            )
        else:
            _storage_instance = LocalStorageProvider(settings.local_storage_dir)
    return _storage_instance


def set_storage_provider(provider: StorageProvider | None) -> None:
    """Override the storage provider (primarily for tests)."""
    global _storage_instance
    _storage_instance = provider
