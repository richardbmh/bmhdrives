"""Sensors: each drive's health, temperature, power-on time, self-test, wear; totals on the hub."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import PERCENTAGE, EntityCategory, UnitOfInformation, UnitOfTemperature, UnitOfTime

from .const import DOMAIN, GRADES, TEST_RESULTS
from .entity import DriveEntity, HostEntity, HubEntity, track_new


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]
    async_add_entities([
        CountSensor(coordinator, "drives_total", "total"),
        CountSensor(coordinator, "drives_attention", None),
    ])

    def drive_entities(drive_id: str) -> list[SensorEntity]:
        d = coordinator.data["drives_by_id"][drive_id]
        out: list[SensorEntity] = [
            HealthSensor(coordinator, drive_id), TempSensor(coordinator, drive_id), PowerOnSensor(coordinator, drive_id),
            LastTestSensor(coordinator, drive_id), TestProgressSensor(coordinator, drive_id), LastTestTimeSensor(coordinator, drive_id),
        ]
        if d.get("wear_pct") is not None or d.get("type") in ("ssd", "nvme"):
            out.append(LifeUsedSensor(coordinator, drive_id))
        if d.get("bytes_written") is not None or d.get("type") in ("ssd", "nvme"):
            out.append(WrittenSensor(coordinator, drive_id))
        return out

    track_new(coordinator, async_add_entities, "drives_by_id", drive_entities)
    track_new(coordinator, async_add_entities, "hosts_by_id", lambda host_id: [HostDrivesSensor(coordinator, host_id), HostUpdatesSensor(coordinator, host_id), HostVulnerabilitiesSensor(coordinator, host_id), HostSecurityScoreSensor(coordinator, host_id)])


class HealthSensor(DriveEntity, SensorEntity):
    """Healthy, Replace Soon or Unhealthy, with the reasons as attributes."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = GRADES

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "health")

    @property
    def native_value(self) -> str | None:
        return self.drive.get("grade")

    @property
    def icon(self) -> str:
        return {"healthy": "mdi:harddisk", "replace_soon": "mdi:harddisk-remove", "unhealthy": "mdi:alert-circle"}.get(self.native_value or "", "mdi:harddisk")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        d = self.drive
        return {
            "reasons": d.get("reasons") or [], "host": d.get("host_name"), "bay": d.get("bay"), "device": d.get("device"), "model": d.get("model"),
            "serial": d.get("serial"), "location": d.get("location"), "warranty_until": d.get("warranty_until"),
            "smart_passed": d.get("smart_passed"), "asleep": d.get("asleep"),
            "trends": [f"{t.get('title')}: {t.get('text')}" for t in d.get("trends") or []],
            "trending_worse": any(t.get("level") == "warning" for t in d.get("trends") or []),
        }


class TempSensor(DriveEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "temperature")

    @property
    def native_value(self) -> float | None:
        return self.drive.get("temp")


class PowerOnSensor(DriveEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.DURATION
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_native_unit_of_measurement = UnitOfTime.HOURS
    _attr_suggested_unit_of_measurement = UnitOfTime.DAYS
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "power_on")

    @property
    def native_value(self) -> int | None:
        return self.drive.get("power_on_hours")


class LifeUsedSensor(DriveEntity, SensorEntity):
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_icon = "mdi:gauge"

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "life_used")

    @property
    def native_value(self) -> float | None:
        return self.drive.get("wear_pct")


class WrittenSensor(DriveEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.DATA_SIZE
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_native_unit_of_measurement = UnitOfInformation.BYTES
    _attr_suggested_unit_of_measurement = UnitOfInformation.TERABYTES
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "data_written")

    @property
    def native_value(self) -> int | None:
        return self.drive.get("bytes_written")


