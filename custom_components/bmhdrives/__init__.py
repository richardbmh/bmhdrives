"""BmhDrives: drive health from every machine, as Home Assistant devices.

Each drive becomes a device (under its host) with its health, temperature,
power-on time, last self-test, and buttons to run short and long self-tests.
Each self-test schedule in BmhDrives becomes a switch. New BmhDrives alerts
are fired as Home Assistant events (bmhdrives_grade_worse, bmhdrives_test_failed, ...).
"""
from __future__ import annotations

from datetime import timedelta
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .client import BmhdrivesAuthError, BmhdrivesClient, BmhdrivesError
from .const import CONF_API_KEY, CONF_URL, CONF_VERIFY_SSL, DOMAIN, EVENT_PREFIX, SCAN_SECONDS

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.SENSOR, Platform.BINARY_SENSOR, Platform.BUTTON, Platform.SWITCH]


class BmhdrivesCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Polls BmhDrives and fires its new alerts as events."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, client: BmhdrivesClient) -> None:
        super().__init__(hass, _LOGGER, name=DOMAIN, update_interval=timedelta(seconds=SCAN_SECONDS))
        self.client = client
        self.entry = entry
        self._last_event: tuple[int, str] | None = None

    async def _async_update_data(self) -> dict[str, Any]:
        try:
            data = await self.client.get_state(self._last_event[0] if self._last_event else None)
        except BmhdrivesAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except BmhdrivesError as err:
            raise UpdateFailed(str(err)) from err
        data["drives_by_id"] = {d["id"]: d for d in data.get("drives", [])}
        data["hosts_by_id"] = {h["id"]: h for h in data.get("hosts", [])}
        data["schedules_by_id"] = {s["id"]: s for s in data.get("schedules", [])}
        self._register_devices(data)
        self._fire_events(data.get("events", []))
        return data

    def _register_devices(self, data: dict[str, Any]) -> None:
        # Drives point at their host, and hosts at the hub: make sure the parents exist first.
        from .entity import host_device, hub_device  # noqa: PLC0415

        reg = dr.async_get(self.hass)
        hub = dict(hub_device(self))
        hub["sw_version"] = data.get("version")
        reg.async_get_or_create(config_entry_id=self.entry.entry_id, **hub)
        for host in data.get("hosts", []):
            reg.async_get_or_create(config_entry_id=self.entry.entry_id, **host_device(self, host))

    def _fire_events(self, events: list[dict[str, Any]]) -> None:
        if not events:
            return
        newest = max((e["ts"], e["id"]) for e in events)
        if self._last_event is not None:
            for e in events:
                if (e["ts"], e["id"]) > self._last_event:
                    self.hass.bus.async_fire(f"{EVENT_PREFIX}{e['kind']}", {
                        "title": e.get("title"), "message": e.get("message"), "level": e.get("level"),
                        "drive_id": e.get("drive_id"), "host_id": e.get("host_id"),
                    })
        # The first poll only remembers where it is: old alerts aren't fired again after a restart.
        self._last_event = newest

    async def command(self, path: str, body: dict[str, Any]) -> None:
        await self.client.post(path, body)
        await self.async_request_refresh()


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    verify = entry.data.get(CONF_VERIFY_SSL, True)
    client = BmhdrivesClient(async_get_clientsession(hass, verify_ssl=verify), entry.data[CONF_URL], entry.data[CONF_API_KEY], verify)
    coordinator = BmhdrivesCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        hass.data[DOMAIN].pop(entry.entry_id, None)
    return ok


async def async_remove_config_entry_device(hass: HomeAssistant, entry: ConfigEntry, device: dr.DeviceEntry) -> bool:
    """Let a drive or host that BmhDrives no longer has be deleted from Home Assistant."""
    coordinator: BmhdrivesCoordinator = hass.data[DOMAIN][entry.entry_id]
    data = coordinator.data or {}
    for domain, ident in device.identifiers:
        if domain != DOMAIN:
            continue
        kind, _, item = ident.partition(":")
        if kind == "drive" and item in data.get("drives_by_id", {}):
            return False
        if kind == "host" and item in data.get("hosts_by_id", {}):
            return False
        if kind == "hub":
            return False
    return True
