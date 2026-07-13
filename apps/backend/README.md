# SJTU Knowledge API

## Configure and run

From `apps/backend`, copy the example configuration and set an OpenAI-compatible provider:

```bash
cp .env.example .env
# Set OPENAI_API_KEY and OPENAI_MODEL; OPENAI_BASE_URL is optional.
uv sync --group dev
uv run uvicorn main:app --reload
```

Sessions and messages persist in SQLite at `./sjtu_knowledge.db` by default. Override it with `DATABASE_URL` (for example, a test-local `sqlite+aiosqlite:///./test.db`). Document and session routes work without OpenAI configuration; message streaming terminates with a `configuration_error` event until `OPENAI_API_KEY` and `OPENAI_MODEL` are set.

## API

- `GET /api/documents/{document_id}` returns the stable mocked document corpus.
- `GET|POST /api/sessions` lists or creates persisted sessions.
- `GET|PATCH|DELETE /api/sessions/{session_id}` loads, renames, or deletes a session.
- `POST /api/sessions/{session_id}/messages` emits `start`, `delta`, `complete`, and `error` SSE events.

## Tests

```bash
uv run pytest
```
