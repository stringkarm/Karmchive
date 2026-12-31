import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.database import get_db
from app.core.security import ensure_utc, generate_opaque_token, utcnow
from app.models.archive import Album, AlbumMedia, MediaItem
from app.models.collaboration import AlbumCollaborator, AlbumShareLink
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.collaboration import (
    AlbumSharingSettingsResponse,
    CollaboratorInviteRequest,
    CollaboratorResponse,
    CollaboratorUpdateRequest,
    InvitationRespondRequest,
    PublicSharedAlbumResponse,
    SharedAlbumAddMediaRequest,
    SharedAlbumDetailResponse,
    SharedAlbumMediaItem,
    SharedWithMeItem,
    ShareLinkCreateRequest,
    ShareLinkResponse,
)
from app.services.media_service import build_signed_media_url, resolve_album_cover_url
from app.services.notification_service import create_notification_if_enabled
from app.services.user_service import log_activity

router = APIRouter(prefix="/sharing", tags=["Sharing & Collaboration"])


def _user_display_name(user: User | None) -> str:
    if not user:
        return "KARMCHIVE member"
    if user.profile and user.profile.display_name:
        return user.profile.display_name
    return user.email.split("@")[0]


def _get_owned_album(db: Session, user: User, album_id: uuid.UUID) -> Album:
    album = (
        db.query(Album)
        .filter(Album.id == album_id, Album.user_id == user.id, Album.deleted_at.is_(None))
        .first()
    )
    if not album:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Album not found.")
    return album


def _serialize_collaborator(db: Session, collab: AlbumCollaborator) -> CollaboratorResponse:
    invited_user = (
        db.query(User).filter(User.id == collab.invited_user_id).first()
        if collab.invited_user_id
        else None
    )
    return CollaboratorResponse(
        id=collab.id,
        album_id=collab.album_id,
        invited_email=collab.invited_email,
        invited_display_name=_user_display_name(invited_user) if invited_user else None,
        role=collab.role,  # type: ignore[arg-type]
        status=collab.status,  # type: ignore[arg-type]
        invited_at=ensure_utc(collab.invited_at),
        responded_at=ensure_utc(collab.responded_at) if collab.responded_at else None,
    )


def _serialize_link(link: AlbumShareLink) -> ShareLinkResponse:
    now = utcnow()
    is_active = link.revoked_at is None and ensure_utc(link.expires_at) > now
    return ShareLinkResponse(
        id=link.id,
        album_id=link.album_id,
        token=link.token,
        share_url=f"/shared/album/{link.token}",
        label=link.label,
        allow_download=bool(link.allow_download),
        expires_at=ensure_utc(link.expires_at),
        revoked_at=ensure_utc(link.revoked_at) if link.revoked_at else None,
        is_active=is_active,
        view_count=int(link.view_count or 0),
        created_at=ensure_utc(link.created_at),
    )


def _build_shared_album_media(
    db: Session,
    album: Album,
    *,
    viewer_user_id: uuid.UUID | None,
    viewer_role: str,
    allow_download: bool,
) -> list[SharedAlbumMediaItem]:
    rows = (
        db.query(MediaItem)
        .join(AlbumMedia, AlbumMedia.media_id == MediaItem.id)
        .filter(AlbumMedia.album_id == album.id, MediaItem.deleted_at.is_(None))
        .order_by(AlbumMedia.position.asc(), AlbumMedia.added_at.asc())
        .all()
    )
    user_cache: dict[uuid.UUID, str] = {}
    items: list[SharedAlbumMediaItem] = []
    for m in rows:
        if m.user_id not in user_cache:
            owner = db.query(User).filter(User.id == m.user_id).first()
            user_cache[m.user_id] = _user_display_name(owner)
        thumb_url = (
            build_signed_media_url(m.id, m.user_id, "thumbnail")
            if m.thumbnail_key
            else (build_signed_media_url(m.id, m.user_id, "original") if m.media_type == "photo" else None)
        )
        preview_url = (
            build_signed_media_url(m.id, m.user_id, "preview")
            if m.preview_key
            else (
                build_signed_media_url(m.id, m.user_id, "original")
                if m.media_type == "photo"
                else build_signed_media_url(m.id, m.user_id, "stream")
            )
        )
        download_url = build_signed_media_url(m.id, m.user_id, "download") if allow_download else None
        can_remove = bool(
            viewer_user_id is not None
            and viewer_role == "editor"
            and m.user_id == viewer_user_id
        )
        items.append(
            SharedAlbumMediaItem(
                id=m.id,
                media_type=m.media_type,  # type: ignore[arg-type]
                original_filename=m.original_filename,
                caption=m.caption,
                description=m.description,
                tags=list(m.tags or []),
                taken_at=ensure_utc(m.taken_at) if m.taken_at else None,
                location_label=m.location_label,
                thumbnail_url=thumb_url,
                preview_url=preview_url,
                download_url=download_url,
                contributor_display_name=user_cache[m.user_id],
                can_remove=can_remove,
            )
        )
    return items


