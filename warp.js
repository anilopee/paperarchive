const STRIP_STRENGTHS = [1, .7, .94, .37, .15];

export function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function unionBounds(a, b) {
  if (!a || !b) return a || b;
  return {
    left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
  };
}

export class PullField {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.margin = Math.max(4, Math.ceil(Math.min(width, height) * .38));
    this.spacing = Math.max(2, Math.max(width, height) / 246);
    this.columns = Math.ceil((width + this.margin * 2) / this.spacing) + 1;
    this.rows = Math.ceil((height + this.margin * 2) / this.spacing) + 1;
    this.offsets = new Float32Array(this.columns * this.rows * 2);
    this.scratch = new Float32Array(this.offsets.length);
    this.bounds = null;
  }

  snapshot() {
    return { offsets: this.offsets.slice(), bounds: this.bounds };
  }

  restore(snapshot) {
    this.offsets.set(snapshot.offsets);
    this.bounds = snapshot.bounds;
  }

  clear() {
    this.offsets.fill(0);
    this.bounds = null;
  }

  pull(from, to, radius, strength, effect) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if ((!dx && !dy) || !strength) return null;
    const reach = Math.max(this.spacing * 1.75, radius);
    const steps = Math.ceil(Math.hypot(dx, dy) / Math.max(this.spacing, reach * .19));
    const gain = strength * (2 - strength);
    const stepX = dx / steps;
    const stepY = dy / steps;
    let dirty = null;
    // Compose small inverse drags so the brush can carry earlier edits along its path.
    for (let step = 0; step < steps; step++) {
      dirty = unionBounds(dirty, this.applyStep(from.x + stepX * (step + .75), from.y + stepY * (step + .75), stepX * gain, stepY * gain, reach, effect));
    }
    this.bounds = unionBounds(this.bounds, dirty);
    return dirty;
  }

  applyStep(cx, cy, dx, dy, radius, effect) {
    const { margin, width, height, spacing, columns, rows, offsets, scratch } = this;
    const left = Math.max(1, Math.floor((cx - radius + margin) / spacing));
    const right = Math.min(columns - 2, Math.ceil((cx + radius + margin) / spacing));
    const top = Math.max(1, Math.floor((cy - radius + margin) / spacing));
    const bottom = Math.min(rows - 2, Math.ceil((cy + radius + margin) / spacing));
    if (left > right || top > bottom) return null;
    const length = Math.hypot(dx, dy);
    const axisX = dx / length;
    const axisY = dy / length;
    const strips = effect === 'bands';
    const sampled = [0, 0];
    let changed = false;

    for (let row = top; row <= bottom; row++) {
      const y = row * spacing - margin;
      for (let col = left; col <= right; col++) {
        const x = col * spacing - margin;
        const rx = (x - cx) / radius;
        const ry = (y - cy) / radius;
        let weight = Math.max(0, 1 - rx * rx - ry * ry);
        if (strips && weight) {
          const across = Math.abs(rx * axisY - ry * axisX);
          const along = rx * axisX + ry * axisY;
          const band = Math.min(STRIP_STRENGTHS.length - 1, Math.floor(across * STRIP_STRENGTHS.length));
          weight = Math.min(1, weight * 3.4) * STRIP_STRENGTHS[band] * Math.max(0, 1 - along * along);
        }
        const room = Math.min(x + margin, width + margin - x, y + margin, height + margin - y);
        const fade = Math.max(0, Math.min(1, room / (spacing * 3)));
        weight = (strips ? weight : weight * weight) * fade;
        const index = (row * columns + col) * 2;
        if (weight) {
          const shiftX = dx * weight;
          const shiftY = dy * weight;
          sampleOffsets(this, offsets, x - shiftX, y - shiftY, sampled);
          scratch[index] = sampled[0] - shiftX;
          scratch[index + 1] = sampled[1] - shiftY;
          changed = true;
        } else {
          scratch[index] = offsets[index];
          scratch[index + 1] = offsets[index + 1];
        }
      }
    }

    if (!changed) return null;
    for (let row = top; row <= bottom; row++) {
      const start = (row * columns + left) * 2;
      offsets.set(scratch.subarray(start, (row * columns + right + 1) * 2), start);
    }
    return {
      left: Math.max(-margin, (left - 1) * spacing - margin),
      top: Math.max(-margin, (top - 1) * spacing - margin),
      right: Math.min(width + margin, (right + 1) * spacing - margin),
      bottom: Math.min(height + margin, (bottom + 1) * spacing - margin),
    };
  }
}

