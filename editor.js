import { createCanvas, createPainter, outputLayout, pixelBounds, PullField, unionBounds } from './warp.js';
import { createPoster } from './poster.js';

const stage = document.querySelector('#stage');
const preview = document.querySelector('#preview');
const touchArea = document.querySelector('#poster-touch');
const brush = document.querySelector('#brush');
const fileInput = document.querySelector('#file');
const fileName = document.querySelector('#file-name');
const loading = document.querySelector('#loading');
const download = document.querySelector('#download');
const exportSize = document.querySelector('#export-size');
const message = document.querySelector('#message');
const undo = document.querySelector('#undo');
const reset = document.querySelector('#reset');
const compareButtons = document.querySelectorAll('[data-view]');

const settings = { effect: 'flow', edge: 'distorted', strength: .75, size: .44 };
const history = [];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
// Full-resolution export can hold several RGBA surfaces at once.
const exportPixelBudget = navigator.deviceMemory ? clamp(navigator.deviceMemory * 8000000, 12000000, 48000000) : 32000000;
const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let artwork;
let framePending = false;
let repaintAll = false;
let dirty;
let originalView = false;
let drag;
let dragDepth = 0;
let exportBusy = false;
let loadingSource = true;
let loadVersion = 0;
let placement;
let brushPoint;

if (navigator.platform.startsWith('Mac')) document.querySelector('#undo-keys').textContent = '⌘Z';

function setSource(image, label, filename) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const factor = Math.min(1, 900 / Math.max(width, height));
  const small = resizeSource(image, Math.max(1, Math.round(width * factor)), Math.max(1, Math.round(height * factor)));
  const field = new PullField(small.width, small.height);
  const { margin } = field;
  const layout = { width: small.width, height: small.height, padX: margin, padY: margin, outputWidth: small.width + 2 * margin, outputHeight: small.height + 2 * margin };
  preview.width = layout.outputWidth;
  preview.height = layout.outputHeight;
  const paint = createPainter(small, preview, layout, field);
  artwork = { image, small, field, layout, paint, width, height, filename, exportFactor: 1 };
  fileName.textContent = label;
  fileName.title = label;
  preview.setAttribute('aria-label', `Предпросмотр — ${label}`);
  history.length = 0;
  brushPoint = null;
  drag = null;
  stage.classList.remove('is-pulling');
  setView(false);
  updateActions();
}

