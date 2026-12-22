"""A problem sensor for each drive, and whether each host is reporting."""
from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.const import EntityCategory

from .const import DOMAIN
from .entity import DriveEntity, HostEntity, track_new


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]
    track_new(coordinator, async_add_entities, "drives_by_id", lambda i: [DriveProblem(coordinator, i)])
    track_new(coordinator, async_add_entities, "hosts_by_id", lambda i: [HostReporting(coordinator, i), HostRestartNeeded(coordinator, i)])


class DriveProblem(DriveEntity, BinarySensorEntity):
    """On when the drive is Replace Soon, Unhealthy or missing."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "problem")

    @property
    def available(self) -> bool:  # a missing drive is a problem, not unavailable
        return self.coordinator.last_update_success and bool(self.drive)

    @property
    def is_on(self) -> bool:
        d = self.drive
        return bool(d.get("missing")) or d.get("grade") in ("replace_soon", "unhealthy")


class HostReporting(HostEntity, BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, host_id: str) -> None:
        super().__init__(coordinator, host_id, "reporting")

    @property
    def is_on(self) -> bool:
        return bool(self.host.get("last_seen")) and not self.host.get("offline")


class HostRestartNeeded(HostEntity, BinarySensorEntity):
    """On when the host needs a restart to finish its updates."""

    _attr_icon = "mdi:restart-alert"

    def __init__(self, coordinator, host_id: str) -> None:
        super().__init__(coordinator, host_id, "host_restart")

    @property
    def is_on(self) -> bool | None:
        u = self.host.get("updates")
        return None if not u else bool(u.get("reboot"))
