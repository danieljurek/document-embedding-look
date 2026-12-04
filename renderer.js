const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'choose', 'refresh', 'models', 'model-label', 'folder', 'count',
  'tree', 'plot', 'empty', 'tooltip', 'plot-footer', 'legend', 'center', 'fit', 'preview',
  'preview-name', 'preview-path', 'preview-body', 'close', 'status', 'progress', 'document-progress-count',
  'cluster-count', 'cluster-value', 'cluster-default', 'cluster-menu', 'isolate-cluster', 'show-clusters',
  'settings', 'settings-dialog', 'settings-form', 'embedding-host', 'embedding-key', 'keep-key-label',
  'keep-key', 'settings-status', 'cancel-settings', 'save-settings',
].map(id => [id, byId(id)]));
const api = window.explorer;
const canvas = ui.plot;
const ctx = canvas.getContext('2d');
const colors = ['#8ce5c3', '#f2bf75', '#9abfff', '#ef9db8', '#c2a6ff',
  '#d5dc85', '#76d3eb', '#f29c78', '#b1cba9', '#eaaaf0'];

let folder;
let snapshotFolder;
let points = [];
let analysisWorker;
let defaultClusterCount;
let requestedClusterCount;
const hiddenClusters = new Set();
let menuCluster;
let displayed = [];
let selected;
let previewRequest = 0;
const previewScroll = new Map();
let scale = 1;
let offsetX = 0;
let offsetY = 0;
let yaw = -.46;
let pitch = .35;
let autoFit = true;
let drag;

function renderTree(preserveScroll) {
  const scrollTop = preserveScroll ? ui.tree.scrollTop : 0;
  const expanded = new Map();
  if (preserveScroll) {
    for (const details of ui.tree.querySelectorAll('details')) {
      expanded.set(details.dataset.path, details.open);
    }
  }
  const root = { folders: new Map(), files: [] };
  for (const point of points) {
    let node = root;
    for (const part of point.id.split('/').slice(0, -1)) {
      if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), files: [] });
      node = node.folders.get(part);
    }
    node.files.push(point);
  }
  function append(target, node, parentPath) {
    for (const [name, child] of node.folders) {
      const details = document.createElement('details');
      const path = parentPath ? parentPath + '/' + name : name;
      const summary = document.createElement('summary');
      summary.textContent = name;
      details.append(summary);
      details.dataset.path = path;
      details.open = expanded.get(path) ?? !parentPath;
      target.append(details);
      append(details, child, path);
    }
    for (const point of node.files) {
      const button = document.createElement('button');
      button.className = 'tree-file';
      button.dataset.id = point.id;
      button.title = point.id;
      button.textContent = point.name;
      button.addEventListener('dblclick', () => openPreview(point));
      button.addEventListener('click', event => {
        if (event.detail === 0) openPreview(point);
      });
      target.append(button);
    }
  }
  ui.tree.replaceChildren();
  append(ui.tree, root, '');
  ui.tree.scrollTop = scrollTop;
}

function renderLegend() {
  ui.legend.replaceChildren();
  const groups = [...new Set(points.map(point => point.group))].sort((a, b) => a - b);
  for (const group of groups) {
    const entry = document.createElement('button');
    const icon = document.createElement('span');
    entry.className = 'cluster-key';
    entry.dataset.cluster = group;
    entry.setAttribute('aria-haspopup', 'true');
    entry.setAttribute('aria-pressed', String(!hiddenClusters.has(group)));
    entry.title = 'Click to toggle. Right-click for visibility options.';
    icon.className = 'legend-color';
    icon.style.color = colors[group];
    icon.textContent = '●';
    icon.setAttribute('aria-hidden', 'true');
    entry.append(icon, `Cluster ${group + 1}`);
    entry.addEventListener('click', () => {
      if (hiddenClusters.has(group)) hiddenClusters.delete(group);
      else hiddenClusters.add(group);
      updateClusterVisibility(group);
    });
    entry.addEventListener('contextmenu', event => {
      event.preventDefault();
      const bounds = entry.getBoundingClientRect();
      const position = (event.clientX || event.clientY) ?
        { x: event.clientX, y: event.clientY } : { x: bounds.left, y: bounds.top };
      openClusterMenu(group, position);
    });
    ui.legend.append(entry);
  }
  if (points.some(point => point.outlier && !hiddenClusters.has(point.group))) {
    const outlier = document.createElement('span');
    outlier.textContent = '◇ Outlier';
    ui.legend.append(outlier);
  }
}

