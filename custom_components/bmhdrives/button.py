"""Buttons to run a short or long self-test, or stop one, on each drive."""
from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.exceptions import HomeAssistantError

from .client import BmhdrivesError
from .const import DOMAIN
from .entity import DriveEntity, track_new


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]
    track_new(coordinator, async_add_entities, "drives_by_id", lambda i: [
        TestButton(coordinator, i, "short"), TestButton(coordinator, i, "long"), AbortButton(coordinator, i),
    ])


class TestButton(DriveEntity, ButtonEntity):
    def __init__(self, coordinator, drive_id: str, kind: str) -> None:
        super().__init__(coordinator, drive_id, f"{kind}_test")
        self._kind = kind
        self._attr_icon = "mdi:play-circle-outline"

    @property
    def available(self) -> bool:
        # Drives that can't run self-tests (Apple's built-in SSDs, for one) get no working test button.
        return super().available and self.drive.get("tests_supported") is not False

    async def async_press(self) -> None:
        try:
            await self.coordinator.command("test", {"drive_id": self.drive_id, "kind": self._kind})
        except BmhdrivesError as err:
            raise HomeAssistantError(str(err)) from err


class AbortButton(DriveEntity, ButtonEntity):
    _attr_icon = "mdi:stop-circle-outline"

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "abort_test")

    async def async_press(self) -> None:
        try:
            await self.coordinator.command("abort", {"drive_id": self.drive_id})
        except BmhdrivesError as err:
            raise HomeAssistantError(str(err)) from err