def _serialize_shared_with_me(db: Session, collab: AlbumCollaborator) -> SharedWithMeItem | None:
    album = db.query(Album).filter(Album.id == collab.album_id, Album.deleted_at.is_(None)).first()
    if not album:
        return None
    owner = db.query(User).filter(User.id == album.user_id).first()
    media_count, cover_url = resolve_album_cover_url(db, album)
    return SharedWithMeItem(
        collaborator_id=collab.id,
        album_id=album.id,
        album_title=album.title,
        album_category=album.category,
        album_description=album.description,
        cover_url=cover_url,
        media_count=media_count,
        owner_display_name=_user_display_name(owner),
        role=collab.role,  # type: ignore[arg-type]
        status=collab.status,  # type: ignore[arg-type]
        invited_at=ensure_utc(collab.invited_at),
    )


def _get_accepted_collab(db: Session, user: User, album_id: uuid.UUID) -> tuple[Album, AlbumCollaborator]:
    collab = (
        db.query(AlbumCollaborator)
        .filter(
            AlbumCollaborator.album_id == album_id,
            AlbumCollaborator.invited_user_id == user.id,
            AlbumCollaborator.status == "accepted",
        )
        .first()
    )
    if not collab:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared album not found.")
    album = db.query(Album).filter(Album.id == album_id, Album.deleted_at.is_(None)).first()
    if not album:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared album not found.")
    return album, collab


# ---------- Owner sharing management ----------