function openClusterMenu(group, { x, y }) {
  menuCluster = group;
  ui['isolate-cluster'].disabled = points.every(point =>
    hiddenClusters.has(point.group) === (point.group !== group));
  ui['show-clusters'].disabled = hiddenClusters.size === 0;
  const menu = ui['cluster-menu'];
  if (!menu.matches(':popover-open')) menu.showPopover();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
  (ui['isolate-cluster'].disabled ? ui['show-clusters'] : ui['isolate-cluster']).focus();
}

function showClusters(group) {
  hiddenClusters.clear();
  if (group !== undefined) {
    for (const point of points) {
      if (point.group !== group) hiddenClusters.add(point.group);
    }
  }
  updateClusterVisibility(menuCluster);
}

function updateClusterVisibility(focusGroup) {
  ui['cluster-menu'].hidePopover();
  renderLegend();
  ui.legend.querySelector(`[data-cluster="${focusGroup}"]`)?.focus({ preventScroll: true });
  ui.tooltip.hidden = true;
  draw();
}

function setBusy(busy) {
  ui.choose.disabled = busy;
  ui.refresh.disabled = busy || !folder;
  ui.models.disabled = busy;
  ui.settings.disabled = busy;
  updateClusterControls(busy);
}

let savedEndpoint;
ui.settings.addEventListener('click', async () => {
  try {
    const { endpoint, hasKey, lessSecure } = await api.settings();
    savedEndpoint = endpoint;
    ui['embedding-host'].value = endpoint;
    ui['embedding-key'].value = '';
    ui['keep-key-label'].hidden = !hasKey;
    ui['keep-key'].checked = hasKey;
    ui['keep-key'].disabled = false;
    ui['embedding-key'].disabled = hasKey;
    ui['settings-status'].textContent = lessSecure ? 'The saved key is stored without system encryption.' : '';
    ui['settings-dialog'].showModal();
  } catch (error) {
    showError(error);
  }
});
ui['keep-key'].addEventListener('change', () => {
  ui['embedding-key'].disabled = ui['keep-key'].checked;
});
ui['embedding-host'].addEventListener('input', () => {
  const changed = ui['embedding-host'].value !== savedEndpoint;
  if (changed) ui['keep-key'].checked = false;
  ui['keep-key'].disabled = changed;
  ui['embedding-key'].disabled = ui['keep-key'].checked;
});
ui['cancel-settings'].addEventListener('click', () => ui['settings-dialog'].close());
ui['settings-dialog'].addEventListener('close', () => { ui['embedding-key'].value = ''; });
ui['settings-form'].addEventListener('submit', async event => {
  event.preventDefault();
  ui['save-settings'].disabled = true;
  try {
    const saved = await api.saveSettings({
      endpoint: ui['embedding-host'].value,
      key: ui['embedding-key'].value,
      keepKey: ui['keep-key'].checked,
    });
    if (!saved) return;
    ui['settings-dialog'].close();
    ui.status.textContent = folder ? 'Settings saved. Refresh the snapshot to use them.' : 'Settings saved. Open a folder to create a snapshot.';
    ui.models.value = '';
    ui.models.hidden = ui['model-label'].hidden = true;
  } catch (error) {
    ui['settings-status'].textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    ui['save-settings'].disabled = false;
  }
});

