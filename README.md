# Document Embedding Explorer

_The documents, like stars_

Plot your documents' embeddings in 3D with colored clusters. Point it at your
Obsidian notes folder and see what stands out and what clusters together.

Currently supports markdown documents.

![The 3D document plot rotates through a full turn beside a rendered garden note](docs/demo.gif)

## Run

Use Node.js 26.14.0 and npm 11.21.3. The project configures npm to require a 30-day release age for dependencies.

```sh
npm ci
npm start
```

Start an OpenAI-compatible embedding server or configure the app to use OpenAI. Open the [samples](samples/) folder to try the included AI generated notes on gardening, astronomy, cooking, and fieldwork.

## Embedding settings

- For OpenAI, open **Settings**, ensure the base URL is `https://api.openai.com`, and enter a project API key. The app sends the key as a Bearer credential. A blank key with **Keep saved API key** unchecked sends no authentication.
- Locally hosted embedding models can be used without an API key.

### API & Security

- Remote servers require HTTPS. Use a service you trust with your document text. The app sends Markdown chunks to the configured server and stores combined embeddings in a local SQLite cache.
- Settings live in Electron’s user data directory. The app encrypts saved keys using system-backed storage when available. If system-backed storage is unavailable, the app asks before writing the key as readable text to the settings file.

## Explore a snapshot

Use **Refresh snapshot** to pick up file edits. Change **Clusters** to regroup the same points, or use **Reset to default** to restore the suggested count. Click a cluster key to toggle it. Right-click for **Show only this cluster** and **Show all clusters**.

## How to read the plot

Each point represents one document. The app projects the embeddings into three dimensions, so distances on the plot are an approximation. Cluster colors group documents by similarity in the original embedding space. An outlier appears as a diamond when its nearest neighbor is unusually far away compared with other documents in the snapshot.

## Troubleshooting

- **HTTP 401 or 403** — Check the API key and confirm it has access to model discovery and embeddings at the configured URL.
- **HTTP 503 or “server is busy”** — The app retries embedding requests automatically. If it still fails, wait for the server to finish its current work, then refresh the snapshot.
- **Where are the local files?** — Look for `embeddings.sqlite3` and `settings.json` in the app data directory. On Windows it’s `%APPDATA%\markdown-embedding-explorer`. On macOS it’s `~/Library/Application Support/markdown-embedding-explorer`. On Linux it’s `~/.config/markdown-embedding-explorer` or `$XDG_CONFIG_HOME/markdown-embedding-explorer` if set.

## AI

This whole things was vibed up with Codex and a little usage feedback here and
there.

## Contributions

Yes, please. Send PRs and issues.
