"""Devices: one hub (the BmhDrives server), one per host, one per drive."""
from __future__ import annotations

from typing import Any

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import CONF_URL, DOMAIN

PLATFORM_NAMES = {
    "linux": "Linux", "proxmox": "Proxmox VE", "truenas": "TrueNAS", "unraid": "Unraid", "windows": "Windows",
    "macos": "macOS", "homeassistant": "Home Assistant", "docker": "Docker",
}
TYPE_NAMES = {"hdd": "Hard drive", "ssd": "SSD", "nvme": "NVMe SSD"}


def link(coordinator, path: str = "") -> str:
    """The BmhDrives page to open: Home Assistant's panel for the app (no deep links), else the server's address."""
    ui = coordinator.entry.data.get("ui_url")
    return ui or f"{coordinator.entry.data[CONF_URL]}{path}"


def hub_device(coordinator) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, "hub")}, name="BmhDrives", manufacturer="Bmh Smart Systems", model="BmhDrives server",
        sw_version=(coordinator.data or {}).get("version"), configuration_url=link(coordinator),
    )


def host_device(coordinator, host: dict[str, Any]) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, f"host:{host['id']}")}, name=host["name"], manufacturer="BmhDrives",
        model=PLATFORM_NAMES.get(host.get("platform") or "", host.get("platform") or "Host"),
        sw_version=host.get("agent_version"), via_device=(DOMAIN, "hub"),
        configuration_url=link(coordinator, f"/#/h/{host['id']}"),
    )


def drive_device(coordinator, d: dict[str, Any]) -> DeviceInfo:
    size = d.get("capacity")
    size_text = f" {size / 1e12:.1f} TB" if size and size >= 1e12 else f" {round(size / 1e9)} GB" if size else ""
    return DeviceInfo(
        identifiers={(DOMAIN, f"drive:{d['id']}")},
        name=d.get("label") or f"{d.get('model') or 'Drive'} ({d.get('device')})",
        manufacturer=(d.get("family") or (d.get("model") or "").split(" ")[0]) or None,
        model=f"{d.get('model') or ''}{size_text}".strip() or TYPE_NAMES.get(d.get("type"), "Drive"),
        serial_number=d.get("serial"), sw_version=d.get("firmware"), suggested_area=None,
        via_device=(DOMAIN, f"host:{d['host_id']}"),
        configuration_url=link(coordinator, f"/#/d/{d['id']}"),
    )


class DriveEntity(CoordinatorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator, drive_id: str, key: str) -> None:
        super().__init__(coordinator)
        self.drive_id = drive_id
        self._attr_unique_id = f"{drive_id}_{key}"
        self._attr_translation_key = key
        self._attr_device_info = drive_device(coordinator, self.drive)

    @property
    def drive(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("drives_by_id", {}).get(self.drive_id, {})

    @property
    def available(self) -> bool:
        return super().available and bool(self.drive) and not self.drive.get("missing")


class HostEntity(CoordinatorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator, host_id: str, key: str) -> None:
        super().__init__(coordinator)
        self.host_id = host_id
        self._attr_unique_id = f"{host_id}_{key}"
        self._attr_translation_key = key
        self._attr_device_info = host_device(coordinator, self.host)

    @property
    def host(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("hosts_by_id", {}).get(self.host_id, {})

    @property
    def available(self) -> bool:
        return super().available and bool(self.host)


class HubEntity(CoordinatorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator, key: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{coordinator.entry.entry_id}_{key}"
        self._attr_translation_key = key
        self._attr_device_info = hub_device(coordinator)


def track_new(coordinator, async_add_entities, collection: str, make) -> None:
    """Adds entities for drives, hosts or schedules that appear after setup."""
    known: set[str] = set()

    def add() -> None:
        new = [i for i in (coordinator.data or {}).get(collection, {}) if i not in known]
        if not new:
            return
        known.update(new)
        entities = [e for i in new for e in make(i)]
        if entities:
            async_add_entities(entities)

    add()
    coordinator.entry.async_on_unload(coordinator.async_add_listener(add))
