import { createPoster } from './poster.js';
import { PaperMesh } from './paper-mesh.js';
import { cameraBasis, exportFrame, PaperView, pickPaper, project, screenPoint } from './paper-view.js';

const stage = document.querySelector('#paper-stage');
const canvas = document.querySelector('#paper-canvas');
const loading = document.querySelector('#paper-loading');
const upload = document.querySelector('#paper-upload');
const input = document.querySelector('#paper-file');
const name = document.querySelector('#paper-name');
const download = document.querySelector('#paper-download');
const undo = document.querySelector('#paper-undo');
const flat = document.querySelector('#paper-flat');
const front = document.querySelector('#paper-front');
const pinMarkers = document.querySelectorAll('.paper-pins i');
const cursor = document.querySelector('#pull-point');
const stiffness = document.querySelector('#paper-stiffness');
const crumple = document.querySelector('#paper-crumple');
const dimensions = document.querySelector('#paper-size');
const message = document.querySelector('#paper-message');
const saveLink = document.querySelector('#paper-save');
const tools = document.querySelectorAll('[data-tool][aria-pressed]');
const settings = { tool: 'pull', stiffness: .55, pinned: true, exportView: 'front', surface: 'matte' };
const camera = { yaw: -.36, pitch: .16, zoom: 1 };
const frontView = { ...cameraBasis(0, 0), distance: 8, orthographic: true };
const history = [];
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const dt = 1 / 90;
let mesh, renderer, source, gesture, paperTexture;
let animation = 0;
let settle = 0;
let lastFrame = 0;
let lag = 0;
let geometryDirty = false;
let fileRequest = 0;
let dropDepth = 0;
let busy = true;
let exporting = false;
let crumpleSeed = 49231;
let sliderSnapshot = null;

if (navigator.platform.startsWith('Mac')) document.querySelector('#paper-undo-keys').textContent = '⌘Z';
if (matchMedia('(pointer: coarse)').matches) document.querySelector('#paper-hints').textContent = 'Выберите «Вращать», чтобы сменить ракурс';

function report(text = '', error = false) {
  message.textContent = text;
  message.hidden = !text;
  message.classList.toggle('is-error', error);
}

function updateControls() {
  const ready = Boolean(renderer && mesh && !busy);
  const pulling = gesture?.type === 'pull';
  download.disabled = !ready || exporting || pulling;
  flat.disabled = !ready || pulling;
  front.disabled = !ready || pulling;
  undo.disabled = !ready || !history.length || pulling;
}

function setLoading(text) {
  busy = Boolean(text);
  loading.hidden = !text;
  if (text) loading.textContent = text;
  stage.setAttribute('aria-busy', String(busy));
  updateControls();
}

function setImage(image, label, filename, preFolded) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const sheet = new PaperMesh(width / height, preFolded);
  sheet.stiffness = settings.stiffness;
  sheet.material = settings.surface;
  sheet.setPinned(settings.pinned);
  renderer.setSource(image, sheet);
  mesh = sheet;
  source = { image, filename, width, height };
  name.textContent = label;
  name.title = label;
  canvas.setAttribute('aria-label', 'Интерактивный бумажный постер — ' + label);
  history.length = 0;
  crumple.value = '0';
  updateCrumpleControl();
  gesture = null;
  stage.classList.remove('is-grabbing');
  settle = 0;
  lag = 0;
  camera.yaw = -.36;
  camera.pitch = .16;
  camera.zoom = 1;
  updateControls();
  requestFrame();
}

function getView() {
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  const span = Math.max(mesh.height, mesh.width / aspect);
  return { ...cameraBasis(camera.yaw, camera.pitch), distance: (span * 2.04 + .32) / camera.zoom, aspect };
}

function requestFrame() {
  if (!animation && mesh && renderer) animation = requestAnimationFrame(frame);
}

function frame(now) {
  animation = 0;
  if (!renderer || !mesh) return;
  const grab = gesture?.changed && gesture.type === 'pull' ? gesture.grab : null;
  const active = grab || settle > 0;
  const elapsed = lastFrame ? clamp((now - lastFrame) / 1000, dt, .034) : dt;
  if (active) {
    lag = Math.min(lag + elapsed, dt * 3);
    while (lag >= dt) {
      mesh.step(grab, dt);
      lag -= dt;
    }
    settle = Math.max(0, settle - elapsed);
    geometryDirty = true;
  } else lag = 0;
  lastFrame = active ? now : 0;
  renderScene();
  if (grab || settle > 0) requestFrame();
}

