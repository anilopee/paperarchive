// The first four pieces are cropped from the supplied four-photo reference.
const photos = [
  { file: 'assorted', aspect: 581 / 535, size: '200% 200%', position: '0% 0%' },
  { file: 'assorted', aspect: 581 / 535, size: '200% 200%', position: '100% 0%' },
  { file: 'assorted', aspect: 581 / 535, size: '200% 200%', position: '0% 100%' },
  { file: 'assorted', aspect: 581 / 535, size: '200% 200%', position: '100% 100%' },
  { file: 'smooth', aspect: 2 / 3, size: '100% 100%', position: 'center', brightness: 1.055 },
  { file: 'ruled', aspect: 612 / 506, size: '100% 100%', position: 'center' },
];
// Center, relative diameter, and photograph.
const desktop = [
  [.06, .16, .30, 0], [.25, .35, .17, 5], [.15, .66, .26, 2],
  [.70, .40, .24, 4], [.76, .88, .29, 3], [.98, .17, .24, 1],
];
const phone = [
  [.03, .27, .54, 0], [.32, .39, .29, 5], [.88, .56, .42, 2], [.04, .79, .37, 3],
];
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

export function createPaperTable(table) {
  const balls = desktop.map(() => {
    const element = document.createElement('div');
    element.className = 'paper-ball';
    table.append(element);
    return {
      element, x: 0, y: 0, vx: 0, vy: 0, spin: 0, angle: Math.random() * Math.PI * 2,
      offsetX: (Math.random() - .5) * .10, offsetY: (Math.random() - .5) * .12,
      scale: .88 + Math.random() * .24,
    };
  });
  let visible = [], layout, width = 0, height = 0;
  let enabled = false, frame = 0, previousTime = 0;
  let drag = null, pointer = null;

  function paint(ball) {
    ball.element.style.transform = 'translate3d(' + (ball.x - ball.width / 2) + 'px,' + (ball.y - ball.height / 2)
      + 'px,0) rotate(' + ball.angle + 'rad)';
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
      const [x, y, diameter, photoIndex] = next[index];
      const photo = photos[photoIndex];
      ball.element.style.backgroundImage = 'url("assets/paper-photo-' + photo.file + '.png")';
      ball.element.style.backgroundSize = photo.size;
      ball.element.style.backgroundPosition = photo.position;
      ball.element.style.filter = 'brightness(' + (photo.brightness || 1) + ')';
      ball.x = layout === next ? ball.x * w / width : (x + ball.offsetX) * w;
      ball.y = layout === next ? ball.y * h / height : (y + ball.offsetY) * h;
      ball.radius = diameter * scale * ball.scale / 2;
      // Keep the proportions of the photograph, including room for its shadow.
      ball.width = ball.radius * 2.45 * Math.sqrt(photo.aspect);
      ball.height = ball.radius * 2.45 / Math.sqrt(photo.aspect);
      ball.element.style.width = ball.width + 'px';
      ball.element.style.height = ball.height + 'px';
    });
    layout = next;
    width = w;
    height = h;
    for (const ball of visible) { contain(ball); paint(ball); }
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
    for (const b of visible) {
      if (b === drag?.ball) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      b.vx *= friction;
      b.vy *= friction;
      b.spin *= friction;
      if (Math.hypot(b.vx, b.vy) < 3) b.vx = b.vy = 0;
      if (Math.abs(b.spin) < .02) b.spin = 0;
    }
    for (let i = 0; i < visible.length; i++) {
      for (let j = i + 1; j < visible.length; j++) collide(visible[i], visible[j]);
    }
    for (const b of visible) { contain(b); paint(b); }
    if (visible.some(b => b !== drag?.ball && (b.vx || b.vy || b.spin))) frame = requestAnimationFrame(step);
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
    if (active) { resize(); wake(); }
  };
}
