sync:
    pnpm install
    uv sync --all-groups --all-packages --all-extras

frontend arg:
    pnpm --filter sjtu-knowledge-base-frontend dev {{ arg }}

[working-directory("apps/backend")]
backend:
    uv run main.py --reload