function analyze(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('analysis.js');
    worker.onmessage = event => {
      resolve({ worker, result: event.data });
    };
    worker.onerror = event => {
      worker.terminate();
      reject(new Error(event.message || 'Could not analyze embeddings.'));
    };
    worker.postMessage({ points: data, maxClusters: colors.length });
  });
}

function updateClusterControls(busy = ui.choose.disabled) {
  ui['cluster-count'].disabled = busy || Number(ui['cluster-count'].max) <= 1;
  ui['cluster-default'].disabled = busy || Number(ui['cluster-count'].value) === defaultClusterCount;
}

function changeClusterCount(count) {
  if (!analysisWorker || count === requestedClusterCount) return;
  requestedClusterCount = count;
  ui['cluster-count'].value = count;
  ui['cluster-value'].value = count;
  updateClusterControls();
  analysisWorker.postMessage({ count });
}

ui['cluster-count'].addEventListener('input', () => {
  ui['cluster-value'].value = ui['cluster-count'].value;
});
ui['cluster-count'].addEventListener('change', () => changeClusterCount(Number(ui['cluster-count'].value)));
ui['cluster-default'].addEventListener('click', () => changeClusterCount(defaultClusterCount));
ui['isolate-cluster'].addEventListener('click', () => showClusters(menuCluster));
ui['show-clusters'].addEventListener('click', () => showClusters());

async function loadSnapshot(model) {
  ui.status.textContent = 'Scanning Markdown files…';
  ui['document-progress-count'].textContent = '0 / …';
  ui.progress.removeAttribute('value');
  const data = await api.index(folder, model).finally(() => {
    if (!ui.progress.hasAttribute('value')) {
      ui.progress.value = 0;
      ui['document-progress-count'].textContent = '0 / 0';
    }
  });
  ui.status.textContent = 'Projecting and clustering embeddings…';
  const { worker, result } = await analyze(data);
  analysisWorker?.terminate();
  analysisWorker = worker;
  points = result.points;
  defaultClusterCount = requestedClusterCount = result.defaultCount;
  ui['cluster-count'].max = Math.max(1, result.maxCount);
  ui['cluster-count'].value = Math.max(1, defaultClusterCount);
  ui['cluster-value'].value = defaultClusterCount;
  ui['cluster-default'].textContent = `Reset to default (${defaultClusterCount})`;
  hiddenClusters.clear();
  ui['cluster-menu'].hidePopover();
  worker.onmessage = ({ data: { count, groups } }) => {
    if (count !== requestedClusterCount) return;
    points.forEach((point, i) => { point.group = groups[i]; });
    hiddenClusters.clear();
    ui['cluster-menu'].hidePopover();
    ui.tooltip.hidden = true;
    renderLegend();
    draw();
  };
  worker.onerror = event => showError(new Error(event.message || 'Could not update clusters.'));
  closePreview();
  const sameFolder = snapshotFolder === folder;
  if (!sameFolder) previewScroll.clear();
  snapshotFolder = folder;
  ui.folder.textContent = folder.split(/[\\/]/).filter(Boolean).at(-1) || folder;
  ui.folder.title = folder;
  ui.count.textContent = `${points.length} ${points.length === 1 ? 'file' : 'files'}`;
  ui.empty.hidden = Boolean(points.length);
  ui.empty.querySelector('h2').textContent = 'No Markdown files found';
  ui.empty.querySelector('p').textContent = 'Open another folder or refresh this snapshot.';
  ui['plot-footer'].hidden = !points.length;
  renderTree(sameFolder);
  renderLegend();
  fitView();
  ui.status.textContent = `Snapshot ready · ${model}`;
}

