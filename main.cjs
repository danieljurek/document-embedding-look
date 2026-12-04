const { app, BrowserWindow, dialog, ipcMain, safeStorage } = require('electron');
const { readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: delay } = require('node:timers/promises');
const { Marked } = require('marked');
const sanitize = require('sanitize-html');
const { normalizeEndpoint, readSettings, hasSecureStorage, readKey, writeSettings } = require('./settings.cjs');

const markdown = new Marked({
  renderer: { html: () => '' },
});

const documentParallelism = 17;
const maxEmbeddingAttempts = 5;
let root;
let documents = new Map();
let indexing = false;

async function request({ endpoint, key }, route, options) {
  const signal = options?.signal;
  const maxAttempts = route === '/v1/embeddings' ? maxEmbeddingAttempts : 1;
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(90_000);
    const response = await fetch(endpoint + route, {
      ...options,
      headers: { ...options?.headers, ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      redirect: 'error',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    }).catch(error => {
      signal?.throwIfAborted();
      throw new Error(`Could not reach the embedding server at ${endpoint}: ${error.message}`);
    });
    if (response.ok) return response.json();
    if (response.status >= 500 && response.status <= 599 && attempt < maxAttempts) {
      await response.body?.cancel().catch(() => {});
      await delay(500 * 2 ** (attempt - 1) + Math.random() * 400, undefined, { signal });
      continue;
    }
    const body = await response.text().catch(() => '');
    const detail = (key ? body.replaceAll(key, '[redacted]') : body).replace(/\s+/g, ' ').trim().slice(0, 300);
    const attempts = attempt > 1 ? ` after ${attempt} attempts` : '';
    throw new Error(`Embedding server returned HTTP ${response.status} for ${route}${attempts}${detail ? `: ${detail}` : '.'}`);
  }
}

async function* markdownFiles(folder) {
  const entries = await readdir(folder, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const filename = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* markdownFiles(filename);
    else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.md') yield filename;
  }
}

function* chunks(source) {
  const content = source.trim();
  if (!content) yield ' ';
  let start = 0;
  while (start < content.length) {
    let end = Math.min(start + 1800, content.length);
    if (end < content.length) {
      const paragraphBreak = content.lastIndexOf('\n\n', end);
      const lineBreak = content.lastIndexOf('\n', end);
      const space = content.lastIndexOf(' ', end);
      if (paragraphBreak > start + 900) end = paragraphBreak + 2;
      else if (lineBreak > start + 900) end = lineBreak + 1;
      else if (space > start + 900) end = space + 1;
      if (/^[\uDC00-\uDFFF]$/.test(content[end])) end--;
    }
    yield content.slice(start, end);
    start = end;
  }
}

async function embed(connection, source, model, signal) {
  let sum;
  for (const input of chunks(source)) {
    signal.throwIfAborted();
    const result = await request(connection, '/v1/embeddings', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, model }),
    });
    const vector = result.data?.[0]?.embedding;
    if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite) ||
        (sum && vector.length !== sum.length)) throw new Error('The server returned an invalid embedding.');
    sum ??= new Float64Array(vector.length);
    const length = Math.sqrt(vector.reduce((total, value) => total + value * value, 0)) || 1;
    for (let i = 0; i < sum.length; i++) sum[i] += vector[i] * input.length / length;
  }
  const length = Math.sqrt(sum.reduce((total, value) => total + value * value, 0)) || 1;
  return Array.from(sum, value => value / length);
}

ipcMain.handle('choose-folder', async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    properties: ['openDirectory'],
    defaultPath: root,
  });
  return result.canceled ? null : result.filePaths[0];
});

async function getConnection() {
  const settings = await readSettings();
  return { endpoint: settings.endpoint, key: readKey(settings) };
}

ipcMain.handle('settings', async () => {
  const { endpoint, encryptedKey, localKey } = await readSettings();
  return { endpoint, hasKey: Boolean(encryptedKey || localKey), lessSecure: Boolean(localKey) };
});

ipcMain.handle('save-settings', async (event, { endpoint, key, keepKey }) => {
  const settings = { endpoint: normalizeEndpoint(endpoint) };
  const previous = await readSettings();
  if (keepKey && settings.endpoint === previous.endpoint) {
    if (previous.encryptedKey) settings.encryptedKey = previous.encryptedKey;
    if (previous.localKey) settings.localKey = previous.localKey;
  } else if (key.trim()) {
    key = key.trim();
    if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('The API key must contain printable ASCII characters without spaces.');
    if (hasSecureStorage()) {
      settings.encryptedKey = safeStorage.encryptString(key).toString('base64');
    } else {
      const result = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
        type: 'warning',
        message: 'Save the API key without system encryption?',
        detail: 'The system credential store is unavailable. The key will be saved as readable text in the local settings file. Anyone who can read that file can use the key.',
        buttons: ['Cancel', 'Save without encryption'],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) return false;
      settings.localKey = key;
    }
  }
  await writeSettings(settings);
  return true;
});