function renderScene() {
  if (!renderer || !mesh) return;
  const pixelRatio = Math.min(1.65, devicePixelRatio || 1);
  const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
  const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  if (geometryDirty) {
    renderer.updateGeometry();
    geometryDirty = false;
  }
  const view = getView();
  renderer.draw(view, view.aspect);
  for (let i = 0; i < pinMarkers.length; i++) {
    const index = mesh.pins[i] * 3;
    pinMarkers[i].hidden = !settings.pinned;
    if (settings.pinned) positionMarker(pinMarkers[i], mesh.positions.subarray(index, index + 3), view);
  }
  if (gesture?.type === 'pull' && gesture.changed) {
    positionMarker(cursor, gesture.grab.target, view);
    cursor.hidden = false;
  } else cursor.hidden = true;
  if (!gesture && !settle) updateSize();
}

function positionMarker(element, point, view) {
  const [x, y] = project(point, view, view.aspect);
  element.style.left = ((x + 1) * 50) + '%';
  element.style.top = ((1 - y) * 50) + '%';
}

function pointOnScene(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) / rect.width * 2 - 1, y: 1 - (event.clientY - rect.top) / rect.height * 2 };
}

function remember(snapshot, amount = crumple.value, seed = crumpleSeed) {
  history.push({ mesh: snapshot, amount, seed });
  if (history.length > 24) history.shift();
}

