sync:
    pnpm install
    uv sync --all-groups --all-packages --all-extras

frontend arg:
    pnpm --filter sjtu-knowledge-base-frontend dev {{ arg }}

backend:
    uv run --project unicorn apps/backend/main.py
