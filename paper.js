import { PaperMesh } from './paper-mesh.js?v=2';
import { cameraBasis, exportFrame, PaperView, pickPaper, project, screenPoint } from './paper-view.js?v=4';

const stage = document.querySelector('#paper-stage');
const workspace = document.querySelector('#paper-workspace');
const canvas = document.querySelector('#paper-canvas');
const loading = document.querySelector('#paper-loading');
const upload = document.querySelector('#paper-upload');
const input = document.querySelector('#paper-file');
const download = document.querySelector('#paper-download');
const undo = document.querySelector('#paper-undo');
const flat = document.querySelector('#paper-flat');
const cursor = document.querySelector('#pull-point');

const dimensions = document.querySelector('#paper-size');
const message = document.querySelector('#paper-message');
const saveLink = document.querySelector('#paper-save');
const videoDownload = document.querySelector('#video-download');
const editor = document.querySelector('#editor');
const exportToggle = document.querySelector('#export-toggle');
const exportPanel = document.querySelector('#export-panel');
const mobileUpload = document.querySelector('#mobile-upload');
const mobileMaterials = document.querySelector('#mobile-materials');
const mobileBackground = document.querySelector('#mobile-background');
const mobileButtons = [mobileMaterials, mobileBackground];

function showMobilePanel(button) {
  for (const option of mobileButtons) {
    const expanded = option === button;
    option.setAttribute('aria-expanded', String(expanded));
    document.getElementById(option.getAttribute('aria-controls')).classList.toggle('mobile-open', expanded);
  }
}

mobileUpload.addEventListener('click', () => {
  showMobilePanel(null);
  upload.click();
});
for (const button of mobileButtons) button.addEventListener('click', () => {
  showExport(false);
  showMobilePanel(button.getAttribute('aria-expanded') === 'true' ? null : button);
});
document.querySelector('.materials').addEventListener('change', () => showMobilePanel(null));

for (const button of document.querySelectorAll('.theme-switch button')) {
  button.addEventListener('click', () => {
    document.body.dataset.editorTheme = button.dataset.theme;
    for (const option of button.parentElement.querySelectorAll('button')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
  });
}

function showExport(open) {
  exportPanel.hidden = !open;
  exportToggle.setAttribute('aria-expanded', String(open));
}

exportToggle.addEventListener('click', () => {
  showMobilePanel(null);
  showExport(exportPanel.hidden);
});
document.addEventListener('pointerdown', event => {
  if (!exportPanel.hidden && !event.target.closest('.export-anchor')) showExport(false);
  if (!event.target.closest('.mobile-tools, .paper-inspector')) showMobilePanel(null);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || editor.hidden || document.querySelector('dialog[open]')) return;
  if (!exportPanel.hidden) {
    showExport(false);
    exportToggle.focus();
  } else if (mobileButtons.some(button => button.getAttribute('aria-expanded') === 'true')) {
    const active = mobileButtons.find(button => button.getAttribute('aria-expanded') === 'true');
    showMobilePanel(null);
    active.focus();
  }
});

const settings = { stiffness: .55, surface: 'matte' };
const camera = { yaw: -.36, pitch: .16, zoom: 1 };
const history = [];
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const dt = 1 / 60;
let mesh, renderer, source, gesture, paperTexture;
let animation = 0;
let settle = 0;
let lastFrame = 0;
let geometryDirty = false;
let fileRequest = 0;
let dropDepth = 0;
let busy = true;
let exporting = false;
let recording = false;
let releaseGrab = null;
let releaseSteps = 0;

if (navigator.platform.startsWith('Mac')) document.querySelector('#paper-undo-keys').textContent = '⌘Z';

function report(text = '', error = false) {
  message.textContent = text;
  message.hidden = !text;
  message.classList.toggle('is-error', error);
}