function sampleOffsets(field, offsets, x, y, pair) {
  const { margin, spacing, columns, rows } = field;
  const gx = Math.max(0, Math.min(columns - 1, (x + margin) / spacing));
  const gy = Math.max(0, Math.min(rows - 1, (y + margin) / spacing));
  const col = Math.min(columns - 2, Math.floor(gx));
  const row = Math.min(rows - 2, Math.floor(gy));
  const u = gx - col;
  const v = gy - row;
  const a = (row * columns + col) * 2;
  const b = a + columns * 2;
  pair[0] = (offsets[a] * (1 - u) + offsets[a + 2] * u) * (1 - v)
    + (offsets[b] * (1 - u) + offsets[b + 2] * u) * v;
  pair[1] = (offsets[a + 1] * (1 - u) + offsets[a + 3] * u) * (1 - v)
    + (offsets[b + 1] * (1 - u) + offsets[b + 3] * u) * v;
}

export function pixelBounds(rect, field, layout) {
  const scaleX = layout.width / field.width;
  const scaleY = layout.height / field.height;
  return {
    left: Math.max(0, Math.floor(rect.left * scaleX + layout.padX)),
    top: Math.max(0, Math.floor(rect.top * scaleY + layout.padY)),
    right: Math.min(layout.outputWidth, Math.ceil(rect.right * scaleX + layout.padX)),
    bottom: Math.min(layout.outputHeight, Math.ceil(rect.bottom * scaleY + layout.padY)),
  };
}

export function outputLayout(width, height, field, bounds, edge) {
  const extend = bounds && edge === 'distorted';
  const scaleX = width / field.width;
  const scaleY = height / field.height;
  const padX = extend ? Math.max(0, Math.ceil(-bounds.left * scaleX)) : 0;
  const padY = extend ? Math.max(0, Math.ceil(-bounds.top * scaleY)) : 0;
  const extraX = extend ? Math.max(0, Math.ceil((bounds.right - field.width) * scaleX)) : 0;
  const extraY = extend ? Math.max(0, Math.ceil((bounds.bottom - field.height) * scaleY)) : 0;
  return { width, height, padX, padY, outputWidth: width + padX + extraX, outputHeight: height + padY + extraY };
}

export function createPainter(source, target, layout, field) {
  const { width, height, padX, padY } = layout;
  const pixels = source.getContext('2d').getImageData(0, 0, width, height).data;
  const ctx = target.getContext('2d');
  const gridX = field.width / width;
  const gridY = field.height / height;
  const offset = [0, 0];

  return (rect, offsets, keepEdge) => {
    if (!rect || rect.right <= rect.left || rect.bottom <= rect.top) return;
    const part = ctx.createImageData(rect.right - rect.left, rect.bottom - rect.top);
    const result = part.data;
    let i = 0;

    for (let row = rect.top; row < rect.bottom; row++) {
      const y = row - padY;
      for (let col = rect.left; col < rect.right; col++, i += 4) {
        const x = col - padX;
        const inside = x >= 0 && x < width && y >= 0 && y < height;
        const base = (y * width + x) * 4;
        const baseAlpha = inside ? pixels[base + 3] : 0;
        if (keepEdge && !baseAlpha) continue;
        sampleOffsets(field, offsets, (x + .5) * gridX, (y + .5) * gridY, offset);
        if (!offset[0] && !offset[1]) {
          if (baseAlpha) {
            result[i] = pixels[base];
            result[i + 1] = pixels[base + 1];
            result[i + 2] = pixels[base + 2];
            result[i + 3] = baseAlpha;
          }
          continue;
        }

        let sampleX = x + offset[0] / gridX;
        let sampleY = y + offset[1] / gridY;
        if (keepEdge) {
          sampleX = Math.max(0, Math.min(width - 1, sampleX));
          sampleY = Math.max(0, Math.min(height - 1, sampleY));
        }
        if (sampleX <= -1 || sampleX >= width || sampleY <= -1 || sampleY >= height) continue;
        const left = Math.floor(sampleX);
        const top = Math.floor(sampleY);
        const fx = sampleX - left;
        const fy = sampleY - top;
        const aIndex = (top * width + left) * 4;
        const bIndex = aIndex + width * 4;
        const a = top >= 0 && left >= 0 ? pixels[aIndex + 3] * (1 - fx) * (1 - fy) : 0;
        const b = top >= 0 && left + 1 < width ? pixels[aIndex + 7] * fx * (1 - fy) : 0;
        const c = top + 1 < height && left >= 0 ? pixels[bIndex + 3] * (1 - fx) * fy : 0;
        const d = top + 1 < height && left + 1 < width ? pixels[bIndex + 7] * fx * fy : 0;
        const alpha = a + b + c + d;
        const finalAlpha = keepEdge ? baseAlpha : alpha;
        if (!finalAlpha) continue;
        result[i + 3] = finalAlpha;

        for (let channel = 0; channel < 3; channel++) {
          const color = (a ? a * pixels[aIndex + channel] : 0) + (b ? b * pixels[aIndex + 4 + channel] : 0)
            + (c ? c * pixels[bIndex + channel] : 0) + (d ? d * pixels[bIndex + 4 + channel] : 0);
          result[i + channel] = keepEdge ? (color + (255 - alpha) * pixels[base + channel]) / 255 : color / alpha;
        }
      }
    }
    ctx.putImageData(part, rect.left, rect.top);
  };
}
