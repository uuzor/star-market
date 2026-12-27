from pm_indexer.api import create_app


class StripApiPrefix:
    """Accept both /api/* from the Vercel route and /* inside FastAPI."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") in {"http", "websocket"}:
            path = scope.get("path", "")
            if path == "/api":
                scope["path"] = "/"
            elif path.startswith("/api/"):
                scope["path"] = path[4:]
        await self.app(scope, receive, send)


app = StripApiPrefix(create_app())