async function refresh({ chooseModel = false } = {}) {
  const previousModel = chooseModel ? '' : ui.models.value;
  setBusy(true);
  try {
    ui.status.textContent = 'Discovering embedding models…';
    const models = await api.models();
    const option = (label, value) => new Option(label, value);
    ui.models.replaceChildren(option('Choose a model', ''), ...models.map(model => option(model, model)));
    ui.models.value = models.length === 1 ? models[0] : models.includes(previousModel) ? previousModel : '';
    ui.models.hidden = ui['model-label'].hidden = models.length === 1;
    if (ui.models.value) await loadSnapshot(ui.models.value);
    else ui.status.textContent = 'Choose an embedding model to create the snapshot.';
  } catch (error) {
    showError(error);
  } finally {
    setBusy(false);
  }
}

function showError(error) {
  ui.status.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
}

ui.choose.addEventListener('click', async () => {
  try {
    const chosen = await api.chooseFolder();
    if (!chosen) return;
    folder = chosen;
    await refresh({ chooseModel: true });
  } catch (error) {
    showError(error);
  }
});
ui.refresh.addEventListener('click', () => refresh());
ui.models.addEventListener('change', async () => {
  if (!ui.models.value) return;
  setBusy(true);
  try {
    await loadSnapshot(ui.models.value);
  } catch (error) {
    showError(error);
  } finally {
    setBusy(false);
  }
});
api.onProgress((done, total) => {
  ui.progress.max = total || 1;
  ui.progress.value = done;
  ui['document-progress-count'].textContent = `${done} / ${total}`;
  ui.status.textContent = 'Processing document embeddings…';
});

function select(id) {
  selected = id;
  for (const button of ui.tree.querySelectorAll('[data-id]')) {
    if (button.dataset.id === id) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  draw();
}

async function openPreview(point) {
  const request = ++previewRequest;
  try {
    const html = await api.document(point.id);
    if (request !== previewRequest || html === null) return;
    savePreviewScroll();
    select(point.id);
    ui['preview-name'].textContent = point.name;
    ui['preview-path'].textContent = point.id;
    ui['preview-body'].innerHTML = html;
    ui['preview-body'].scrollTop = previewScroll.get(point.id) ?? 0;
    ui.preview.inert = false;
    ui.preview.classList.add('open');
    ui.close.focus({ preventScroll: true });
    ui.tooltip.hidden = true;
  } catch (error) {
    showError(error);
  }
}

function savePreviewScroll() {
  if (selected !== undefined) previewScroll.set(selected, ui['preview-body'].scrollTop);
}

function closePreview() {
  previewRequest++;
  savePreviewScroll();
  ui.preview.inert = true;
  ui.preview.classList.remove('open');
  select(undefined);
}

ui.close.addEventListener('click', closePreview);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !ui.preview.inert) closePreview();
});

function projectPoints() {
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  return points.map(point => {
    const [x, y, z] = point.location;
    const depth = z * cosYaw - x * sinYaw;
    const screenX = x * cosYaw + z * sinYaw;
    const screenY = y * cosPitch - depth * sinPitch;
    const screenZ = y * sinPitch + depth * cosPitch;
    const perspective = 3 / (3 - screenZ);
    return {
      point, depth: screenZ,
      x: screenX * perspective,
      y: -screenY * perspective,
      radius: (point.outlier ? 7 : 4.5) * perspective,
    };
  });
}

function centerView(fit = false) {
  const projected = projectPoints();
  const mean = { x: 0, y: 0 };
  for (const point of projected) {
    mean.x += point.x / projected.length;
    mean.y += point.y / projected.length;
  }
  if (fit) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    let limit = Infinity;
    for (const point of projected) {
      const dx = Math.abs(point.x - mean.x);
      const dy = Math.abs(point.y - mean.y);
      const padding = point.radius + 16;
      if (dx > 1e-9) limit = Math.min(limit, (width / 2 - padding) / dx);
      if (dy > 1e-9) limit = Math.min(limit, (height / 2 - padding) / dy);
    }
    scale = Number.isFinite(limit) ? Math.max(0.001, limit) : Math.max(1, Math.min(width, height) * .34);
  }
  offsetX = -mean.x * scale;
  offsetY = -mean.y * scale;
  ui.tooltip.hidden = true;
  draw();
}

