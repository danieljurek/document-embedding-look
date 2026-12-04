# Markdown Embedding Explorer

Explore how Markdown documents relate in an interactive 3D plot. Open a folder to create a snapshot, drag to rotate, and scroll to zoom. Click a point or double-click a file in the tree to read the document.

![The explorer showing clustered sample documents and a rendered garden note](docs/screenshot.png)

## Run locally

Use Node.js 26.14.0 and npm 11.21.3. The project configures npm to require a 30-day release age for dependencies.

```sh
npm ci
npm start
```

Start an OpenAI-compatible embedding server or configure the app to use OpenAI. Open the [samples](samples/) folder to try the included notes on gardening, astronomy, cooking, and fieldwork.

## Embedding settings

- The default base URL is `http://localhost:5005`. A local server can run without credentials.
- For OpenAI, open **Settings**, set the base URL to `https://api.openai.com`, and enter a project API key. The app sends the key as a Bearer credential. A blank key with **Keep saved API key** unchecked sends no authentication.
- Remote servers require HTTPS. Use a service you trust with your document text. The app sends Markdown chunks to the configured server and stores combined embeddings in a local SQLite cache.
- Settings live in Electron’s user data directory. The app encrypts saved keys using system-backed storage when available. If system-backed storage is unavailable, the app asks before writing the key as readable text to the settings file.

## Explore a snapshot

Use **Refresh snapshot** to pick up file edits. Change **Clusters** to regroup the same points, or use **Reset to default** to restore the suggested count. Click a cluster key to toggle it. Right-click for **Show only this cluster** and **Show all clusters**.