function updateControls() {
  const ready = Boolean(renderer && mesh && !busy && !recording);
  const pulling = gesture?.type === 'pull';
  download.disabled = !ready || exporting || pulling;
  videoDownload.disabled = download.disabled;
  upload.disabled = !renderer || recording;
  mobileUpload.disabled = upload.disabled;
  for (const fieldset of document.querySelectorAll('.paper-inspector fieldset')) fieldset.disabled = recording;
  flat.disabled = !ready || pulling;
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
  renderer.setSource(image, sheet);
  mesh = sheet;
  source = { image, filename, width, height };
  canvas.setAttribute('aria-label', 'Интерактивный бумажный постер — ' + label);
  history.length = 0;
  gesture = null;
  stage.classList.remove('is-grabbing');
  settle = 0;
  releaseGrab = null;
  releaseSteps = 0;
  camera.yaw = -.36;
  camera.pitch = .16;
  camera.zoom = 1;
  updateControls();
  requestFrame();
}

function getView(aspect) {
  const area = workspace.getBoundingClientRect();
  const height = Math.max(1, area.height);
  const span = Math.max(mesh.height, mesh.width / Math.max(.1, area.width / height));
  const mobile = window.matchMedia('(max-width: 760px)').matches;
  const distance = (span * (mobile ? 1.6 : 2.04) + .32) / camera.zoom;
  if (aspect !== undefined) return { ...cameraBasis(camera.yaw, camera.pitch), distance, aspect };
  const rect = canvas.getBoundingClientRect();
  return {
    ...cameraBasis(camera.yaw, camera.pitch),
    distance: distance * rect.height / height,
    aspect: rect.width / Math.max(1, rect.height),
    crop: [
      1 - (area.left + area.width / 2 - rect.left) * 2 / rect.width,
      (area.top + height / 2 - rect.top) * 2 / rect.height - 1, 1, 1,
    ],
  };
}

function requestFrame() {
  if (!animation && mesh && renderer) animation = requestAnimationFrame(frame);
}

