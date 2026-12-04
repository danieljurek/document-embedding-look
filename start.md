# Build a Markdown embedding explorer

Build an Electron desktop app that lets me select a directory, recursively reads all `.md` files in it, and visualizes how the documents relate to one another.

## Embeddings

- Use my local embedding server at `http://localhost:5005`. It responded to an OpenAI-compatible request at `POST /v1/embeddings`.
- Discover the model through `GET /v1/models`. The server requires no API key.
- Split long documents into chunks, embed the chunks, and combine their embeddings into one point per document.

## Interface

- Put a file tree on the left that shows Markdown files and their folder hierarchy. Double-clicking a file opens its preview.
- Use the main area for an interactive 3D embedding plot. Color points by semantic cluster and make outliers visually distinct.
- Hovering over a point shows the filename and the first level-one Markdown heading, if present.
- Clicking a point opens a rendered Markdown preview in a panel that slides in from the right. The panel can be dismissed back to the right.

## Tooling

- Use **Node.js 26.14.0** (the stable release selected for this project) and **npm 11.21.3** (bundled with it).
- Before installing npm dependencies, add a project-level `.npmrc` with `min-release-age=30`. Apply the 30-day publication cooldown to direct and transitive dependencies.
- Verify the Node.js and npm versions before installing dependencies.

Ask questions about any remaining design or implementation choices that materially affect the result.
