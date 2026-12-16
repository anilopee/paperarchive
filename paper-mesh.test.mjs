import test from 'node:test';
import assert from 'node:assert/strict';
import { PaperMesh } from './paper-mesh.js';
import { cameraBasis, pickPaper, project, screenPoint } from './paper-view.js';

const dt = 1 / 60;

for (const material of ['matte', 'gloss', 'vinyl', 'tulle', 'foil']) {
  test(material + ' follows repeated pulls across existing folds', () => {
    const mesh = new PaperMesh(.7);
    mesh.material = material;
    const p = mesh.positions;
    for (let seq = 0; seq < 10; seq++) {
      const row = Math.floor(mesh.rows * (.25 + .25 * (seq % 3)));
      const col = Math.floor(mesh.cols * (seq % 2 ? .75 : .25));
      const i = row * mesh.cols + col;
      const pos = Array.from(p.subarray(i * 3, i * 3 + 3));
      const grip = mesh.grip({ pos, uv: mesh.uv.subarray(i * 2, i * 2 + 2) });
      const dx = (seq % 2 ? -1 : 1) * .81;
      const dy = seq % 3 === 0 ? -.63 : .59;
      for (let step = 1; step <= 19; step++) {
        const f = Math.min(1, step / 7);
        grip.goal = [pos[0] + dx*f, pos[1] + dy*f, pos[2] + .32*f];
        mesh.step(grip, dt);
      }
      // Even without sliding the free sheet, a remote compressed face must
      // not stall the solver or make the next pull ineffective.
      assert.ok((p[i*3] - pos[0]) / dx > .55, 'stalled on pull ' + (seq + 1));
      for (let step = 0; step < 13; step++) mesh.step(null, dt);
      assert.ok(p.every(Number.isFinite));
      for (const { a, b, rest } of mesh.springs) {
        const length = Math.hypot(p[a]-p[b], p[a+1]-p[b+1], p[a+2]-p[b+2]);
        assert.ok(length > .15 * rest && length < 2 * rest, 'collapsed or stretched edge');
      }
    }
  });
}

test('the picked print point stays under the cursor with a full-screen offset viewport', () => {
  const mesh = new PaperMesh(.75);
  const p = mesh.positions;
  for (const yaw of [-.36, .58, -.6, .08]) {
    const view = { ...cameraBasis(yaw, .16), distance: 5.73, crop: [.29, -.14, 1, 1] };
    const aspect = 1.15;
    const hit = pickPaper(mesh, -.273, .115, view, aspect);
    assert.ok(hit);
    const grip = mesh.grip(hit);
    const { a, b, c, u, v } = hit.contact;
    const x = Math.sign(yaw) * .22 - .29, y = .18 + .14;
    grip.goal = screenPoint(x, y, hit.depth - .25, view, aspect);
    for (let step = 0; step < 7; step++) mesh.step(grip, dt);
    const point = [0, 1, 2].map(k => p[a+k] * (1-u-v) + p[b+k] * u + p[c+k] * v);
    const [sx, sy] = project(point, view, aspect);
    assert.ok(Math.hypot(sx - x, sy - y) < 1e-5);
    mesh.previous.set(p);
    for (let step = 0; step < 12; step++) mesh.step(null, dt);
  }
});
