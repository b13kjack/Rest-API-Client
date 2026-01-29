# Rest API Client (VS Code Extension)

A lightweight REST API testing client built for VS Code.

## Features

- Collections with saved requests
- Environment + global variables with {{variable}} templating
- Auth helpers: Bearer, Basic, OAuth token
- Response formatting for JSON with syntax highlighting
- Request chaining to env/global variables
- Scriptless tests (status/header/body/json)
- Sandboxed scripting (pre-request + test scripts)
- File uploads (multipart/form-data) + binary body upload
- Binary response handling with download
- WebSocket + SSE consoles (extension-host)
- gRPC calls via grpc-js + proto-loader
- Import OpenAPI (JSON/YAML), Postman (JSON), cURL (basic)
- Git Sync (thunder-tests folder)
- Export collections + globals, generate a CLI runner

## Run locally

1. Install dependencies

```powershell
npm install
```

2. Build

```powershell
npm run compile
```

3. Press `F5` in VS Code to launch the Extension Development Host.
4. Run the command `Rest API Client: Open`.

## Notes & limitations

- OpenAPI import supports JSON/YAML but only basic example generation.
- cURL import supports basic flags: `-X`, `-H`, `-d`, `--data-raw`.
- gRPC requires valid proto definitions (loaded from file picker).
- File uploads are stored in-memory only (not persisted).

## CLI usage

```
rac --ws <workspace-path> --col <collection-name> --env <environment-name> --report json --out report.json
rac --var token=abc123 --report html --out report.html
rac --report xml --out report.xml
rac --req "Login" --report csv --out report.csv
rac --curl "curl -X GET https://api.example.com" --report json --out report.json
```

## Git Sync

When enabled, collections/environments are mirrored to `thunder-tests` in the workspace root as:

- `thunder-collection_<name>.json`
- `thunder-environment_<name>.json`

## Variable Scopes

- Local secrets: stored per-workspace (not synced).
- Global secrets: stored in VS Code global storage.
- Environment variables: stored in the collection and synced via Git Sync.