canvas.addEventListener('pointerdown', event => {
  if (!mesh || busy || gesture || !event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  const view = getView();
  const point = pointOnScene(event);
  const canPull = event.button === 0 && settings.tool === 'pull';
  const hit = canPull ? pickPaper(mesh, point.x, point.y, view, view.aspect) : null;
  gesture = hit ? { type: 'pull', grab: mesh.grip(hit), hit, view, point, x: event.clientX, y: event.clientY }
    : { type: 'orbit', yaw: camera.yaw, pitch: camera.pitch, x: event.clientX, y: event.clientY };
  gesture.id = event.pointerId;
  canvas.setPointerCapture(event.pointerId);
  stage.classList.add('is-grabbing');
  updateControls();
});

function track(event) {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (gesture.type === 'orbit') {
    camera.yaw = (gesture.yaw - dx * .008) % (Math.PI * 2);
    camera.pitch = clamp(gesture.pitch + dy * .008, -1.43, 1.43);
    requestFrame();
    return;
  }

  if (!gesture.changed) {
    if (Math.hypot(dx, dy) < 2) return;
    remember(mesh.snapshot());
    gesture.changed = true;
    report();
  }
  const { hit, view, point, grab } = gesture;
  const to = pointOnScene(event);
  const span = Math.min(mesh.width, mesh.height);
  const movement = Math.hypot(to.x - point.x, to.y - point.y);
  const lift = Math.min(.5, movement * .53) * Math.min(1, span);
  const target = screenPoint(to.x, to.y, hit.depth, view, view.aspect);
  const liftDepth = clamp((point.y - to.y) * -.92, -.95, 1.25);
  for (let i = 0; i < 3; i++) {
    const value = event.shiftKey
      ? hit.pos[i] + view.forward[i] * liftDepth + (target[i] - hit.pos[i]) * .2
      : target[i] + view.forward[i] * lift;
    grab.goal[i] = clamp(value, -2.9, 2.9);
  }
  requestFrame();
}

canvas.addEventListener('pointermove', track);
function release(event, finish) {
  if (gesture?.id !== event.pointerId) return;
  if (finish) track(event);
  if (gesture.type === 'pull' && gesture.changed) {
    // Take a few fixed steps even if the whole gesture landed between two animation frames.
    for (let i = 0; i < 7; i++) mesh.step(gesture.grab, dt);
    geometryDirty = true;
    settle = .45;
  }
  gesture = null;
  stage.classList.remove('is-grabbing');
  updateControls();
  requestFrame();
}
canvas.addEventListener('pointerup', event => release(event, true));
canvas.addEventListener('pointercancel', event => release(event, false));
canvas.addEventListener('lostpointercapture', event => release(event, false));
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('wheel', event => {
  if (busy || !mesh || gesture) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 160 : 1;
  camera.zoom = clamp(camera.zoom * Math.exp(-event.deltaY * unit * .00145), .58, 1.32);
  requestFrame();
}, { passive: false });

canvas.addEventListener('keydown', event => {
  if (!mesh || busy || gesture || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === '+' || event.key === '=' || event.key === '-') {
    event.preventDefault();
    camera.zoom = clamp(camera.zoom * (event.key === '-' ? .9 : 1.11), .58, 1.32);
    requestFrame();
    return;
  }
  const direction = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
  if (!direction) return;
  event.preventDefault();
  const [x, y] = direction;
  if (event.shiftKey) {
    const view = getView();
    const i = Math.floor(mesh.rows / 2) * mesh.cols + Math.floor(mesh.cols / 2);
    const pos = Array.from(mesh.positions.subarray(i * 3, i * 3 + 3));
    const grip = mesh.grip({ pos, uv: Array.from(mesh.uv.subarray(i * 2, i * 2 + 2)) });
    remember(mesh.snapshot());
    grip.goal = pos.map((value, j) => value + (view.right[j] * x + view.up[j] * y) * .26 + view.forward[j] * .1);
    for (let step = 0; step < 12; step++) mesh.step(grip, dt);
    geometryDirty = true;
    settle = .45;
    updateControls();
  } else {
    camera.yaw -= x * .12;
    camera.pitch = clamp(camera.pitch - y * .12, -1.43, 1.43);
  }
  requestFrame();
});

for (const button of tools) button.addEventListener('click', () => {
  settings.tool = button.dataset.tool;
  stage.dataset.tool = settings.tool;
  for (const option of tools) option.setAttribute('aria-pressed', String(option === button));
});

stiffness.addEventListener('input', () => {
  settings.stiffness = stiffness.valueAsNumber / 100;
  if (mesh) mesh.stiffness = settings.stiffness;
  document.querySelector('#paper-stiffness-value').value = stiffness.value + '%';
  stiffness.style.setProperty('--fill', stiffness.value + '%');
});

for (const item of document.querySelectorAll('input[name="paper-mount"]')) item.addEventListener('change', () => {
  settings.pinned = item.value === 'pinned';
  if (mesh) mesh.setPinned(settings.pinned);
  requestFrame();
});

for (const item of document.querySelectorAll('input[name="paper-export-view"]')) item.addEventListener('change', () => {
  settings.exportView = item.value;
  updateSize();
});

for (const item of document.querySelectorAll('input[name="paper-surface"]')) item.addEventListener('change', () => {
  settings.surface = item.value;
  if (renderer) {
    renderer.matte = settings.surface === 'matte' && Boolean(paperTexture);
    renderer.material = settings.surface;
  }
  if (mesh) mesh.material = settings.surface;
  requestFrame();
});

function updateCrumpleControl() {
  document.querySelector('#paper-crumple-value').value = crumple.value + '%';
  crumple.style.setProperty('--fill', crumple.value + '%');
}

function applyCrumple() {
  if (!mesh || busy || gesture) return;
  mesh.crumple(settings.surface, crumple.valueAsNumber / 100, crumpleSeed);
  updateCrumpleControl();
  settle = 0;
  geometryDirty = true;
  report();
  updateControls();
  requestFrame();
}

crumple.addEventListener('pointerdown', () => { if (mesh && !busy) sliderSnapshot = { mesh: mesh.snapshot(), amount: crumple.value, seed: crumpleSeed }; });
crumple.addEventListener('keydown', () => { if (!sliderSnapshot && mesh && !busy) sliderSnapshot = { mesh: mesh.snapshot(), amount: crumple.value, seed: crumpleSeed }; });
crumple.addEventListener('input', () => {
  if (!sliderSnapshot && mesh) sliderSnapshot = { mesh: mesh.snapshot(), amount: '0', seed: crumpleSeed };
  applyCrumple();
});
crumple.addEventListener('change', () => {
  if (sliderSnapshot) {
    remember(sliderSnapshot.mesh, sliderSnapshot.amount, sliderSnapshot.seed);
    sliderSnapshot = null;
    updateControls();
  }
});
document.querySelector('#paper-variant').addEventListener('click', () => {
  if (!mesh || busy || gesture) return;
  remember(mesh.snapshot());
  crumpleSeed = (Math.random() * 4294967296) >>> 0;
  if (crumple.valueAsNumber === 0) crumple.value = '55';
  applyCrumple();
});

front.addEventListener('click', () => {
  camera.yaw = 0;
  camera.pitch = 0;
  camera.zoom = 1;
  requestFrame();
});

undo.addEventListener('click', () => {
  const previous = history.pop();
  mesh.restore(previous.mesh);
  crumple.value = previous.amount;
  crumpleSeed = previous.seed;
  updateCrumpleControl();
  settle = 0;
  geometryDirty = true;
  report();
  updateControls();
  requestFrame();
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === 'KeyZ' && !undo.disabled) {
    event.preventDefault();
    undo.click();
  }
});

flat.addEventListener('click', () => {
  remember(mesh.snapshot());
  mesh.reset();
  crumple.value = '0';
  updateCrumpleControl();
  settle = 0;
  geometryDirty = true;
  report();
  updateControls();
  requestFrame();
});

