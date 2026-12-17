import assert from 'node:assert/strict';
import { createPaperTable } from './paper-table.js';

const media = { matches: false, addEventListener() {} };
globalThis.window = { matchMedia: () => media };
let now = 0, nextFrame = 0;
const frames = new Map();
globalThis.performance = { now: () => now };
globalThis.requestAnimationFrame = fn => { frames.set(++nextFrame, fn); return nextFrame; };
globalThis.cancelAnimationFrame = id => frames.delete(id);
globalThis.ResizeObserver = class { observe() {} };
function element() {
  return {
    style: {}, children: [], hidden: false,
    classList: { add() {}, remove() {}, toggle() {} },
    append(child) { this.children.push(child); },
    addEventListener(name, fn) { this[name] = fn; },
    hasPointerCapture() { return false; }, setPointerCapture() {}, releasePointerCapture() {},
  };
}
globalThis.document = { createElement: element };
const table = Object.assign(element(), { clientWidth: 390, clientHeight: 844 });
const setActive = createPaperTable(table);
setActive(true);
assert.equal(table.children.filter(b => !b.hidden).length, 4);
const before = table.children[0].style.transform;
for (let i = 0; i < 32; i++) {
  now += 16;
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach(fn => fn(now));
}
assert.notEqual(table.children[0].style.transform, before, 'papers enter from the edge');
assert.equal(frames.size, 0, 'entrance finishes quickly');
setActive(false);
assert.equal(frames.size, 0, 'animation stops when home is hidden');
media.matches = true;
const quietTable = Object.assign(element(), { clientWidth: 390, clientHeight: 844 });
const setQuietActive = createPaperTable(quietTable);
setQuietActive(true);
assert.ok(frames.size <= 1, 'reduced motion avoids the entrance animation');
setQuietActive(false);
console.log('paper table motion: ok');
