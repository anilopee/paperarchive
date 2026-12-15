const SHEET_SPAN = 2.65;
const CELLS = 34;
const STEPS = 5;
const TAU = Math.PI * 2;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const PROFILES = {
  matte: { bend: .24, yield: .20, plastic: .24, damping: .75, gravity: 1.24 },
  gloss: { bend: .27, yield: .17, plastic: .26, damping: .75, gravity: 1.24 },
  vinyl: { bend: .16, yield: .50, plastic: .035, damping: .83, gravity: 1.35 },
  tulle: { bend: .025, yield: 1.1, plastic: .008, damping: .88, gravity: 2.0 },
  wrap: { bend: .32, yield: .14, plastic: .29, damping: .73, gravity: 1.1 },
  foil: { bend: .19, yield: .09, plastic: .32, damping: .72, gravity: .8 },
  smooth: { bend: .24, yield: .20, plastic: .24, damping: .75, gravity: 1.24 },
};

export class PaperMesh {
  constructor(aspect, preFolded) {
    this.width = SHEET_SPAN * Math.min(1, aspect);
    this.height = SHEET_SPAN * Math.min(1, 1 / aspect);
    this.cols = Math.max(4, Math.round(CELLS * this.width / SHEET_SPAN)) + 1;
    this.rows = Math.max(4, Math.round(CELLS * this.height / SHEET_SPAN)) + 1;
    const count = this.cols * this.rows;
    this.spacing = Math.hypot(this.width / (this.cols - 1), this.height / (this.rows - 1)) / Math.SQRT2;
    this.positions = new Float32Array(count * 3);
    this.previous = new Float32Array(count * 3);
    this.flat = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    this.uv = new Float32Array(count * 2);
    this.weights = new Float32Array(count).fill(1);
    this.pins = [0, this.cols - 1];
    this.springs = [];
    this.hinges = [];
    this.stiffness = .55;
    this.material = 'matte';
    this.pinned = false;
    this.setPinned(false);
    this.buildGeometry();
    this.reset(preFolded);
  }

