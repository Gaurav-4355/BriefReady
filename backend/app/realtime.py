"""Real-time WebSocket hub per project with member presence and graceful shutdown."""

import asyncio
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from fastapi import WebSocket


@dataclass
class ConnectedClient:
    websocket: WebSocket
    user_id: str
    name: str
    avatar_url: str | None = None


class ProjectConnectionManager:
    """Tracks live project board WebSocket connections and broadcasts updates."""

    def __init__(self) -> None:
        self._rooms: dict[str, list[ConnectedClient]] = defaultdict(list)
        self._loop: asyncio.AbstractEventLoop | None = None

    async def connect(
        self,
        project_id: str,
        websocket: WebSocket,
        *,
        user_id: str,
        name: str,
        avatar_url: str | None = None,
    ) -> None:
        self._loop = asyncio.get_running_loop()
        await websocket.accept()
        self._rooms[project_id].append(
            ConnectedClient(
                websocket=websocket,
                user_id=user_id,
                name=name,
                avatar_url=avatar_url,
            )
        )
        await self.broadcast_async(
            project_id,
            {
                "type": "presence.updated",
                "project_id": project_id,
                "presence": self.get_presence(project_id),
            },
        )

    async def disconnect(self, project_id: str, websocket: WebSocket) -> None:
        clients = self._rooms.get(project_id, [])
        self._rooms[project_id] = [c for c in clients if c.websocket is not websocket]
        if not self._rooms[project_id]:
            self._rooms.pop(project_id, None)
        else:
            await self.broadcast_async(
                project_id,
                {
                    "type": "presence.updated",
                    "project_id": project_id,
                    "presence": self.get_presence(project_id),
                },
            )

    def get_presence(self, project_id: str) -> list[dict[str, Any]]:
        seen: dict[str, dict[str, Any]] = {}
        for client in self._rooms.get(project_id, []):
            seen[client.user_id] = {
                "user_id": client.user_id,
                "name": client.name,
                "avatar_url": client.avatar_url,
            }
        return list(seen.values())

    async def broadcast_async(self, project_id: str, message: dict[str, Any]) -> None:
        clients = list(self._rooms.get(project_id, []))
        stale: list[WebSocket] = []
        for client in clients:
            try:
                await client.websocket.send_json(message)
            except Exception:
                stale.append(client.websocket)
        for ws in stale:
            await self.disconnect(project_id, ws)

    def notify_project(self, project_id: str, event_type: str, payload: dict[str, Any]) -> None:
        """Schedule a broadcast from synchronous FastAPI worker threads."""
        if not self._rooms.get(project_id):
            return
        if self._loop is None or self._loop.is_closed():
            return
        message = {
            "type": event_type,
            "project_id": project_id,
            "payload": payload,
            "presence": self.get_presence(project_id),
        }
        try:
            running_loop = asyncio.get_running_loop()
        except RuntimeError:
            running_loop = None

        if running_loop is self._loop:
            self._loop.create_task(self.broadcast_async(project_id, message))
        else:
            asyncio.run_coroutine_threadsafe(
                self.broadcast_async(project_id, message),
                self._loop,
            )

    async def close_all(self) -> None:
        """Gracefully close all open WebSockets during server shutdown."""
        for project_id, clients in list(self._rooms.items()):
            for client in clients:
                try:
                    await client.websocket.close(code=1001)
                except Exception:
                    pass
        self._rooms.clear()


manager = ProjectConnectionManager()
