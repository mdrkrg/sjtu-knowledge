from __future__ import annotations

from contextlib import asynccontextmanager

import uvicorn
from api.documents import router as documents_router
from api.sessions import router as sessions_router
from database import create_engine, create_session_factory
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from openai import AsyncOpenAI
from sessions.repository import Base
from settings import Settings, get_settings


def create_app(settings: Settings | None = None) -> FastAPI:
    app_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = create_engine(app_settings.database_url)
        app.state.engine = engine
        app.state.session_factory = create_session_factory(engine)
        app.state.settings = app_settings
        app.state.openai_client = (
            AsyncOpenAI(
                api_key=app_settings.openai_api_key.get_secret_value(),
                base_url=app_settings.openai_base_url,
            )
            if app_settings.openai_api_key
            else None
        )
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        yield
        await engine.dispose()

    app = FastAPI(title="SJTU Knowledge API", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(documents_router)
    app.include_router(sessions_router)
    return app


app = create_app()


def main() -> None:
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)


if __name__ == "__main__":
    main()
