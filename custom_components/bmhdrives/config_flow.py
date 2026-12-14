"""Set up BmhDrives.

Running as a Home Assistant app, BmhDrives announces itself and Home Assistant
shows it under Discovered: one click and it's set up, no key to copy. For a
BmhDrives server running elsewhere (Docker, a NAS), enter its address and an
API key with "Read And Run Tests" access from Settings in BmhDrives.
"""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant import config_entries
from homeassistant.helpers.aiohttp_client import async_get_clientsession

try:  # Home Assistant 2025.2+
    from homeassistant.helpers.service_info.hassio import HassioServiceInfo
except ImportError:  # older releases
    from homeassistant.components.hassio import HassioServiceInfo  # type: ignore[attr-defined]

from .client import BmhdrivesAuthError, BmhdrivesClient, BmhdrivesError
from .const import CONF_API_KEY, CONF_URL, CONF_VERIFY_SSL, DEFAULT_URL, DOMAIN


async def _check(hass, url: str, key: str, verify_ssl: bool = True) -> str | None:
    client = BmhdrivesClient(async_get_clientsession(hass, verify_ssl=verify_ssl), url, key, verify_ssl)
    try:
        await client.get_state()
    except BmhdrivesAuthError:
        return "invalid_auth"
    except BmhdrivesError:
        return "cannot_connect"
    return None


class BmhdrivesConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    def __init__(self) -> None:
        self._discovered: dict[str, str] | None = None

    async def async_step_hassio(self, discovery_info: HassioServiceInfo):
        """Offered automatically by the BmhDrives app."""
        url = str(discovery_info.config.get("url", DEFAULT_URL)).rstrip("/")
        key = str(discovery_info.config.get("api_key", ""))
        ui_url = discovery_info.config.get("ui_url")
        await self.async_set_unique_id(DOMAIN)
        # Already set up: keep it pointing at the app (and its current key).
        self._abort_if_unique_id_configured(updates={CONF_URL: url, CONF_API_KEY: key, "ui_url": ui_url})
        self._discovered = {CONF_URL: url, CONF_API_KEY: key, "ui_url": ui_url}
        return await self.async_step_hassio_confirm()

    async def async_step_hassio_confirm(self, user_input: dict[str, Any] | None = None):
        assert self._discovered
        errors: dict[str, str] = {}
        if user_input is not None:
            error = await _check(self.hass, self._discovered[CONF_URL], self._discovered[CONF_API_KEY])
            if error is None:
                return self.async_create_entry(title="BmhDrives", data=self._discovered)
            errors["base"] = error
        return self.async_show_form(step_id="hassio_confirm", errors=errors)

    async def async_step_user(self, user_input: dict[str, Any] | None = None):
        errors: dict[str, str] = {}
        if user_input is not None:
            url = user_input[CONF_URL].strip().rstrip("/")
            verify = user_input.get(CONF_VERIFY_SSL, True)
            error = await _check(self.hass, url, user_input[CONF_API_KEY].strip(), verify)
            if error is None:
                await self.async_set_unique_id(DOMAIN)
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title="BmhDrives",
                    data={CONF_URL: url, CONF_API_KEY: user_input[CONF_API_KEY].strip(), CONF_VERIFY_SSL: verify},
                )
            errors["base"] = error

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema({
                vol.Required(CONF_URL, default=(user_input or {}).get(CONF_URL, DEFAULT_URL)): str,
                vol.Required(CONF_API_KEY): str,
                vol.Optional(CONF_VERIFY_SSL, default=(user_input or {}).get(CONF_VERIFY_SSL, True)): bool,
            }),
            errors=errors,
        )

    async def async_step_reauth(self, entry_data: dict[str, Any]):
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None):
        entry = self.hass.config_entries.async_get_entry(self.context["entry_id"])
        assert entry
        errors: dict[str, str] = {}
        if user_input is not None:
            key = user_input[CONF_API_KEY].strip()
            error = await _check(self.hass, entry.data[CONF_URL], key, entry.data.get(CONF_VERIFY_SSL, True))
            if error is None:
                self.hass.config_entries.async_update_entry(entry, data={**entry.data, CONF_API_KEY: key})
                await self.hass.config_entries.async_reload(entry.entry_id)
                return self.async_abort(reason="reauth_successful")
            errors["base"] = error
        return self.async_show_form(
            step_id="reauth_confirm", data_schema=vol.Schema({vol.Required(CONF_API_KEY): str}), errors=errors,
        )
