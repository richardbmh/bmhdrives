"""Buttons to run a short or long self-test, or stop one, on each drive."""
from __future__ import annotations

import time

from homeassistant.components.button import ButtonEntity
from homeassistant.exceptions import HomeAssistantError

from .client import BmhdrivesAsleepError, BmhdrivesError
from .const import DOMAIN
from .entity import DriveEntity, track_new

# A spun-down drive is woken only on a second press within this many seconds.
CONFIRM_SECONDS = 60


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
        self._wake_until = 0.0

    @property
    def available(self) -> bool:
        # Drives that can't run self-tests (Apple's built-in SSDs, for one) get no working test button.
        return super().available and self.drive.get("tests_supported") is not False

    async def async_press(self) -> None:
        wake = time.monotonic() < self._wake_until
        try:
            await self.coordinator.command("test", {"drive_id": self.drive_id, "kind": self._kind, "wake": wake})
        except BmhdrivesAsleepError as err:
            # Stop = don't press again: nothing was queued and the drive stays asleep.
            self._wake_until = time.monotonic() + CONFIRM_SECONDS
            raise HomeAssistantError(f"{err} Press again within {CONFIRM_SECONDS} seconds to wake it and start the test.") from err
        except BmhdrivesError as err:
            raise HomeAssistantError(str(err)) from err
        self._wake_until = 0.0


class AbortButton(DriveEntity, ButtonEntity):
    _attr_icon = "mdi:stop-circle-outline"

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "abort_test")

    async def async_press(self) -> None:
        try:
            await self.coordinator.command("abort", {"drive_id": self.drive_id})
        except BmhdrivesError as err:
            raise HomeAssistantError(str(err)) from err
