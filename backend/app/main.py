from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import (
    admin,
    albums,
    auth,
    backups,
    calendar,
    dashboard,
    documents,
    health,
    journals,
    letters,
    media,
    memories,
    notifications,
    people,
    places,
    recap,
    search,
    sharing,
    trash,
    users,
    vault,
)
from app.core.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=f"{settings.APP_NAME} API",
        description="Your life, your stories, your memories — kept forever.",
        version=settings.APP_VERSION,
        docs_url="/docs",
        redoc_url="/redoc",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    prefix = settings.API_V1_PREFIX
    app.include_router(health.router, prefix=prefix)
    app.include_router(auth.router, prefix=prefix)
    app.include_router(users.router, prefix=prefix)
    app.include_router(dashboard.router, prefix=prefix)
    app.include_router(media.router, prefix=prefix)
    app.include_router(albums.router, prefix=prefix)
    app.include_router(journals.router, prefix=prefix)
    app.include_router(calendar.router, prefix=prefix)
    app.include_router(memories.router, prefix=prefix)
    app.include_router(people.router, prefix=prefix)
    app.include_router(places.router, prefix=prefix)
    app.include_router(letters.router, prefix=prefix)
    app.include_router(documents.router, prefix=prefix)
    app.include_router(recap.router, prefix=prefix)
    app.include_router(backups.router, prefix=prefix)
    app.include_router(sharing.router, prefix=prefix)
    app.include_router(notifications.router, prefix=prefix)
    app.include_router(vault.router, prefix=prefix)
    app.include_router(trash.router, prefix=prefix)
    app.include_router(search.router, prefix=prefix)
    app.include_router(admin.router, prefix=prefix)

    @app.get("/")
    def root() -> dict[str, str]:
        return {
            "app": settings.APP_NAME,
            "tagline": "Your life, your stories, your memories — kept forever.",
            "docs": "/docs",
            "health": f"{prefix}/health",
        }

    return app


app = create_app()
