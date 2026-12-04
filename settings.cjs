const { readFile, writeFile, rename, unlink } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { app, safeStorage } = require('electron');

const defaultEndpoint = 'http://localhost:5005';
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function normalizeEndpoint(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a valid embedding API URL.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Use HTTPS for remote servers or HTTP for loopback addresses. Omit credentials, queries, and fragments.');
  }
  return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
}

async function readSettings() {
  try {
    return JSON.parse(await readFile(settingsFile(), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { endpoint: defaultEndpoint };
  }
}

function hasSecureStorage() {
  if (!safeStorage.isEncryptionAvailable()) return false;
  if (process.platform !== 'linux') return true;
  return ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']
    .includes(safeStorage.getSelectedStorageBackend());
}

function readKey(settings) {
  if (settings.encryptedKey) {
    if (!hasSecureStorage()) throw new Error('Unlock the system credential store to use the saved API key.');
    return safeStorage.decryptString(Buffer.from(settings.encryptedKey, 'base64'));
  }
  return settings.localKey ?? '';
}

async function writeSettings(settings) {
  const filename = settingsFile();
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
    await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

module.exports = { defaultEndpoint, normalizeEndpoint, readSettings, hasSecureStorage, readKey, writeSettings };