function resizeSource(image, width, height) {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Не удалось создать холст');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

function setLoading(busy) {
  loadingSource = busy;
  stage.setAttribute('aria-busy', String(busy));
  loading.hidden = !busy;
  download.disabled = busy || exportBusy || !artwork;
  updateActions();
}

function updateActions() {
  undo.disabled = loadingSource || Boolean(drag) || !history.length;
  reset.disabled = loadingSource || Boolean(drag) || !artwork?.field.bounds;
}

function setView(before) {
  if (drag) return;
  originalView = before;
  for (const button of compareButtons) button.setAttribute('aria-pressed', String((button.dataset.view === 'before') === before));
  requestRender(true);
}

function report(text = '', error = false) {
  message.textContent = text;
  message.hidden = !text;
  message.classList.toggle('is-error', error);
}

function requestRender(full = false, bounds = null) {
  repaintAll ||= full;
  dirty = unionBounds(dirty, bounds);
  if (framePending) return;
  framePending = true;
  requestAnimationFrame(() => {
    framePending = false;
    renderPreview();
  });
}

function renderPreview() {
  if (!artwork) return;
  const { field, small, layout, paint } = artwork;
  if (repaintAll) {
    const context = preview.getContext('2d');
    context.clearRect(0, 0, preview.width, preview.height);
    context.drawImage(small, layout.padX, layout.padY);
  }
  const bounds = repaintAll ? field.bounds : dirty;
  if (bounds && !originalView) paint(pixelBounds(bounds, field, layout), field.offsets, settings.edge === 'contained');
  repaintAll = false;
  dirty = null;

  if (!drag || !placement) positionArtwork();
  positionBrush();
  updateExportSize();
}

function positionArtwork() {
  const { field, layout } = artwork;
  const extension = settings.edge === 'distorted' && !originalView ? field.bounds : null;
  const original = { left: 0, top: 0, right: field.width, bottom: field.height };
  const hit = unionBounds(original, extension);
  const reserve = settings.edge === 'distorted' ? Math.min(field.width, field.height) * .1 : 0;
  const width = field.width + 2 * Math.max(reserve, -hit.left, hit.right - field.width);
  const height = field.height + 2 * Math.max(reserve, -hit.top, hit.bottom - field.height);
  const stageWidth = stage.clientWidth;
  const stageHeight = stage.clientHeight;
  const zoom = Math.min(Math.max(1, stageWidth - 40) / width, Math.max(1, stageHeight - 50) / height);
  placement = { zoom, left: (stageWidth - field.width * zoom) / 2, top: (stageHeight - field.height * zoom) / 2 };
  preview.style.width = `${layout.outputWidth * zoom}px`;
  preview.style.height = `${layout.outputHeight * zoom}px`;
  preview.hidden = false;
  touchArea.style.left = `${placement.left + hit.left * zoom}px`;
  touchArea.style.top = `${placement.top + hit.top * zoom}px`;
  touchArea.style.width = `${(hit.right - hit.left) * zoom}px`;
  touchArea.style.height = `${(hit.bottom - hit.top) * zoom}px`;
  touchArea.hidden = false;
}

function radius() {
  const { field } = artwork;
  return Math.max(field.spacing * 1.75, settings.size * Math.min(field.width, field.height) / 2);
}

function positionBrush() {
  if (!brushPoint || !placement || loadingSource) {
    brush.hidden = true;
    return;
  }
  const { left, top, zoom } = placement;
  const diameter = (drag?.radius ?? radius()) * zoom * 2;
  brush.style.width = `${diameter}px`;
  brush.style.height = `${diameter}px`;
  brush.style.left = `${left + brushPoint.x * zoom}px`;
  brush.style.top = `${top + brushPoint.y * zoom}px`;
  brush.hidden = false;
}

function constrainPoint(point) {
  const { width, height, margin } = artwork.field;
  const allowance = settings.edge === 'distorted' ? margin : 0;
  return { x: clamp(point.x, -allowance, width + allowance), y: clamp(point.y, -allowance, height + allowance) };
}

function pointerPoint(event) {
  const rect = stage.getBoundingClientRect();
  const { left, top, zoom } = placement;
  return constrainPoint({ x: (event.clientX - rect.left - left - stage.clientLeft) / zoom, y: (event.clientY - rect.top - top - stage.clientTop) / zoom });
}

function remember(snapshot) {
  history.push(snapshot);
  if (history.length > 32) history.shift();
}

touchArea.addEventListener('pointerdown', event => {
  if (drag || !event.isPrimary || event.button !== 0 || loadingSource || !artwork) return;
  event.preventDefault();
  stage.focus({ preventScroll: true });
  const point = pointerPoint(event);
  if (originalView) setView(false);
  drag = { id: event.pointerId, point, before: artwork.field.snapshot(), radius: radius(), effect: settings.effect, strength: settings.strength };
  brushPoint = point;
  stage.setPointerCapture(event.pointerId);
  stage.classList.add('is-pulling');
  updateActions();
  positionBrush();
});

function continuePull(event) {
  const point = pointerPoint(event);
  const distance = Math.hypot(point.x - drag.point.x, point.y - drag.point.y);
  if (distance < .65 / placement.zoom) return;
  const bounds = artwork.field.pull(drag.point, point, drag.radius, drag.strength, drag.effect);
  drag.point = point;
  if (!bounds) return;
  if (drag.before) {
    remember(drag.before);
    drag.before = null;
    report();
  }
  requestRender(false, bounds);
}

stage.addEventListener('pointermove', event => {
  if (!placement || loadingSource || !artwork) return;
  if (drag?.id === event.pointerId) {
    const coalesced = event.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event]) continuePull(sample);
    brushPoint = pointerPoint(event);
  } else if (!drag) {
    brushPoint = event.target === touchArea && event.pointerType !== 'touch' ? pointerPoint(event) : null;
  }
  positionBrush();
});

function finishPull(event, complete) {
  if (drag?.id !== event.pointerId) return;
  if (complete) continuePull(event);
  drag = null;
  brushPoint = complete && event.pointerType !== 'touch' ? pointerPoint(event) : null;
  stage.classList.remove('is-pulling');
  updateActions();
  requestRender();
}

stage.addEventListener('pointerup', event => finishPull(event, true));
stage.addEventListener('pointercancel', event => finishPull(event, false));
stage.addEventListener('lostpointercapture', event => finishPull(event, false));
stage.addEventListener('pointerleave', () => {
  if (drag) return;
  brushPoint = null;
  positionBrush();
});

stage.addEventListener('keydown', event => {
  const vector = arrows[event.key];
  if (!vector || !artwork || loadingSource || drag || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  const { field } = artwork;
  const from = brushPoint || { x: field.width / 2, y: field.height / 2 };
  const step = Math.max(2, Math.min(field.width, field.height) * .024);
  const to = constrainPoint({ x: from.x + vector[0] * step, y: from.y + vector[1] * step });
  brushPoint = to;
  if (event.shiftKey && settings.strength) {
    const snapshot = field.snapshot();
    const bounds = field.pull(from, to, radius(), settings.strength, settings.effect);
    if (bounds) {
      remember(snapshot);
      report();
      if (originalView) setView(false);
      updateActions();
      requestRender(false, bounds);
    }
  }
  positionBrush();
});
stage.addEventListener('blur', () => {
  if (!drag) brushPoint = null;
  positionBrush();
});

for (const button of compareButtons) button.addEventListener('click', () => setView(button.dataset.view === 'before'));
undo.addEventListener('click', () => {
  artwork.field.restore(history.pop());
  report();
  setView(false);
  updateActions();
});
reset.addEventListener('click', () => {
  remember(artwork.field.snapshot());
  artwork.field.clear();
  report();
  setView(false);
  updateActions();
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey && !undo.disabled) {
    event.preventDefault();
    undo.click();
  }
});
for (const input of document.querySelectorAll('input[type="radio"]')) {
  input.addEventListener('change', () => {
    settings[input.name] = input.value;
    if (input.name === 'edge') requestRender(true);
  });
}
for (const control of ['strength', 'size']) {
  const slider = document.querySelector(`#${control}`);
  const output = document.querySelector(`#${control}-value`);
  slider.addEventListener('input', () => {
    settings[control] = slider.valueAsNumber / 100;
    output.value = `${slider.value}%`;
    const fill = (slider.valueAsNumber - Number(slider.min)) / (Number(slider.max) - Number(slider.min));
    slider.style.setProperty('--fill', `${fill * 100}%`);
    positionBrush();
  });
}

