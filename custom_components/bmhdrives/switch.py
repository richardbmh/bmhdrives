"""A switch for each self-test schedule in BmhDrives."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.exceptions import HomeAssistantError

from .client import BmhdrivesError
from .const import DOMAIN
from .entity import HubEntity, track_new


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]
    track_new(coordinator, async_add_entities, "schedules_by_id", lambda i: [ScheduleSwitch(coordinator, i)])


def _iso(ms: int | None) -> str | None:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat() if ms else None


class ScheduleSwitch(HubEntity, SwitchEntity):
    _attr_icon = "mdi:calendar-clock"

    def __init__(self, coordinator, schedule_id: str) -> None:
        super().__init__(coordinator, f"schedule_{schedule_id}")
        self._attr_translation_key = None
        self.schedule_id = schedule_id

    @property
    def schedule(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("schedules_by_id", {}).get(self.schedule_id, {})

    @property
    def name(self) -> str:
        return f"Schedule {self.schedule.get('name') or ''}".strip()

    @property
    def available(self) -> bool:
        return super().available and bool(self.schedule)

    @property
    def is_on(self) -> bool:
        return bool(self.schedule.get("enabled"))

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        s = self.schedule
        return {"test": s.get("kind"), "frequency": s.get("frequency"), "time": s.get("time"), "next_run": _iso(s.get("next_run")), "last_run": _iso(s.get("last_run")), "wakes_drives": bool(s.get("wake_drives")), "wakes_after_days": s.get("wake_after_days")}

    async def _set(self, on: bool) -> None:
        try:
            await self.coordinator.command("schedule", {"id": self.schedule_id, "enabled": on})
        except BmhdrivesError as err:
            raise HomeAssistantError(str(err)) from err

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._set(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._set(False)