@router.get("/albums/{album_id}", response_model=AlbumSharingSettingsResponse)
def get_album_sharing_settings(
    album_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlbumSharingSettingsResponse:
    album = _get_owned_album(db, user, album_id)
    collabs = (
        db.query(AlbumCollaborator)
        .filter(AlbumCollaborator.album_id == album.id, AlbumCollaborator.status != "revoked")
        .order_by(AlbumCollaborator.invited_at.desc())
        .all()
    )
    links = (
        db.query(AlbumShareLink)
        .filter(AlbumShareLink.album_id == album.id)
        .order_by(AlbumShareLink.created_at.desc())
        .all()
    )
    return AlbumSharingSettingsResponse(
        album_id=album.id,
        album_title=album.title,
        collaborators=[_serialize_collaborator(db, c) for c in collabs],
        links=[_serialize_link(l) for l in links],
    )


@router.post("/albums/{album_id}/collaborators", response_model=CollaboratorResponse, status_code=status.HTTP_201_CREATED)
def invite_collaborator(
    album_id: uuid.UUID,
    body: CollaboratorInviteRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CollaboratorResponse:
    album = _get_owned_album(db, user, album_id)
    email = str(body.email).strip().lower()
    if email == user.email.lower():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You already own this album.")

    invited_user = db.query(User).filter(User.email == email).first()
    existing = (
        db.query(AlbumCollaborator)
        .filter(AlbumCollaborator.album_id == album.id, AlbumCollaborator.invited_email == email)
        .first()
    )
    if existing:
        existing.role = body.role
        existing.status = "pending" if existing.status == "revoked" else existing.status
        existing.invited_user_id = invited_user.id if invited_user else existing.invited_user_id
        existing.invited_at = utcnow()
        if existing.status == "pending":
            existing.responded_at = None
        collab = existing
    else:
        collab = AlbumCollaborator(
            album_id=album.id,
            owner_user_id=user.id,
            invited_user_id=invited_user.id if invited_user else None,
            invited_email=email,
            role=body.role,
            status="pending",
            invited_at=utcnow(),
        )
        db.add(collab)

    db.flush()
    if invited_user and collab.status == "pending":
        create_notification_if_enabled(
            db,
            invited_user,
            category="shared_invite",
            title=f"Album invitation: {album.title}",
            message=f"{_user_display_name(user)} invited you as a {collab.role}.",
            action_url="/albums?tab=shared",
            dedupe_key=f"album_invite:{collab.id}",
        )

    log_activity(
        db,
        user_id=user.id,
        action="album.collaborator_invited",
        entity_type="album",
        entity_id=str(album.id),
        summary=f"Invited {email} as {body.role} on “{album.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(collab)
    return _serialize_collaborator(db, collab)


@router.patch("/albums/{album_id}/collaborators/{collab_id}", response_model=CollaboratorResponse)
def update_collaborator_role(
    album_id: uuid.UUID,
    collab_id: uuid.UUID,
    body: CollaboratorUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CollaboratorResponse:
    album = _get_owned_album(db, user, album_id)
    collab = (
        db.query(AlbumCollaborator)
        .filter(
            AlbumCollaborator.id == collab_id,
            AlbumCollaborator.album_id == album.id,
            AlbumCollaborator.status != "revoked",
        )
        .first()
    )
    if not collab:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collaborator not found.")
    collab.role = body.role
    db.commit()
    db.refresh(collab)
    return _serialize_collaborator(db, collab)


@router.delete("/albums/{album_id}/collaborators/{collab_id}", response_model=MessageResponse)
def revoke_collaborator(
    album_id: uuid.UUID,
    collab_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    album = _get_owned_album(db, user, album_id)
    collab = (
        db.query(AlbumCollaborator)
        .filter(AlbumCollaborator.id == collab_id, AlbumCollaborator.album_id == album.id)
        .first()
    )
    if not collab:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collaborator not found.")
    collab.status = "revoked"
    collab.responded_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="album.collaborator_revoked",
        entity_type="album",
        entity_id=str(album.id),
        summary=f"Revoked {collab.invited_email} from “{album.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Collaborator access revoked.")


@router.post("/albums/{album_id}/links", response_model=ShareLinkResponse, status_code=status.HTTP_201_CREATED)
def create_share_link(
    album_id: uuid.UUID,
    body: ShareLinkCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ShareLinkResponse:
    album = _get_owned_album(db, user, album_id)
    link = AlbumShareLink(
        album_id=album.id,
        owner_user_id=user.id,
        token=generate_opaque_token(24),
        label=body.label.strip()[:120] if body.label else None,
        allow_download=bool(body.allow_download),
        expires_at=utcnow() + timedelta(days=body.expires_in_days),
    )
    db.add(link)
    db.flush()
    log_activity(
        db,
        user_id=user.id,
        action="album.share_link_created",
        entity_type="album",
        entity_id=str(album.id),
        summary=f"Created expiring share link ({body.expires_in_days}d) for “{album.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(link)
    return _serialize_link(link)


@router.delete("/albums/{album_id}/links/{link_id}", response_model=MessageResponse)
def revoke_share_link(
    album_id: uuid.UUID,
    link_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    album = _get_owned_album(db, user, album_id)
    link = (
        db.query(AlbumShareLink)
        .filter(AlbumShareLink.id == link_id, AlbumShareLink.album_id == album.id)
        .first()
    )
    if not link:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")
    link.revoked_at = utcnow()
    log_activity(
        db,
        user_id=user.id,
        action="album.share_link_revoked",
        entity_type="album",
        entity_id=str(album.id),
        summary=f"Revoked share link for “{album.title}”",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Share link revoked.")


# ---------- Collaborator access ----------

@router.get("/shared-with-me", response_model=list[SharedWithMeItem])
def list_shared_with_me(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[SharedWithMeItem]:
    collabs = (
        db.query(AlbumCollaborator)
        .filter(
            AlbumCollaborator.status.in_(("pending", "accepted")),
            (AlbumCollaborator.invited_user_id == user.id)
            | (AlbumCollaborator.invited_email == user.email.lower()),
        )
        .order_by(AlbumCollaborator.invited_at.desc())
        .all()
    )
    results: list[SharedWithMeItem] = []
    for c in collabs:
        if c.invited_user_id is None:
            c.invited_user_id = user.id
        ser = _serialize_shared_with_me(db, c)
        if ser:
            results.append(ser)
    db.commit()
    return results


@router.post("/invitations/{collab_id}/respond")
def respond_to_invitation(
    collab_id: uuid.UUID,
    body: InvitationRespondRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    collab = (
        db.query(AlbumCollaborator)
        .filter(
            AlbumCollaborator.id == collab_id,
            AlbumCollaborator.status == "pending",
            (AlbumCollaborator.invited_user_id == user.id)
            | (AlbumCollaborator.invited_email == user.email.lower()),
        )
        .first()
    )
    if not collab:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation not found.")

    collab.invited_user_id = user.id
    collab.responded_at = utcnow()
    if body.action == "decline":
        collab.status = "revoked"
        db.commit()
        return MessageResponse(message="Invitation declined.")

    collab.status = "accepted"
    album = db.query(Album).filter(Album.id == collab.album_id, Album.deleted_at.is_(None)).first()
    if not album:
        collab.status = "revoked"
        db.commit()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared album is no longer available.")

    owner = db.query(User).filter(User.id == album.user_id).first()
    if owner:
        create_notification_if_enabled(
            db,
            owner,
            category="shared_invite",
            title=f"{_user_display_name(user)} joined “{album.title}”",
            message=f"Accepted your invitation as a {collab.role}.",
            action_url=f"/albums/{album.id}",
            dedupe_key=f"invite_accepted:{collab.id}",
        )
    db.commit()
    db.refresh(collab)
    ser = _serialize_shared_with_me(db, collab)
    return ser


@router.get("/shared-albums/{album_id}", response_model=SharedAlbumDetailResponse)
def get_shared_album_detail(
    album_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SharedAlbumDetailResponse:
    album, collab = _get_accepted_collab(db, user, album_id)
    owner = db.query(User).filter(User.id == album.user_id).first()
    media = _build_shared_album_media(
        db,
        album,
        viewer_user_id=user.id,
        viewer_role=collab.role,
        allow_download=True,
    )
    return SharedAlbumDetailResponse(
        album_id=album.id,
        title=album.title,
        description=album.description,
        category=album.category,
        event_date=album.event_date,
        location_label=album.location_label,
        tags=list(album.tags or []),
        owner_display_name=_user_display_name(owner),
        my_role=collab.role,  # type: ignore[arg-type]
        media_count=len(media),
        media=media,
    )


@router.post("/shared-albums/{album_id}/media", response_model=SharedAlbumDetailResponse)
def add_media_to_shared_album(
    album_id: uuid.UUID,
    body: SharedAlbumAddMediaRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SharedAlbumDetailResponse:
    album, collab = _get_accepted_collab(db, user, album_id)
    if collab.role != "editor":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only editors can add photos or videos to this shared album.",
        )

    existing_ids = {
        mid for (mid,) in db.query(AlbumMedia.media_id).filter(AlbumMedia.album_id == album.id).all()
    }
    max_pos = len(existing_ids)
    added = 0
    for mid in body.media_ids:
        if mid in existing_ids:
            continue
        owned_media = (
            db.query(MediaItem)
            .filter(MediaItem.id == mid, MediaItem.user_id == user.id, MediaItem.deleted_at.is_(None))
            .first()
        )
        if not owned_media:
            continue
        db.add(AlbumMedia(album_id=album.id, media_id=mid, position=max_pos + added))
        existing_ids.add(mid)
        added += 1

    if added > 0:
        album.updated_at = utcnow()
        log_activity(
            db,
            user_id=user.id,
            action="album.collaborative_media_added",
            entity_type="album",
            entity_id=str(album.id),
            summary=f"Contributed {added} item(s) to shared album “{album.title}”",
            ip_address=get_client_ip(request),
        )
    db.commit()
    return get_shared_album_detail(album_id, user, db)


@router.delete("/shared-albums/{album_id}/media/{media_id}", response_model=MessageResponse)
def remove_own_media_from_shared_album(
    album_id: uuid.UUID,
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    album, collab = _get_accepted_collab(db, user, album_id)
    if collab.role != "editor":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only editors can remove media they contributed.",
        )

    media_item = db.query(MediaItem).filter(MediaItem.id == media_id).first()
    if not media_item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found.")
    if media_item.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only remove photos or videos that you contributed.",
        )

    link = (
        db.query(AlbumMedia)
        .filter(AlbumMedia.album_id == album.id, AlbumMedia.media_id == media_id)
        .first()
    )
    if not link:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item is not in this shared album.")
    db.delete(link)
    db.commit()
    return MessageResponse(message="Removed your item from the shared album.")


# ---------- Public expiring private link ----------

@router.get("/links/{token}", response_model=PublicSharedAlbumResponse)
def get_public_shared_album(
    token: str,
    response: Response,
    db: Session = Depends(get_db),
) -> PublicSharedAlbumResponse:
    response.headers["Cache-Control"] = "no-store"
    link = db.query(AlbumShareLink).filter(AlbumShareLink.token == token).first()
    if not link or link.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared album link not found or revoked.")
    if ensure_utc(link.expires_at) <= utcnow():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This shared album link has expired.")

    album = db.query(Album).filter(Album.id == link.album_id, Album.deleted_at.is_(None)).first()
    if not album:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared album is no longer available.")

    link.view_count = int(link.view_count or 0) + 1
    db.commit()

    owner = db.query(User).filter(User.id == album.user_id).first()
    media = _build_shared_album_media(
        db,
        album,
        viewer_user_id=None,
        viewer_role="viewer",
        allow_download=bool(link.allow_download),
    )
    return PublicSharedAlbumResponse(
        title=album.title,
        description=album.description,
        category=album.category,
        event_date=album.event_date,
        location_label=album.location_label,
        owner_display_name=_user_display_name(owner),
        allow_download=bool(link.allow_download),
        expires_at=ensure_utc(link.expires_at),
        media_count=len(media),
        media=media,
    )