class LastTestSensor(DriveEntity, SensorEntity):
    """The last finished self-test: passed, failed, aborted, or never."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = TEST_RESULTS
    _attr_icon = "mdi:clipboard-pulse-outline"

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "last_test")

    @property
    def native_value(self) -> str:
        t = self.drive.get("last_test")
        if not t:
            return "never"
        return t.get("status") if t.get("status") in TEST_RESULTS else "aborted"

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        t = self.drive.get("last_test") or {}
        return {"kind": t.get("kind"), "at_hour": t.get("hours")}


class LastTestTimeSensor(DriveEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "last_test_time")

    @property
    def native_value(self) -> datetime | None:
        t = self.drive.get("last_test") or {}
        ts = t.get("finished_at")
        return datetime.fromtimestamp(ts / 1000, tz=timezone.utc) if ts else None


class TestProgressSensor(DriveEntity, SensorEntity):
    """How far a running self-test is; 0 when none runs."""

    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_icon = "mdi:progress-clock"

    def __init__(self, coordinator, drive_id: str) -> None:
        super().__init__(coordinator, drive_id, "test_progress")

    @property
    def native_value(self) -> int:
        d = self.drive
        if not d.get("test_running"):
            return 0
        rem = d.get("test_remaining")
        return 100 - rem if rem is not None else 1

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"running": bool(self.drive.get("test_running")), "kind": self.drive.get("test_kind")}


class HostDrivesSensor(HostEntity, SensorEntity):
    _attr_icon = "mdi:harddisk"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator, host_id: str) -> None:
        super().__init__(coordinator, host_id, "host_drives")

    @property
    def native_value(self) -> int | None:
        return self.host.get("drive_count")


class HostUpdatesSensor(HostEntity, SensorEntity):
    """OS and package updates waiting on the host, with the security ones and its state as attributes."""

    _attr_icon = "mdi:package-up"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator, host_id: str) -> None:
        super().__init__(coordinator, host_id, "host_updates")

    @property
    def native_value(self) -> int | None:
        return (self.host.get("updates") or {}).get("pending")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        u = self.host.get("updates") or {}
        return {"security": u.get("security"), "state": u.get("state"), "restart_needed": u.get("reboot"), "checked_at": u.get("checked_at")}


class HostVulnerabilitiesSensor(HostEntity, SensorEntity):
    """Urgent known vulnerabilities: exploited in the wild, or critical or high with a fix out."""

    _attr_icon = "mdi:shield-alert"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator, host_id: str) -> None:
        super().__init__(coordinator, host_id, "host_vulnerabilities")

    @property
    def native_value(self) -> int | None:
        return (self.host.get("updates") or {}).get("urgent")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        u = self.host.get("updates") or {}
        return {"known": u.get("vulns"), "exploited": u.get("exploited")}


class HostSecurityScoreSensor(HostEntity, SensorEntity):
    """The host's security score, 0 to 100, from its updates, vulnerabilities and security checks."""

    _attr_icon = "mdi:shield-check"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "points"

    def __init__(self, coordinator, host_id: str) -> None:
        super().__init__(coordinator, host_id, "host_security_score")

    @property
    def native_value(self) -> int | None:
        return (self.host.get("updates") or {}).get("score")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"grade": (self.host.get("updates") or {}).get("grade")}


class CountSensor(HubEntity, SensorEntity):
    """Drives in all, or drives that need attention (Replace Soon, Unhealthy or missing)."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator, key: str, field: str | None) -> None:
        super().__init__(coordinator, key)
        self._field = field
        self._attr_icon = "mdi:harddisk" if field else "mdi:harddisk-remove"

    @property
    def native_value(self) -> int:
        c = (self.coordinator.data or {}).get("counts", {})
        if self._field:
            return c.get(self._field, 0)
        return c.get("replace_soon", 0) + c.get("unhealthy", 0) + c.get("missing", 0)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        if self._field:
            return None
        drives = (self.coordinator.data or {}).get("drives", [])
        return {"drives": [f"{d['name']} ({d['host_name']})" for d in drives if d.get("missing") or d.get("grade") in ("replace_soon", "unhealthy")]}