  buildGeometry() {
    const mesh = this;
    const triangles = [];
    const edges = new Map();
    const { cols, rows, flat, uv } = this;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col;
        const u = col / (cols - 1);
        const v = row / (rows - 1);
        flat.set([(u - .5) * this.width, (.5 - v) * this.height, 0], i * 3);
        uv.set([u, v], i * 2);
        if (row + 1 === rows || col + 1 === cols) continue;
        const down = i + cols;
        if ((row + col) % 2) triangles.push(i, down, down + 1, i, down + 1, i + 1);
        else triangles.push(i, down, i + 1, i + 1, down, down + 1);
      }
    }
    for (let i = 0; i < triangles.length; i += 3) {
      addEdge(triangles[i], triangles[i + 1], triangles[i + 2]);
      addEdge(triangles[i + 1], triangles[i + 2], triangles[i]);
      addEdge(triangles[i + 2], triangles[i], triangles[i + 1]);
    }

    const boundary = [];
    for (const { a, b, c, interior } of edges.values()) if (!interior) boundary.push(a, b);
    this.triangles = new Uint16Array(triangles);
    this.boundary = new Uint16Array(boundary);

    function addEdge(a, b, c) {
      const key = Math.min(a, b) * flat.length + Math.max(a, b);
      const edge = edges.get(key);
      if (edge) {
        edge.interior = true;
        mesh.hinges.push({ a: b * 3, b: a * 3, c: edge.c * 3, d: c * 3, rest: 0 });
      } else {
        edges.set(key, { a, b, c, interior: false });
        const az = a * 3;
        const bz = b * 3;
        mesh.springs.push({ a: az, b: bz, rest: Math.hypot(flat[az] - flat[bz], flat[az + 1] - flat[bz + 1]) });
      }
    }
  }

  reset(preFolded = false) {
    this.positions.set(this.flat);
    if (preFolded) {
      const shorter = Math.min(this.width, this.height);
      const p = this.positions;
      for (let i = 0; i < p.length; i += 3) {
        fold(p, i, .8, -.6, shorter * .21, 1.21);
        fold(p, i, -.6, -.8, shorter * .23, -.68);
        p[i + 2] += .07 * (1 - (p[i + 1] * 2 / this.height) ** 2) * Math.sin(p[i] * 2.1 + .45);
      }
    }
    this.pointsToRest = new Float32Array(this.positions);
    this.previous.set(this.positions);
    for (const hinge of this.hinges) {
      hinge.rest = 0;
      if (preFolded) this.bend(hinge, 0, 1);
    }
  }

  crumple(material, amount, seed) {
    this.positions.set(this.flat);
    const p = this.positions;
    const short = Math.min(this.width, this.height);
    let state = seed >>> 0;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const waves = [];
    const count = material === 'tulle' ? 4 : material === 'vinyl' ? 7 : material === 'foil' ? 9 : 6;
    for (let j = 0; j < count; j++) {
      const angle = material === 'tulle' ? .1 + (random() - .5) * .5 : random() * Math.PI;
      waves.push({ nx: Math.cos(angle), ny: Math.sin(angle), offset: (random() - .5) * short * .9,
        width: short * (material === 'tulle' ? .22 + random() * .12 : .06 + random() * .12),
        amplitude: short * (.035 + random() * .1) * (random() < .5 ? -1 : 1),
        center: (random() - .5) * short, length: short * (.4 + random() * .65) });
    }
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1];
      let height = 0;
      for (const wave of waves) {
        const across = (x * wave.nx + y * wave.ny - wave.offset) / wave.width;
        const along = (-x * wave.ny + y * wave.nx - wave.center) / wave.length;
        const taper = Math.exp(-along * along * 1.6);
        const ridge = material === 'tulle' || material === 'vinyl'
          ? Math.exp(-across * across * .6) : Math.max(0, 1 - Math.abs(across));
        height += wave.amplitude * ridge * taper;
      }
      p[i + 2] = height * amount;
      p[i] -= x * amount * .025;
      p[i + 1] -= y * amount * .025;
    }
    this.previous.set(p);
    this.pointsToRest.set(p);
    for (const hinge of this.hinges) this.bend(hinge, 0, 1);
  }

  setPinned(pinned) {
    this.pinned = pinned;
    for (const vertex of this.pins) this.weights[vertex] = pinned ? 0 : 1;
    if (this.pointsToRest && pinned) {
      for (const vertex of this.pins) {
        const i = vertex * 3;
        this.pointsToRest.set(this.positions.subarray(i, i + 3), i);
      }
    }
  }

  snapshot() {
    return { positions: this.positions.slice(), bends: Float32Array.from(this.hinges, hinge => hinge.rest), support: this.pointsToRest.slice() };
  }

  restore(snapshot) {
    this.positions.set(snapshot.positions);
    this.previous.set(snapshot.positions);
    this.pointsToRest.set(snapshot.support);
    this.hinges.forEach((hinge, i) => { hinge.rest = snapshot.bends[i]; });
  }

  grip(hit) {
    const { pos, uv } = hit;
    const r = Math.max(.20, this.spacing * 3);
    const vertices = [];
    for (let i = 0; i < this.weights.length; i++) {
      if (!this.weights[i]) continue;
      const d = Math.hypot((this.uv[i * 2] - uv[0]) * this.width, (this.uv[i * 2 + 1] - uv[1]) * this.height);
      if (d >= r) continue;
      const j = i * 3;
      const p = this.positions;
      const weight = .82 * (1 - (d / r) ** 2) ** 2;
      vertices.push({ i: j, weight, x: p[j] - pos[0], y: p[j + 1] - pos[1], z: p[j + 2] - pos[2] });
    }
    return { vertices, target: pos.slice(), goal: pos.slice() };
  }

  step(grab, dt) {
    const p = this.positions;
    const old = this.previous;
    const w = this.weights;
    const profile = PROFILES[this.material] || PROFILES.matte;
    const previousTarget = grab ? grab.target.slice() : null;
    const retainedVelocity = grab ? Math.max(.8, profile.damping) : profile.damping;
    const bendStrength = profile.bend * (.55 + this.stiffness);
    for (let i = 0; i < p.length; i++) {
      if (!w[(i / 3) | 0]) continue;
      const start = p[i];
      const gravity = this.pinned && i % 3 === 1 ? -profile.gravity * dt * dt : 0;
      p[i] += (start - old[i]) * retainedVelocity + gravity;
      old[i] = start;
    }

    if (grab) {
      const d = Math.hypot(grab.goal[0] - grab.target[0], grab.goal[1] - grab.target[1], grab.goal[2] - grab.target[2]);
      const rate = Math.min(.35, this.spacing * .45 / Math.max(.001, d));
      for (let j = 0; j < 3; j++) grab.target[j] += (grab.goal[j] - grab.target[j]) * rate;
    }

    for (let iteration = 0; iteration < STEPS; iteration++) {
      for (const { a, b, rest } of this.springs) {
        const dx = p[b] - p[a];
        const dy = p[b + 1] - p[a + 1];
        const dz = p[b + 2] - p[a + 2];
        const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const wa = w[a / 3];
        const wb = w[b / 3];
        if (length < 1e-7 || wa + wb === 0) continue;
        const change = (length - rest) / (length * (wa + wb)) * .94;
        p[a] += dx * change * wa; p[a + 1] += dy * change * wa; p[a + 2] += dz * change * wa;
        p[b] -= dx * change * wb; p[b + 1] -= dy * change * wb; p[b + 2] -= dz * change * wb;
      }
      for (const hinge of this.hinges) this.bend(hinge, bendStrength, 0);
      if (grab) {
        for (const point of grab.vertices) {
          const { i, weight, x, y, z } = point;
          p[i] += (grab.target[0] + x - p[i]) * weight;
          p[i + 1] += (grab.target[1] + y - p[i + 1]) * weight;
          p[i + 2] += (grab.target[2] + z - p[i + 2]) * weight;
        }
      }
      if (iteration === STEPS - 1) this.separateLayers();
      if (this.pinned) {
        for (const vertex of this.pins) {
          const i = vertex * 3;
          p.set(this.pointsToRest.subarray(i, i + 3), i);
        }
      }
    }

    this.preventCrossing();
    if (!this.isValidShape()) {
      // Keep the largest safe part of this step. Rejecting the whole mesh whenever
      // one triangle exceeds a limit otherwise locks every later gesture.
      const proposed = p.slice();
      let lower = 0;
      let upper = 1;
      for (let attempt = 0; attempt < 9; attempt++) {
        const fraction = (lower + upper) / 2;
        for (let i = 0; i < p.length; i++) p[i] = old[i] + (proposed[i] - old[i]) * fraction;
        if (this.isValidShape()) lower = fraction;
        else upper = fraction;
      }
      for (let i = 0; i < p.length; i++) p[i] = old[i] + (proposed[i] - old[i]) * lower;
      if (grab) {
        for (let i = 0; i < 3; i++) grab.target[i] = previousTarget[i] + (grab.target[i] - previousTarget[i]) * lower;
      }
    }

    if (grab) for (const hinge of this.hinges) this.bend(hinge, 0, profile.plastic);
    if (!this.pinned && !grab) this.center(.04);
  }

  isValidShape() {
    const p = this.positions, old = this.previous, triangles = this.triangles;
    for (const { a, b, rest } of this.springs) {
      const length = Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
      if (length > rest * 2 || length < rest * .16) return false;
    }
      for (let t = 0; t < triangles.length; t += 3) {
        const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
        const normal = (array) => {
          const x = array[b] - array[a], y = array[b + 1] - array[a + 1], z = array[b + 2] - array[a + 2];
          const u = array[c] - array[a], v = array[c + 1] - array[a + 1], w = array[c + 2] - array[a + 2];
          return [y * w - z * v, z * u - x * w, x * v - y * u];
        };
        const before = normal(old), after = normal(p);
        const priorArea = Math.hypot(...before), area = Math.hypot(...after);
        const alignment = before[0] * after[0] + before[1] * after[1] + before[2] * after[2];
        if (area < this.spacing * this.spacing * .06 || alignment < -priorArea * area * .35) return false;
      }
    return true;
  }

  preventCrossing() {
    const p = this.positions, old = this.previous, triangles = this.triangles;
    const size = this.spacing * 2.5;
    const cells = new Map();
    const key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
      const lo = [], hi = [];
      for (let axis = 0; axis < 3; axis++) {
        lo[axis] = Math.floor(Math.min(p[a + axis], p[b + axis], p[c + axis]) / size);
        hi[axis] = Math.floor(Math.max(p[a + axis], p[b + axis], p[c + axis]) / size);
      }
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const k = key(x, y, z);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(t);
      }
    }
    for (let v = 0; v < this.weights.length; v++) {
      if (!this.weights[v]) continue;
      const i = v * 3;
      const delta = [p[i] - old[i], p[i + 1] - old[i + 1], p[i + 2] - old[i + 2]];
      if (Math.hypot(...delta) < 1e-7) continue;
      const lo = [], hi = [];
      for (let axis = 0; axis < 3; axis++) {
        lo[axis] = Math.floor(Math.min(p[i + axis], old[i + axis]) / size);
        hi[axis] = Math.floor(Math.max(p[i + axis], old[i + axis]) / size);
      }
      const tested = new Set();
      let first = 1;
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        for (const t of cells.get(key(x, y, z)) || []) {
          if (tested.has(t)) continue;
          tested.add(t);
          const vertices = [triangles[t], triangles[t + 1], triangles[t + 2]];
          if (vertices.some(n => Math.abs(Math.floor(n / this.cols) - Math.floor(v / this.cols)) <= 2 && Math.abs(n % this.cols - v % this.cols) <= 2)) continue;
          const a = vertices[0] * 3, b = vertices[1] * 3, c = vertices[2] * 3;
          const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
          const e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
          const h = [delta[1] * e2[2] - delta[2] * e2[1], delta[2] * e2[0] - delta[0] * e2[2], delta[0] * e2[1] - delta[1] * e2[0]];
          const determinant = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
          if (Math.abs(determinant) < 1e-9) continue;
          const s = [old[i] - p[a], old[i + 1] - p[a + 1], old[i + 2] - p[a + 2]];
          const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / determinant;
          if (u < 0 || u > 1) continue;
          const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
          const w = (delta[0] * q[0] + delta[1] * q[1] + delta[2] * q[2]) / determinant;
          if (w < 0 || u + w > 1) continue;
          const hit = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / determinant;
          if (hit > 0 && hit < first) first = hit;
        }
      }
      if (first < 1) {
        const safe = Math.max(0, first - .04);
        for (let axis = 0; axis < 3; axis++) p[i + axis] = old[i + axis] + delta[axis] * safe;
      }
    }
  }

  separateLayers() {
    const positions = this.positions;
    const separation = this.spacing * .45;
    const cells = new Map();
    const cellKey = (x, y, z) => (x + 1024) * 4194304 + (y + 1024) * 2048 + z + 1024;
    for (let vertex = 0; vertex < this.weights.length; vertex++) {
      const i = vertex * 3;
      const x = Math.floor(positions[i] / separation);
      const y = Math.floor(positions[i + 1] / separation);
      const z = Math.floor(positions[i + 2] / separation);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const neighbours = cells.get(cellKey(x + dx, y + dy, z + dz));
        if (!neighbours) continue;
        for (const other of neighbours) {
          const row = Math.floor(vertex / this.cols), otherRow = Math.floor(other / this.cols);
          if (Math.abs(row - otherRow) <= 2 && Math.abs(vertex % this.cols - other % this.cols) <= 2) continue;
          const j = other * 3;
          const vx = positions[i] - positions[j], vy = positions[i + 1] - positions[j + 1], vz = positions[i + 2] - positions[j + 2];
          const distance = Math.hypot(vx, vy, vz);
          const total = this.weights[vertex] + this.weights[other];
          if (distance >= separation || distance < 1e-8 || !total) continue;
          const correction = (separation - distance) / distance / total;
          const wa = this.weights[vertex] * correction, wb = this.weights[other] * correction;
          positions[i] += vx * wa; positions[i + 1] += vy * wa; positions[i + 2] += vz * wa;
          positions[j] -= vx * wb; positions[j + 1] -= vy * wb; positions[j + 2] -= vz * wb;
        }
      }
      const key = cellKey(x, y, z);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(vertex);
    }
  }

  center(amount) {
    let x = 0, y = 0, z = 0;
    const p = this.positions;
    for (let i = 0; i < p.length; i += 3) {
      x += p[i]; y += p[i + 1]; z += p[i + 2];
    }
    const scale = amount / this.weights.length;
    for (let i = 0; i < p.length; i += 3) {
      p[i] -= x * scale; p[i + 1] -= y * scale; p[i + 2] -= z * scale;
      this.previous[i] -= x * scale; this.previous[i + 1] -= y * scale; this.previous[i + 2] -= z * scale;
    }
  }

  bend(hinge, strength, learn) {
    const { a, b, c, d } = hinge;
    const p = this.positions;
    const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2];
    const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1], cz = p[c + 2] - p[a + 2];
    const dx = p[d] - p[a], dy = p[d + 1] - p[a + 1], dz = p[d + 2] - p[a + 2];
    const nx = ey * cz - ez * cy, ny = ez * cx - ex * cz, nz = ex * cy - ey * cx;
    const mx = dy * ez - dz * ey, my = dz * ex - dx * ez, mz = dx * ey - dy * ex;
    const ee = ex * ex + ey * ey + ez * ez;
    const nn = nx * nx + ny * ny + nz * nz;
    const mm = mx * mx + my * my + mz * mz;
    if (ee < 1e-10 || nn < 1e-12 || mm < 1e-12) return;
    const length = Math.sqrt(ee);
    const sine = (ex * (ny * mz - nz * my) + ey * (nz * mx - nx * mz) + ez * (nx * my - ny * mx)) / length;
    const angle = Math.atan2(sine, nx * mx + ny * my + nz * mz);
    let difference = angle - hinge.rest;
    if (difference > Math.PI) difference -= TAU;
    if (difference < -Math.PI) difference += TAU;
    if (learn) {
      const yieldAngle = (PROFILES[this.material] || PROFILES.matte).yield * (.7 + this.stiffness);
      if (learn === 1) hinge.rest = angle;
      else if (Math.abs(difference) > yieldAngle) hinge.rest = clamp(hinge.rest + learn * (difference - Math.sign(difference) * yieldAngle), -2.1, 2.1);
      return;
    }
    if (Math.abs(difference) < 1e-5) return;

    const tc = (cx * ex + cy * ey + cz * ez) / ee;
    const td = (dx * ex + dy * ey + dz * ez) / ee;
    const uc = -length / nn;
    const ud = -length / mm;
    const gx = nx * uc, gy = ny * uc, gz = nz * uc;
    const hx = mx * ud, hy = my * ud, hz = mz * ud;
    const bx = -gx * tc - hx * td, by = -gy * tc - hy * td, bz = -gz * tc - hz * td;
    const ax = -gx - hx - bx, ay = -gy - hy - by, az = -gz - hz - bz;
    const wa = this.weights[a / 3], wb = this.weights[b / 3], wc = this.weights[c / 3], wd = this.weights[d / 3];
    const denominator = wa * (ax * ax + ay * ay + az * az) + wb * (bx * bx + by * by + bz * bz) + wc * ee / nn + wd * ee / mm;
    if (denominator < 1e-8) return;
    const scale = -strength * clamp(difference, -.72, .72) / denominator;
    p[a] += ax * scale * wa; p[a + 1] += ay * scale * wa; p[a + 2] += az * scale * wa;
    p[b] += bx * scale * wb; p[b + 1] += by * scale * wb; p[b + 2] += bz * scale * wb;
    p[c] += gx * scale * wc; p[c + 1] += gy * scale * wc; p[c + 2] += gz * scale * wc;
    p[d] += hx * scale * wd; p[d + 1] += hy * scale * wd; p[d + 2] += hz * scale * wd;
  }

  computeNormals() {
    const p = this.positions;
    const n = this.normals;
    const triangles = this.triangles;
    n.fill(0);
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
      const u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
      const nx = y * w - z * v, ny = z * u - x * w, nz = x * v - y * u;
      n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
      n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
      n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
    }
    return n;
  }
}

function fold(p, i, nx, ny, offset, angle) {
  const signed = p[i] * nx + p[i + 1] * ny - offset;
  if (signed <= 0) return;
  const shortening = signed * (Math.cos(angle) - 1);
  p[i] += nx * shortening;
  p[i + 1] += ny * shortening;
  p[i + 2] += signed * Math.sin(angle);
}