function frame(now) {
  animation = 0;
  if (!renderer || !mesh || recording || !canvas.clientWidth) return;
  const pulling = gesture?.type === 'pull' && gesture.changed && gesture.steps > 0;
  const grab = pulling ? gesture.grab : releaseGrab;
  const active = grab || settle > 0;
  const elapsed = lastFrame ? clamp((now - lastFrame) / 1000, dt, .034) : dt;
  if (active) {
    mesh.step(grab, dt);
    const reached = grab && grab.target.every((v, i) => Math.abs(v - grab.goal[i]) < .001);
    if (pulling && reached) gesture.steps--;
    if (releaseGrab && (--releaseSteps <= 0 || reached)) {
      releaseGrab = null;
      mesh.previous.set(mesh.positions);
    }
    settle = Math.max(0, settle - elapsed);
    geometryDirty = true;
  }
  lastFrame = active ? now : 0;
  renderScene();
  if (releaseGrab || gesture?.steps > 0 || settle > 0) requestFrame();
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
  const interacting = gesture?.steps > 0 || gesture?.type === 'orbit' || releaseGrab || settle > 0;
  renderer.draw(view, view.aspect, undefined, true, Boolean(interacting));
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

function remember(snapshot) {
  history.push(snapshot);
  if (history.length > 24) history.shift();
}

canvas.addEventListener('pointerdown', event => {
  if (!mesh || busy || recording || gesture || !event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
  event.preventDefault();
  releaseGrab = null;
  releaseSteps = 0;
  canvas.focus({ preventScroll: true });
  const view = getView();
  const point = pointOnScene(event);
  const canPull = event.button === 0;
  const hit = canPull ? pickPaper(mesh, point.x, point.y, view, view.aspect) : null;
  if (hit) {
    // Freeze residual motion at the instant of picking, even before the
    // pointer crosses the drag threshold.
    settle = 0;
    mesh.previous.set(mesh.positions);
  }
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
  const movement = Math.hypot((to.x - point.x) * view.aspect, to.y - point.y);
  const lift = Math.min(.55, movement * .82) * Math.min(1, span);
  gesture.steps = 4;
  const target = screenPoint(to.x, to.y, hit.depth - (event.shiftKey ? 0 : lift), view, view.aspect);
  const liftDepth = clamp((point.y - to.y) * -.92, -.95, 1.25);
  for (let i = 0; i < 3; i++) {
    const value = event.shiftKey
      ? hit.pos[i] + view.forward[i] * liftDepth + (target[i] - hit.pos[i]) * .2
      : target[i];
    grab.goal[i] = clamp(value, -2.9, 2.9);
  }
  requestFrame();
}

canvas.addEventListener('pointermove', track);
function release(event, finish) {
  if (gesture?.id !== event.pointerId) return;
  if (finish) track(event);
  if (gesture.type === 'pull' && gesture.changed) {
    releaseGrab = gesture.grab;
    releaseSteps = finish ? 8 : 1;
    settle = .25;
  }
  gesture = null;
  stage.classList.remove('is-grabbing');
  updateControls();
  requestFrame();
}
canvas.addEventListener('pointerup', event => release(event, true));
canvas.addEventListener('pointercancel', event => release(event, false));
canvas.addEventListener('lostpointercapture', event => release(event, false));
window.addEventListener('blur', () => {
  if (gesture) release({ pointerId: gesture.id }, false);
});
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('wheel', event => {
  if (busy || !mesh || gesture || recording) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 160 : 1;
  camera.zoom = clamp(camera.zoom * Math.exp(-event.deltaY * unit * .00145), .58, 1.32);
  requestFrame();
}, { passive: false });

canvas.addEventListener('keydown', event => {
  if (!mesh || busy || recording || gesture || event.ctrlKey || event.metaKey || event.altKey) return;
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
    releaseGrab = grip;
    releaseSteps = 4;
    settle = .25;
    updateControls();
  } else {
    camera.yaw -= x * .12;
    camera.pitch = clamp(camera.pitch - y * .12, -1.43, 1.43);
  }
  requestFrame();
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

undo.addEventListener('click', () => {
  releaseGrab = null;
  releaseSteps = 0;
  mesh.restore(history.pop());
  settle = 0;
  geometryDirty = true;
  report();
  updateControls();
  requestFrame();
});
document.addEventListener('keydown', event => {
  if (!canvas.clientWidth || document.querySelector('dialog[open]')) return;
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === 'KeyZ' && !undo.disabled) {
    event.preventDefault();
    undo.click();
  }
});

flat.addEventListener('click', () => {
  releaseGrab = null;
  releaseSteps = 0;
  remember(mesh.snapshot());
  mesh.reset();
  settle = 0;
  geometryDirty = true;
  report();
  updateControls();
  requestFrame();
});

async function openImage(file) {
  if (!file || !renderer || recording) return;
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
  const view = getView(1);
  const resolution = Math.min(renderer.maxOutputSize, Math.max(1600, source.width, source.height));
  return { ...exportFrame(mesh, view, resolution), view };
}

function updateSize() {
  if (!mesh || !renderer) return;
  const { width, height } = getExport();
  const text = width + ' × ' + height + ' px · PNG с прозрачным фоном';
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
  report('Собираем PNG…');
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
    saveLink.textContent = 'Скачать готовый PNG';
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

const backgroundColor = document.querySelector('#background-color');
const backgroundFile = document.querySelector('#background-file');
const backgroundClear = document.querySelector('#background-clear');
let backgroundImage = null;
let backgroundRequest = 0;

function setBackground(color, image = null) {
  const previous = backgroundImage;
  backgroundImage = image;
  editor.classList.toggle('has-background', Boolean(color));
  editor.classList.toggle('has-background-image', Boolean(image));
  document.body.style.setProperty('--header-ground', color || '');
  editor.style.setProperty('--preview-color', color || '');
  editor.style.setProperty('--preview-image', image ? 'url("' + image.src + '")' : '');
  backgroundClear.hidden = !color;
  if (previous) URL.revokeObjectURL(previous.src);
}

function selectBackgroundColor() {
  backgroundRequest++;
  setBackground(backgroundColor.value);
}
backgroundColor.addEventListener('input', selectBackgroundColor);
backgroundColor.addEventListener('change', selectBackgroundColor);
document.querySelector('#background-upload').addEventListener('click', () => backgroundFile.click());
backgroundFile.addEventListener('change', async () => {
  const file = backgroundFile.files[0];
  backgroundFile.value = '';
  if (!file) return;
  const request = ++backgroundRequest;
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (request !== backgroundRequest) { URL.revokeObjectURL(url); return; }
    setBackground(backgroundColor.value, image);
    report();
  } catch {
    URL.revokeObjectURL(url);
    if (request === backgroundRequest) report('Не удалось открыть изображение фона.', true);
  }
});
backgroundClear.addEventListener('click', () => {
  backgroundRequest++;
  backgroundColor.value = '#ffffff';
  setBackground(null);
});

videoDownload.addEventListener('click', async () => {
  if (!mesh || !renderer || busy || exporting || recording || gesture) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    report('Этот браузер не поддерживает запись видео.', true);
    return;
  }
  const format = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!format) { report('Этот браузер не поддерживает запись WebM.', true); return; }
  recording = true;
  updateControls();
  clearSaveLink();
  report('Записываем видео…');
  const initialCamera = { ...camera };
  const previewAspect = workspace.clientWidth / Math.max(1, workspace.clientHeight);
  const image = backgroundImage;
  const color = editor.style.getPropertyValue('--preview-color') || getComputedStyle(editor).backgroundColor;
  const output = document.createElement('canvas');
  output.width = 1280;
  output.height = 720;
  const chunks = [];
  let stream, recorder;
  try {
    const context = output.getContext('2d');
    if (!context) throw new Error('Canvas');
    stream = output.captureStream(30);
    recorder = new MediaRecorder(stream, { mimeType: format, videoBitsPerSecond: 8000000 });
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    let recordingError;
    const finished = new Promise(resolve => {
      recorder.onstop = resolve;
      recorder.onerror = event => { recordingError = event.error || new Error('Video recording failed'); };
    });
    recorder.start();
    const duration = 6000;
    canvas.width = output.width;
    canvas.height = output.height;
    renderer.updateGeometry();
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const start = await nextFrame();
    let now = start;
    while (true) {
      if (recordingError) throw recordingError;
      const progress = clamp((now - start) / duration, 0, 1);
      camera.yaw = initialCamera.yaw + progress * Math.PI * 2;
      renderer.draw(getView(previewAspect), output.width / output.height);
      context.fillStyle = color;
      context.fillRect(0, 0, output.width, output.height);
      if (image) {
        const scale = Math.max(output.width / image.width, output.height / image.height);
        const width = image.width * scale, height = image.height * scale;
        context.drawImage(image, (output.width - width) / 2, (output.height - height) / 2, width, height);
      }
      context.drawImage(canvas, 0, 0);
      if (progress === 1) break;
      now = await nextFrame();
    }
    recorder.stop();
    await finished;
    if (recordingError) throw recordingError;
    if (!chunks.length) throw new Error('Empty video');
    clearSaveLink();
    saveLink.href = URL.createObjectURL(new Blob(chunks, { type: format }));
    saveLink.download = source.filename + '-поворот.webm';
    saveLink.textContent = 'Скачать готовое видео';
    saveLink.hidden = false;
    saveLink.click();
    report('Видео готово · WebM');
  } catch {
    if (recorder?.state === 'recording') recorder.stop();
    report('Не удалось сохранить видео. Попробуйте ещё раз.', true);
  } finally {
    stream?.getTracks().forEach(track => track.stop());
    Object.assign(camera, initialCamera);
    recording = false;
    geometryDirty = true;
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
new ResizeObserver(requestFrame).observe(workspace);
editor.addEventListener('scroll', () => {
  document.body.classList.toggle('editor-scrolled', editor.scrollTop > 12);
  requestFrame();
}, { passive: true });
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
    const poster = new Image();
    poster.src = new URL('assets/preview-poster.png?v=2', import.meta.url);
    await Promise.all([poster.decode(), texture.decode()]);
    paperTexture = texture;
    renderer.setPaperTexture(texture);
    renderer.matte = settings.surface === 'matte';
    renderer.material = settings.surface;
    if (!fileRequest) setImage(poster, 'превью плакат', 'превью плакат', false);
    else requestFrame();
  } catch (error) {
    console.error(error);
    report('Демо-постер недоступен. Можно открыть своё изображение.', true);
  } finally {
    if (!fileRequest) setLoading('');
  }
}
