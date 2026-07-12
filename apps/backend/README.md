# SJTU Knowledge Mock API

From `apps/backend`, install the development dependencies and run the mock API:

```bash
uv sync --group dev
uv run uvicorn main:app --reload
```

Run its contract tests with:

```bash
uv run pytest
```