ipcMain.handle('models', async () => {
  const connection = await getConnection();
  const result = await request(connection, '/v1/models');
  if (!Array.isArray(result.data)) throw new Error('The server returned an invalid model list.');
  const openAI = new URL(connection.endpoint).hostname === 'api.openai.com';
  const models = [...new Set(result.data.map(model => model?.id).filter(id =>
    typeof id === 'string' && id && (!openAI || id.startsWith('text-embedding-'))))];
  if (!models.length) throw new Error('The embedding server returned no embedding models.');
  return models;
});

ipcMain.handle('index', async (event, folder, model) => {
  if (indexing) throw new Error('A snapshot is already being indexed.');
  indexing = true;
  const controller = new AbortController();
  let database;
  try {
    const connection = await getConnection();
    // Entries from before configurable endpoints used the local server's model ID alone.
    const cacheModel = connection.endpoint === 'http://localhost:5005' ? model : JSON.stringify([connection.endpoint, model]);
    const files = [];
    for await (const filename of markdownFiles(folder)) files.push(filename);
    database = new DatabaseSync(path.join(app.getPath('userData'), 'embeddings.sqlite3'));
    database.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS embeddings (
        model TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        vector TEXT NOT NULL,
        PRIMARY KEY (model, content_hash)
      ) WITHOUT ROWID;
    `);
    const lookup = database.prepare('SELECT vector FROM embeddings WHERE model = ? AND content_hash = ?');
    const insert = database.prepare('INSERT OR IGNORE INTO embeddings VALUES (?, ?, ?)');
    const snapshot = new Map();
    const pendingEmbeddings = new Map();
    const newEmbeddings = new Map();
    const points = new Array(files.length);
    let cursor = 0;
    let completed = 0;
    const report = () => {
      if (!event.sender.isDestroyed()) event.sender.send('progress', completed, files.length);
    };
    report();
    const results = await Promise.allSettled(Array.from({ length: Math.min(documentParallelism, files.length) }, async () => {
      try {
        while (cursor < files.length && !controller.signal.aborted) {
          const index = cursor++;
          const filename = files[index];
          const id = path.relative(folder, filename).split(path.sep).join('/');
          const content = await readFile(filename);
          const source = content.toString('utf8').replace(/^\uFEFF/, '');
          const digest = createHash('sha256').update(content).digest('hex');
          let pending = pendingEmbeddings.get(digest);
          if (!pending) {
            const cached = lookup.get(cacheModel, digest);
            pending = cached ? Promise.resolve(JSON.parse(cached.vector)) :
              embed(connection, source, model, controller.signal).then(vector => {
                newEmbeddings.set(digest, vector);
                return vector;
              });
            pendingEmbeddings.set(digest, pending);
          }
          const vector = await pending;
          snapshot.set(id, source);
          const heading = markdown.lexer(source).find(token => token.type === 'heading' && token.depth === 1);
          points[index] = {
            id, name: path.basename(filename), vector,
            heading: heading ? sanitize(markdown.parseInline(heading.text), { allowedTags: [] }) : '',
          };
          completed++;
          report();
        }
      } catch (error) {
        controller.abort(error);
        throw error;
      }
    }));
    if (controller.signal.aborted) throw controller.signal.reason;
    if (results.some(result => result.status === 'rejected')) throw new Error('Indexing failed.');
    if (points.some(point => point.vector.length !== points[0].vector.length)) {
      throw new Error('The server returned embeddings with inconsistent dimensions.');
    }
    if (newEmbeddings.size) {
      database.exec('BEGIN IMMEDIATE');
      for (const [digest, vector] of newEmbeddings) insert.run(cacheModel, digest, JSON.stringify(vector));
      database.exec('COMMIT');
    }
    root = folder;
    documents = snapshot;
    return points;
  } finally {
    indexing = false;
    database?.close();
  }
});

ipcMain.handle('document', (_event, id) => {
  const source = documents.get(id);
  if (source === undefined) return null;
  return sanitize(markdown.parse(source), {
    allowedTags: [...sanitize.defaults.allowedTags, 'del', 'input'],
    allowedAttributes: { input: ['type', 'checked', 'disabled'] },
  });
});

app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: 1320, height: 860, minWidth: 760, minHeight: 500,
    backgroundColor: '#10171c',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#10171c', symbolColor: '#dfebe8', height: 42 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs') },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => app.quit());