async function openImage(file) {
  if (!file || !renderer) return;
  const request = ++fileRequest;
  setLoading('Подготавливаем изображение…');
  report();
  const url = URL.createObjectURL(file);
  try {
    const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const supported = header.join(',') === '137,80,78,71,13,10,26,10' || (header[0] === 255 && header[1] === 216 && header[2] === 255);
    if (!supported) throw new Error('Выберите PNG или JPG.');
    const image = new Image();
    image.src = url;
    await image.decode();
    if (request === fileRequest) setImage(image, file.name, file.name.replace(/\.[^.]+$/, '') || 'постер', false);
  } catch (error) {
    if (request === fileRequest) report(error.name === 'EncodingError' ? 'Изображение не удалось прочитать.' : error.message, true);
  } finally {
    URL.revokeObjectURL(url);
    if (request === fileRequest) setLoading('');
  }
}

upload.addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  openImage(input.files[0]);
  input.value = '';
});
stage.addEventListener('dragenter', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  dropDepth++;
  stage.classList.add('is-dropping');
});
stage.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
stage.addEventListener('dragleave', () => {
  dropDepth = Math.max(0, dropDepth - 1);
  if (!dropDepth) stage.classList.remove('is-dropping');
});
stage.addEventListener('drop', event => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  dropDepth = 0;
  stage.classList.remove('is-dropping');
  openImage(event.dataTransfer.files[0]);
});

function getExport() {
  const view = settings.exportView === 'front' ? frontView : getView();
  const resolution = Math.min(renderer.maxOutputSize, Math.max(1600, source.width, source.height));
  return { ...exportFrame(mesh, view, resolution), view };
}

function updateSize() {
  if (!mesh || !renderer) return;
  const { width, height } = getExport();
  const text = width + ' × ' + height + ' px · прозрачный фон';
  if (dimensions.textContent !== text) dimensions.textContent = text;
}

function clearSaveLink() {
  if (saveLink.hasAttribute('href')) URL.revokeObjectURL(saveLink.href);
  saveLink.removeAttribute('href');
  saveLink.hidden = true;
}

download.addEventListener('click', async () => {
  if (!renderer || !mesh || exporting || busy) return;
  exporting = true;
  updateControls();
  const label = download.querySelector('span');
  label.textContent = 'Собираем PNG…';
  clearSaveLink();
  report();
  const filename = source.filename;
  const snapshot = document.createElement('canvas');
  try {
    const { width, height, view, crop } = getExport();
    snapshot.width = width;
    snapshot.height = height;
    canvas.width = width;
    canvas.height = height;
    if (geometryDirty) renderer.updateGeometry();
    renderer.draw(view, 1, crop);
    const ctx = snapshot.getContext('2d');
    if (!ctx) throw new Error('Canvas');
    ctx.drawImage(canvas, 0, 0);
    renderScene();
    const blob = await new Promise(resolve => snapshot.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG');
    saveLink.href = URL.createObjectURL(blob);
    saveLink.download = filename + '-бумага.png';
    saveLink.hidden = false;
    saveLink.click();
    report('PNG готов.');
  } catch {
    report('Не удалось сохранить PNG. Попробуйте снова.', true);
  } finally {
    snapshot.width = 0;
    exporting = false;
    label.textContent = 'Скачать PNG';
    updateControls();
    requestFrame();
  }
});

canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  renderer = null;
  gesture = null;
  stage.classList.remove('is-grabbing');
  setLoading('Восстанавливаем 3D-сцену…');
});
canvas.addEventListener('webglcontextrestored', () => {
  try {
    renderer = new PaperView(canvas);
    if (paperTexture) renderer.setPaperTexture(paperTexture);
    renderer.matte = settings.surface === 'matte' && Boolean(paperTexture);
    renderer.material = settings.surface;
    if (mesh) renderer.setSource(source.image, mesh);
    setLoading('');
    requestFrame();
  } catch {
    setLoading('3D-сцена недоступна. Обновите страницу.');
  }
});

new ResizeObserver(requestFrame).observe(stage);
try {
  renderer = new PaperView(canvas);
} catch (error) {
  console.error(error);
  upload.disabled = true;
  setLoading('3D-сцена недоступна в этом браузере.');
}
if (renderer) {
  try {
    const texture = new Image();
    texture.src = new URL('assets/matte-paper.png', import.meta.url);
    const [poster] = await Promise.all([createPoster(), texture.decode()]);
    paperTexture = texture;
    renderer.setPaperTexture(texture);
    renderer.matte = settings.surface === 'matte';
    renderer.material = settings.surface;
    if (!fileRequest) setImage(poster, 'Демо-постер', 'сбой-формы', false);
    else requestFrame();
  } catch (error) {
    console.error(error);
    report('Демо-постер недоступен. Можно открыть своё изображение.', true);
  } finally {
    if (!fileRequest) setLoading('');
  }
}