async function openImage(file) {
  if (!file) return;
  const id = ++loadVersion;
  setLoading(true);
  report();
  let url;
  try {
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const png = signature.join(',') === '137,80,78,71,13,10,26,10';
    const jpeg = signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
    if (!png && !jpeg) throw new Error('Выберите изображение в формате PNG или JPG.');
    url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('Не удалось прочитать изображение. Попробуйте другой файл.');
    }
    if (id === loadVersion) setSource(image, file.name, file.name.replace(/\.[^.]+$/, '') || 'poster');
  } catch (error) {
    if (id === loadVersion) report(error.message, true);
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (id === loadVersion) setLoading(false);
  }
}

document.querySelector('#upload').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  openImage(fileInput.files[0]);
  fileInput.value = '';
});
stage.addEventListener('dragenter', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  stage.classList.add('is-dropping');
});
stage.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
stage.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) stage.classList.remove('is-dropping');
});
stage.addEventListener('drop', event => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  dragDepth = 0;
  stage.classList.remove('is-dropping');
  openImage(event.dataTransfer.files[0]);
});

function getExportLayout(source, bounds, edge) {
  const native = outputLayout(source.width, source.height, source.field, bounds, edge);
  const factor = Math.min(source.exportFactor, 16384 / Math.max(native.outputWidth, native.outputHeight), Math.sqrt(exportPixelBudget / (native.outputWidth * native.outputHeight)));
  const width = Math.max(1, Math.floor(source.width * factor));
  const height = Math.max(1, Math.floor(source.height * factor));
  return outputLayout(width, height, source.field, bounds, edge);
}

function updateExportSize() {
  if (!artwork) return;
  const bounds = originalView ? null : artwork.field.bounds;
  const { width, height, outputWidth, outputHeight } = getExportLayout(artwork, bounds, settings.edge);
  const reduced = width !== artwork.width || height !== artwork.height;
  const text = `${outputWidth} × ${outputHeight} px${reduced ? ' · уменьшено' : ''}`;
  if (exportSize.textContent !== text) exportSize.textContent = text;
}

function afterPaint() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

download.addEventListener('click', async () => {
  if (exportBusy || loadingSource || !artwork) return;
  exportBusy = true;
  download.disabled = true;
  const label = download.querySelector('span');
  label.textContent = 'Собираем PNG…';
  const source = artwork;
  const edge = settings.edge;
  const snapshot = !originalView && source.field.bounds ? source.field.snapshot() : null;
  const layout = getExportLayout(source, snapshot?.bounds, edge);
  const surfaces = [];
  report();

  try {
    await afterPaint();
    const input = resizeSource(source.image, layout.width, layout.height);
    surfaces.push(input);
    let output = input;
    if (snapshot) {
      output = createCanvas(layout.outputWidth, layout.outputHeight);
      surfaces.push(output);
      output.getContext('2d').drawImage(input, layout.padX, layout.padY);
      const paint = createPainter(input, output, layout, source.field);
      const region = pixelBounds(snapshot.bounds, source.field, layout);
      for (let row = region.top; row < region.bottom; row += 128) {
        paint({ ...region, top: row, bottom: Math.min(row + 128, region.bottom) }, snapshot.offsets, edge === 'contained');
        await afterPaint();
      }
    }

    const blob = await new Promise(resolve => output.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Не удалось сформировать PNG');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${source.filename}-сдвиг.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    if (source === artwork) report('PNG готов.');
  } catch {
    if (source === artwork && Math.max(layout.width, layout.height) > 700) {
      source.exportFactor = Math.max(layout.width / source.width, layout.height / source.height) * .7;
      updateExportSize();
      report('Браузеру не хватило памяти. Размер PNG уменьшен, можно повторить скачивание.', true);
    } else if (source === artwork) {
      report('Не удалось создать PNG. Попробуйте изображение меньшего размера.', true);
    }
  } finally {
    for (const canvas of surfaces) canvas.width = 0;
    exportBusy = false;
    download.disabled = loadingSource || !artwork;
    label.textContent = 'Скачать PNG';
  }
});

new ResizeObserver(() => requestRender()).observe(stage);
try {
  const poster = await createPoster();
  if (!loadVersion) setSource(poster, 'Демо-постер', 'сбой-формы');
} catch {
  if (!loadVersion) report('Демо-постер недоступен. Откройте своё изображение.', true);
} finally {
  if (!loadVersion) setLoading(false);
}
