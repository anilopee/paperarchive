const SHEET_SPAN = 2.65;
const CELLS = 46;
const STEPS = 5;
const TAU = Math.PI * 2;
const NORMAL_NEIGHBORS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const cellKey = (x, y, z) => (x * 73856093 ^ y * 19349663 ^ z * 83492791) & 8191;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const PROFILES = {
  matte: { bend: .24, yield: .14, plastic: .34, damping: .62, gravity: 1.24 },
  gloss: { bend: .27, yield: .12, plastic: .36, damping: .65, gravity: 1.24 },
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
    this.smoothedNormals = new Float32Array(count * 3);
    this.uv = new Float32Array(count * 2);
    this.weights = new Float32Array(count).fill(1);
    this.cellHeads = new Int32Array(8192);
    this.nextVertex = new Int32Array(count * 27);
    this.vertexIds = new Uint16Array(count * 27);
    this.tested = new Int32Array(count * 3);
    this.sweepMin = new Float32Array(count * 3);
    this.sweepMax = new Float32Array(count * 3);
    this.faceMin = new Float32Array(3);
    this.faceMax = new Float32Array(3);
    this.cellMin = new Int32Array(3);
    this.cellMax = new Int32Array(3);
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
    const r = Math.max(.15, this.spacing * 2.5);
    const spread = this.material === 'tulle' ? .35 : this.material === 'vinyl' ? .42 : .5;
    const vertices = [];
    const nearby = [];
    for (let i = 0; i < this.weights.length; i++) {
      if (!this.weights[i]) continue;
      const d = Math.hypot((this.uv[i * 2] - uv[0]) * this.width, (this.uv[i * 2 + 1] - uv[1]) * this.height);
      const j = i * 3;
      if (d < spread) nearby.push({ i: j, falloff: (1 - (d / spread) ** 2) ** 2 });
      if (d >= r) continue;
      const p = this.positions;
      const weight = .82 * (1 - (d / r) ** 2) ** 2;
      vertices.push({ i: j, weight, x: p[j] - pos[0], y: p[j + 1] - pos[1], z: p[j + 2] - pos[2] });
    }
    return { vertices, nearby, contact: hit.contact, target: pos.slice(), goal: pos.slice() };
  }

  step(grab, dt) {
    const p = this.positions;
    const old = this.previous;
    const w = this.weights;
    const profile = PROFILES[this.material] || PROFILES.matte;
    const retainedVelocity = profile.damping * (grab ? .88 : .7);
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
      const rate = Math.min(1, this.spacing * 2.4 / Math.max(.001, d));
      // Move the neighbourhood with the contact before solving springs. A fast
      // pointer no longer stretches just the few edges touching the grip.
      for (const { i, falloff } of grab.nearby) {
        for (let j = 0; j < 3; j++) {
          const delta = (grab.goal[j] - grab.target[j]) * rate;
          p[i + j] += (delta - (p[i + j] - old[i + j])) * falloff;
        }
      }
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
      if (iteration % 2 === 0) {
        for (const hinge of this.hinges) this.bend(hinge, bendStrength * 1.5, 0);
      }
      if (grab && iteration < STEPS - 1) {
        for (const point of grab.vertices) {
          const { i, weight, x, y, z } = point;
          p[i] += (grab.target[0] + x - p[i]) * weight;
          p[i + 1] += (grab.target[1] + y - p[i + 1]) * weight;
          p[i + 2] += (grab.target[2] + z - p[i + 2]) * weight;
        }
      }
      if (this.pinned) {
        for (const vertex of this.pins) {
          const i = vertex * 3;
          p.set(this.pointsToRest.subarray(i, i + 3), i);
        }
      }
    }

    this.preventCrossing();
    this.repairFolds();
    if (grab?.contact && !this.pinned) {
      // When a fold resists the cursor, let the free sheet slide by the
      // remaining distance. This preserves edge lengths and contact spacing.
      const { a, b, c, u, v } = grab.contact;
      for (let k = 0; k < 3; k++) {
        const picked = p[a+k] * (1-u-v) + p[b+k] * u + p[c+k] * v;
        const shift = grab.target[k] - picked;
        for (let j = k; j < p.length; j += 3) {
          p[j] += shift;
          old[j] += shift;
        }
      }
    }
    if (grab) for (const hinge of this.hinges) this.bend(hinge, 0, profile.plastic);
    if (!this.pinned && !grab) this.center(.04);
  }

  repairFolds() {
    // Limit only the failing face. Preserve translation, including the motion
    // of the grip, when blending its two edge vectors with their previous values.
    const p = this.positions, old = this.previous, tri = this.triangles;
    const minArea = this.width * this.height / ((this.cols - 1) * (this.rows - 1)) * .18;
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (let t = 0; t < tri.length; t += 3) {
        const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
        const x = p[b] - p[a], y = p[b+1] - p[a+1], z = p[b+2] - p[a+2];
        const u = p[c] - p[a], v = p[c+1] - p[a+1], w = p[c+2] - p[a+2];
        const nx = y*w - z*v, ny = z*u - x*w, nz = x*v - y*u;
        const X = old[b] - old[a], Y = old[b+1] - old[a+1], Z = old[b+2] - old[a+2];
        const U = old[c] - old[a], V = old[c+1] - old[a+1], W = old[c+2] - old[a+2];
        if (nx*nx + ny*ny + nz*nz >= minArea*minArea &&
            nx*(Y*W - Z*V) + ny*(Z*U - X*W) + nz*(X*V - Y*U) > 0) continue;
        for (let k = 0; k < 3; k++) {
          const shift = (p[a+k] - old[a+k] + p[b+k] - old[b+k] + p[c+k] - old[c+k]) / 3;
          p[a+k] += .65 * (old[a+k] + shift - p[a+k]);
          p[b+k] += .65 * (old[b+k] + shift - p[b+k]);
          p[c+k] += .65 * (old[c+k] + shift - p[c+k]);
        }
        changed = true;
      }
      for (const { a, b, rest } of this.springs) {
        const x = p[b] - p[a], y = p[b+1] - p[a+1], z = p[b+2] - p[a+2];
        const d2 = x*x + y*y + z*z;
        if (d2 >= .36 * rest*rest && d2 <= 1.96 * rest*rest) continue;
        const delta = .5 * (1 - rest / Math.sqrt(Math.max(1e-14, d2)));
        p[a] += x*delta; p[a+1] += y*delta; p[a+2] += z*delta;
        p[b] -= x*delta; p[b+1] -= y*delta; p[b+2] -= z*delta;
        changed = true;
      }
      if (!changed) break;
    }
  }

  preventCrossing() {
    const p = this.positions, old = this.previous, tri = this.triangles;
    const { cellHeads, nextVertex, vertexIds, tested, sweepMin, sweepMax, faceMin, faceMax } = this;
    const size = this.spacing * 1.28;
    const thickness = this.spacing * .21;
    cellHeads.fill(-1);
    tested.fill(-1);
    // Each swept vertex occupies at most 3 cells per axis. Reuse storage across
    // frames instead of allocating a set and vectors for every contact test.
    let entry = 0;
    for (let i = 0; i < p.length; i += 3) {
      for (let j = i; j < i + 3; j++) {
        p[j] = clamp(p[j], old[j] - 1.99*size, old[j] + 1.99*size);
        sweepMin[j] = Math.min(p[j], old[j]);
        sweepMax[j] = Math.max(p[j], old[j]);
      }
      const x0 = Math.floor(sweepMin[i] / size), x1 = Math.floor(sweepMax[i] / size);
      const y0 = Math.floor(sweepMin[i+1] / size), y1 = Math.floor(sweepMax[i+1] / size);
      const z0 = Math.floor(sweepMin[i+2] / size), z1 = Math.floor(sweepMax[i+2] / size);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const key = cellKey(x,y,z);
        nextVertex[entry] = cellHeads[key];
        vertexIds[entry] = i;
        cellHeads[key] = entry++;
      }
    }
    const lo = this.cellMin, hi = this.cellMax;
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t]*3, b = tri[t+1]*3, c = tri[t+2]*3;
      for (let k = 0; k < 3; k++) {
        faceMin[k] = Math.min(sweepMin[a+k], sweepMin[b+k], sweepMin[c+k]) - thickness;
        faceMax[k] = Math.max(sweepMax[a+k], sweepMax[b+k], sweepMax[c+k]) + thickness;
        lo[k] = Math.floor(faceMin[k] / size);
        hi[k] = Math.floor(faceMax[k] / size);
      }
      const col = tri[t] % this.cols, row = Math.floor(tri[t] / this.cols);
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        for (let link = cellHeads[cellKey(x,y,z)]; link !== -1; link = nextVertex[link]) {
          const i = vertexIds[link];
          if (tested[i] === t) continue;
          tested[i] = t;
          if (sweepMax[i] < faceMin[0] || sweepMin[i] > faceMax[0] ||
              sweepMax[i+1] < faceMin[1] || sweepMin[i+1] > faceMax[1] ||
              sweepMax[i+2] < faceMin[2] || sweepMin[i+2] > faceMax[2]) continue;
          const v = i / 3;
          if (Math.abs(v % this.cols - col) <= 2 && Math.abs(Math.floor(v / this.cols) - row) <= 2) continue;
          this.resolveContact(i, a, b, c, thickness);
        }
      }
    }
  }

  resolveContact(i, a, b, c, thickness) {
    const p = this.positions, old = this.previous;
    const x = p[b] - p[a], y = p[b+1] - p[a+1], z = p[b+2] - p[a+2];
    const u = p[c] - p[a], v = p[c+1] - p[a+1], w = p[c+2] - p[a+2];
    const nx = y*w - z*v, ny = z*u - x*w, nz = x*v - y*u;
    const area2 = nx*nx + ny*ny + nz*nz;
    if (area2 < 1e-14) return;
    let dx = p[i] - p[a], dy = p[i+1] - p[a+1], dz = p[i+2] - p[a+2];
    const distance = dx*nx + dy*ny + dz*nz;
    // Measure both ends relative to the moving face so translating an entire
    // fold does not register collisions with its own previous position.
    const ox = old[i] - old[a], oy = old[i+1] - old[a+1], oz = old[i+2] - old[a+2];
    const prior = ox*nx + oy*ny + oz*nz;
    const sign = prior < 0 ? -1 : 1;
    const gap = thickness * Math.sqrt(area2);
    if (sign * distance >= gap) return;
    if (prior * distance < 0) {
      const f = distance / (distance - prior);
      dx += (ox - dx) * f; dy += (oy - dy) * f; dz += (oz - dz) * f;
    }
    const s = ((dy*w-dz*v)*nx + (dz*u-dx*w)*ny + (dx*v-dy*u)*nz) / area2;
    const r = ((y*dz-z*dy)*nx + (z*dx-x*dz)*ny + (x*dy-y*dx)*nz) / area2;
    const q = 1 - s - r;
    if (s < -.04 || r < -.04 || q < -.04) return;
    const correctionDepth = clamp(sign * gap - distance, -3*gap, 3*gap);
    const scale = correctionDepth / (area2 * (1 + q*q + s*s + r*r));
    for (let k = 0; k < 3; k++) {
      const correction = scale * (k === 0 ? nx : k === 1 ? ny : nz);
      p[i+k] += correction;
      p[a+k] -= q * correction;
      p[b+k] -= s * correction;
      p[c+k] -= r * correction;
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
    // Average neighbouring vertex normals for lighting only; the simulated
    // surface and its folds remain unchanged. This reduces the alternating
    // triangle pattern in reflections on sharply bent, shiny materials.
    const smooth = this.smoothedNormals;
    const blend = this.material === 'foil' ? .38 : .22;
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const index = row * this.cols + col, i = index * 3;
        const length = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
        let x = 0, y = 0, z = 0, count = 0;
        for (const [dx, dy] of NORMAL_NEIGHBORS) {
          const c = col + dx, r = row + dy;
          if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) continue;
          const j = (r * this.cols + c) * 3;
          const l = Math.hypot(n[j], n[j + 1], n[j + 2]) || 1;
          x += n[j] / l; y += n[j + 1] / l; z += n[j + 2] / l; count++;
        }
        smooth[i] = (1 - blend) * n[i] / length + blend * x / count;
        smooth[i + 1] = (1 - blend) * n[i + 1] / length + blend * y / count;
        smooth[i + 2] = (1 - blend) * n[i + 2] / length + blend * z / count;
      }
    }
    return smooth;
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
