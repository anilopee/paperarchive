// Center, relative diameter, and image in the transparent atlas.
const desktop = [
  [.06, .16, .25, 5], [.22, .31, .19, 0], [.18, .58, .23, 6],
  [.72, .36, .20, 2], [.97, .80, .26, 4], [.76, .86, .18, 1], [.06, 1, .21, 7],
];
const phone = [
  [.03, .27, .40, 4], [.29, .36, .32, 1], [.88, .53, .38, 6], [.04, .76, .34, 3],
];
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

export function createPaperTable(table, motionButton) {
  const balls = desktop.map(() => {
    const element = document.createElement('div');
    element.className = 'paper-ball';
    const cutout = document.createElement('div');
    cutout.className = 'paper-cutout';
    element.append(cutout);
    table.append(element);
    return {
      element, cutout, x: 0, y: 0, vx: 0, vy: 0, spin: 0, angle: Math.random() * Math.PI * 2,
      offsetX: (Math.random() - .5) * .10, offsetY: (Math.random() - .5) * .12,
      scale: .96 + Math.random() * .08,
    };
  });
  let visible = [], layout, width = 0, height = 0;
  let enabled = false, frame = 0, previousTime = 0;
  let drag = null, pointer = null;
  let introPlayed = false, listening = false, sensorGranted = false, betaOrigin = null;
  const tilt = { x: 0, y: 0 };
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const phoneLayout = () => layout === phone;
  const motionSupported = () => 'DeviceOrientationEvent' in window;

  function orientation(event) {
    if (!enabled || !phoneLayout() || reducedMotion.matches || event.gamma == null || event.beta == null) return;
    if (betaOrigin === null) betaOrigin = event.beta;
    const horizontal = clamp(event.gamma / 22, -1, 1);
    const vertical = clamp((event.beta - betaOrigin) / 22, -1, 1);
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const radians = angle * Math.PI / 180;
    const x = horizontal * Math.cos(radians) + vertical * Math.sin(radians);
    const y = vertical * Math.cos(radians) - horizontal * Math.sin(radians);
    tilt.x += (x - tilt.x) * .18;
    tilt.y += (y - tilt.y) * .18;
    if (Math.abs(tilt.x) < .08) tilt.x = 0;
    if (Math.abs(tilt.y) < .08) tilt.y = 0;
    if (tilt.x || tilt.y) wake();
  }

  function startSensor() {
    if (!listening) {
      window.addEventListener('deviceorientation', orientation, { passive: true });
      listening = true;
    }
  }

  function updateMotionButton() {
    if (!motionButton) return;
    const needsPermission = motionSupported() && typeof window.DeviceOrientationEvent.requestPermission === 'function';
    motionButton.hidden = !enabled || !phoneLayout() || reducedMotion.matches || !needsPermission || sensorGranted;
    if (enabled && phoneLayout() && !reducedMotion.matches && motionSupported() && (!needsPermission || sensorGranted)) startSensor();
  }

  motionButton?.addEventListener('click', async () => {
    try {
      sensorGranted = (await window.DeviceOrientationEvent.requestPermission()) === 'granted';
      if (sensorGranted) {
        betaOrigin = null;
        updateMotionButton();
      } else {
        motionButton.textContent = 'движение недоступно';
      }
    } catch {
      motionButton.textContent = 'движение недоступно';
    }
  });
  window.addEventListener('orientationchange', () => { betaOrigin = null; tilt.x = tilt.y = 0; });
  reducedMotion.addEventListener('change', () => { tilt.x = tilt.y = 0; updateMotionButton(); });

  function startIntro() {
    if (introPlayed || !phoneLayout() || reducedMotion.matches) return;
    introPlayed = true;
    for (const ball of visible) {
      const distances = [ball.x, width - ball.x, ball.y, height - ball.y];
      const side = distances.indexOf(Math.min(...distances));
      const offset = Math.min(34, ball.radius * .32);
      const dx = side === 0 ? -1 : side === 1 ? 1 : 0;
      const dy = side === 2 ? -1 : side === 3 ? 1 : 0;
      ball.x += dx * offset;
      ball.y += dy * offset;
      ball.vx = -dx * offset * 3.3;
      ball.vy = -dy * offset * 3.3;
      contain(ball);
      paint(ball);
    }
  }

  function paint(ball) {
    ball.element.style.transform = 'translate3d(' + (ball.x - ball.width / 2) + 'px,' + (ball.y - ball.height / 2)
      + 'px,0)';
    ball.cutout.style.transform = 'rotate(' + ball.angle + 'rad)';
  }

  function contain(ball) {
    // Keep a grabbable cap inside the window even for the cropped edge pieces.
    const margin = ball.radius * .46;
    const x = clamp(ball.x, -margin, width + margin);
    const y = clamp(ball.y, -margin, height + margin);
    if (x !== ball.x) ball.vx *= -.42;
    if (y !== ball.y) ball.vy *= -.42;
    ball.x = x;
    ball.y = y;
  }

  function resize() {
    const w = table.clientWidth, h = table.clientHeight;
    if (!w || !h || (w === width && h === height)) return;
    const next = w <= 700 || (h <= 600 && w <= 960) ? phone : desktop;
    const scale = Math.min(w, h * (next === phone && w < h ? .65 : 1.65));
    endDrag();
    visible = balls.slice(0, next.length);
    balls.forEach((ball, index) => {
      ball.element.hidden = index >= next.length;
      if (ball.element.hidden) return;
      const [x, y, diameter, tile] = next[index];
      ball.cutout.style.backgroundPosition = (tile % 4) * 100 / 3 + '% ' + Math.floor(tile / 4) * 100 + '%';
      ball.x = layout === next ? ball.x * w / width : (x + ball.offsetX) * w;
      ball.y = layout === next ? ball.y * h / height : (y + ball.offsetY) * h;
      ball.radius = diameter * scale * ball.scale / 2;
      // The transparent margins leave room for protruding corners during rotation.
      ball.width = ball.height = ball.radius * 2.45;
      ball.element.style.width = ball.width + 'px';
      ball.element.style.height = ball.height + 'px';
    });
    layout = next;
    width = w;
    height = h;
    for (const ball of visible) { contain(ball); paint(ball); }
    updateMotionButton();
  }

  function collide(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const distance = Math.hypot(dx, dy), overlap = a.radius + b.radius - distance;
    if (overlap <= 0) return;
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    const aWeight = drag?.ball === a ? 0 : 1 / a.radius ** 2;
    const bWeight = drag?.ball === b ? 0 : 1 / b.radius ** 2;
    const share = aWeight / (aWeight + bWeight);
    a.x -= nx * overlap * share;
    a.y -= ny * overlap * share;
    b.x += nx * overlap * (1 - share);
    b.y += ny * overlap * (1 - share);
    const impact = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (impact <= 0) return;
    a.vx -= nx * impact * 1.45 * share;
    a.vy -= ny * impact * 1.45 * share;
    b.vx += nx * impact * 1.45 * (1 - share);
    b.vy += ny * impact * 1.45 * (1 - share);
  }

  function step(now) {
    frame = 0;
    const dt = clamp((now - previousTime) / 1000, 0, .032);
    previousTime = now;
    const friction = Math.exp(-3.3 * dt);
    const tilted = enabled && phoneLayout() && !reducedMotion.matches && (tilt.x || tilt.y);
    for (const b of visible) {
      if (b === drag?.ball) continue;
      if (tilted) {
        b.vx += tilt.x * 115 * dt;
        b.vy += tilt.y * 115 * dt;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      b.vx *= friction;
      b.vy *= friction;
      b.spin *= friction;
      if (!tilted && Math.hypot(b.vx, b.vy) < 3) b.vx = b.vy = 0;
      if (Math.abs(b.spin) < .02) b.spin = 0;
    }
    for (let i = 0; i < visible.length; i++) {
      for (let j = i + 1; j < visible.length; j++) collide(visible[i], visible[j]);
    }
    for (const b of visible) { contain(b); paint(b); }
    if (tilted || visible.some(b => b !== drag?.ball && (b.vx || b.vy || b.spin))) frame = requestAnimationFrame(step);
  }

  function wake() {
    if (!enabled || frame) return;
    previousTime = performance.now();
    frame = requestAnimationFrame(step);
  }

  function hit(x, y) {
    return visible.findLast(b => Math.hypot(x - b.x, y - b.y) <= b.radius);
  }

  function endDrag(event) {
    if (drag && event && drag.id !== event.pointerId) return;
    if (drag) {
      const { ball, id } = drag;
      if (!event || event.type === 'pointercancel' || performance.now() - drag.time > 100) {
        ball.vx = ball.vy = ball.spin = 0;
      }
      drag = null;
      if (table.hasPointerCapture(id)) table.releasePointerCapture(id);
      wake();
    }
    pointer = null;
    table.classList.remove('holding', 'over-paper');
  }

  table.addEventListener('pointerdown', e => {
    if (!enabled || drag || e.button !== 0) return;
    const ball = hit(e.clientX, e.clientY);
    if (!ball) return;
    ball.vx = ball.vy = ball.spin = 0;
    drag = { ball, id: e.pointerId, dx: ball.x - e.clientX, dy: ball.y - e.clientY, time: performance.now() };
    table.setPointerCapture(e.pointerId);
    table.classList.add('holding');
    pointer = null;
  });

  table.addEventListener('pointermove', e => {
    if (!enabled) return;
    const x = e.clientX, y = e.clientY, now = performance.now();
    if (drag) {
      if (drag.id !== e.pointerId) return;
      const b = drag.ball, dt = Math.max(.008, (now - drag.time) / 1000);
      const dx = x + drag.dx - b.x, dy = y + drag.dy - b.y;
      b.vx = clamp(dx / dt, -1700, 1700);
      b.vy = clamp(dy / dt, -1700, 1700);
      b.spin = clamp((b.vx - b.vy) * .0018, -3, 3);
      b.angle += (dx - dy) * .0018;
      b.x += dx;
      b.y += dy;
      contain(b);
      paint(b);
      drag.time = now;
      wake();
      return;
    }
    if (e.pointerType !== 'mouse' || e.buttons) return;
    table.classList.toggle('over-paper', Boolean(hit(x, y)));
    if (pointer) {
      const dx = x - pointer.x, dy = y - pointer.y, length2 = dx * dx + dy * dy;
      const dt = Math.max(.012, (now - pointer.time) / 1000);
      for (const b of visible) {
        if (!length2) break;
        // Sweep the entire segment so a fast flick cannot skip a piece.
        const t = clamp(((b.x - pointer.x) * dx + (b.y - pointer.y) * dy) / length2, 0, 1);
        const distance = Math.hypot(pointer.x + t * dx - b.x, pointer.y + t * dy - b.y);
        if (distance > b.radius) continue;
        const strength = .24 * (1 - .5 * distance / b.radius);
        b.vx = clamp(b.vx + strength * dx / dt, -1300, 1300);
        b.vy = clamp(b.vy + strength * dy / dt, -1300, 1300);
        b.spin = clamp((b.vx - b.vy) * .002, -3, 3);
        wake();
      }
    }
    pointer = { x, y, time: now };
  });
  table.addEventListener('pointerleave', () => { pointer = null; });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) table.addEventListener(type, endDrag);
  new ResizeObserver(resize).observe(table);

  return function setActive(active) {
    enabled = active;
    endDrag();
    cancelAnimationFrame(frame);
    frame = 0;
    if (active) { resize(); startIntro(); updateMotionButton(); wake(); }
    else { tilt.x = tilt.y = 0; betaOrigin = null; updateMotionButton(); }
  };
}
