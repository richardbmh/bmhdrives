"""Talks to the BmhDrives server's integration API."""
from __future__ import annotations

import asyncio
from typing import Any

import aiohttp


class BmhdrivesError(Exception):
    """The server refused or could not be reached."""


class BmhdrivesAuthError(BmhdrivesError):
    """The API key was refused."""


class BmhdrivesAsleepError(BmhdrivesError):
    """The drive is spun down: send the request again with wake=True to go ahead."""


class BmhdrivesClient:
    def __init__(self, session: aiohttp.ClientSession, url: str, api_key: str, verify_ssl: bool = True) -> None:
        self._session = session
        self.url = url.rstrip("/")
        self._key = api_key
        # None = aiohttp's normal certificate check; False only when the user allowed
        # a self-signed certificate for this server.
        self.ssl: bool | None = None if verify_ssl else False

    async def get_state(self, since: int | None = None) -> dict[str, Any]:
        return await self._request("GET", "/api/integration/state" + (f"?since={since}" if since else ""))

    async def post(self, path: str, body: dict[str, Any] | None = None) -> Any:
        return await self._request("POST", f"/api/integration/{path}", body or {})

    async def _request(self, method: str, path: str, body: dict | None = None) -> Any:
        try:
            async with self._session.request(
                method, self.url + path, json=body,
                headers={"Authorization": f"Bearer {self._key}"},
                timeout=aiohttp.ClientTimeout(total=20), ssl=self.ssl,
            ) as resp:
                text = await resp.text()
                try:
                    data = await resp.json(content_type=None) if text else None
                except ValueError:
                    data = None
                if resp.status in (401, 403):
                    raise BmhdrivesAuthError((data or {}).get("error") if isinstance(data, dict) else "API key refused")
                if resp.status == 409 and isinstance(data, dict) and data.get("confirm") == "wake":
                    raise BmhdrivesAsleepError(data.get("error") or "The drive is spun down.")
                if resp.status >= 400:
                    msg = (data or {}).get("error") if isinstance(data, dict) else None
                    raise BmhdrivesError(msg or f"BmhDrives answered {resp.status}")
                return data
        except (aiohttp.ClientError, asyncio.TimeoutError) as err:
            raise BmhdrivesError(f"Cannot reach BmhDrives at {self.url}: {err}") from err
