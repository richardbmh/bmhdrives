# Changelog

## 0.3.0

- Connects over HTTPS with BmhDrives' key pin (`server_pin`): encrypted, and only to your BmhDrives server.
- Reports its health (version, connection, memory) for the Agents page. Code updates come with the app; BmhDrives can still move it to HTTPS.

## 0.2.0

- Sets itself up with the setup token from Add Agent in BmhDrives, and keeps its own key in the app's data.
- Reports again every minute while a self-test runs.

## 0.1.0

- First release: reports this machine's drives to a BmhDrives server, and runs and stops self-tests on request.