function fitView() {
  autoFit = true;
  centerView(true);
}

function draw() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#34464d';
  for (let x = (width % 28) / 2; x < width; x += 28) {
    for (let y = (height % 28) / 2; y < height; y += 28) ctx.fillRect(x, y, 1, 1);
  }

  displayed = projectPoints().filter(({ point }) => !hiddenClusters.has(point.group)).map(point => ({
    ...point,
    x: width / 2 + offsetX + point.x * scale,
    y: height / 2 + offsetY + point.y * scale,
  })).sort((left, right) => left.depth - right.depth);

  for (const { point, x, y, radius } of displayed) {
    ctx.fillStyle = colors[point.group];
    ctx.strokeStyle = '#fff4db';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (point.outlier) {
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x + radius, y);
      ctx.lineTo(x, y + radius);
      ctx.lineTo(x - radius, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.arc(x, y, radius, 0, 2 * Math.PI);
      ctx.fill();
    }
    if (point.id === selected) {
      ctx.beginPath();
      ctx.arc(x, y, radius + 4, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
}

function nearest(x, y) {
  let best;
  let minimum = Infinity;
  for (const item of displayed) {
    const distance = Math.hypot(x - item.x, y - item.y);
    if (distance <= item.radius + 5 && distance <= minimum) {
      minimum = distance;
      best = item.point;
    }
  }
  return best;
}

function showTooltip(event) {
  const point = nearest(event.offsetX, event.offsetY);
  ui.tooltip.hidden = !point;
  if (!point) return;
  const name = document.createElement('strong');
  name.textContent = point.name;
  const heading = document.createElement('small');
  heading.innerHTML = point.heading;
  ui.tooltip.replaceChildren(name, heading);
  ui.tooltip.style.left = `${Math.max(3, Math.min(event.offsetX + 13, canvas.clientWidth - ui.tooltip.offsetWidth - 3))}px`;
  ui.tooltip.style.top = `${Math.max(3, Math.min(event.offsetY + 13, canvas.clientHeight - ui.tooltip.offsetHeight - 3))}px`;
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  drag = { x: event.offsetX, y: event.offsetY, moved: false };
  canvas.setPointerCapture(event.pointerId);
  ui.tooltip.hidden = true;
});

canvas.addEventListener('pointermove', event => {
  if (!drag) return showTooltip(event);
  const dx = event.offsetX - drag.x;
  const dy = event.offsetY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  Object.assign(drag, { x: event.offsetX, y: event.offsetY, moved: true });
  yaw += dx * .009;
  pitch += dy * .009;
  if (autoFit) fitView();
  else draw();
});

canvas.addEventListener('pointerup', event => {
  const point = drag && !drag.moved && nearest(event.offsetX, event.offsetY);
  drag = undefined;
  if (point) openPreview(point);
});
canvas.addEventListener('lostpointercapture', () => { drag = undefined; });
canvas.addEventListener('pointerleave', () => { ui.tooltip.hidden = true; });
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  if (!points.length) return;
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
  const next = Math.max(.001, Math.min(Math.max(scale, 100_000), scale * Math.exp(-delta * .001)));
  const dx = event.offsetX - canvas.clientWidth / 2;
  const dy = event.offsetY - canvas.clientHeight / 2;
  offsetX = dx + (offsetX - dx) * next / scale;
  offsetY = dy + (offsetY - dy) * next / scale;
  scale = next;
  autoFit = false;
  ui.tooltip.hidden = true;
  draw();
}, { passive: false });

ui.center.addEventListener('click', () => centerView());
ui.fit.addEventListener('click', fitView);
new ResizeObserver(() => {
  if (autoFit) fitView();
  else draw();
}).observe(canvas);
fitView();
