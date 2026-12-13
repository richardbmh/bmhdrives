"""Constants for the BmhDrives integration."""

DOMAIN = "bmhdrives"
CONF_URL = "url"
CONF_API_KEY = "api_key"
CONF_VERIFY_SSL = "verify_ssl"

DEFAULT_URL = "http://127.0.0.1:8097"
SCAN_SECONDS = 30
EVENT_PREFIX = "bmhdrives_"
GRADES = ["healthy", "replace_soon", "unhealthy"]
TEST_RESULTS = ["passed", "failed", "aborted", "never"]
