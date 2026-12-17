import assert from 'node:assert/strict';
import { createPaperTable } from './paper-table.js';

const listeners = new Map();
const media = { matches: false, addEventListener() {} };
globalThis.window = {
  DeviceOrientationEvent: function DeviceOrientationEvent() {},
  matchMedia: () => media,
  addEventListener: (name, fn) => listeners.set(name, fn),
};
globalThis.screen = { orientation: { angle: 0 } };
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
const button = element();
const setActive = createPaperTable(table, button);
setActive(true);
assert.equal(table.children.filter(b => !b.hidden).length, 4);
assert.equal(button.hidden, true);
assert.ok(listeners.has('deviceorientation'));
const before = table.children[0].style.transform;
listeners.get('deviceorientation')({ gamma: 0, beta: 30 });
listeners.get('deviceorientation')({ gamma: 18, beta: 30 });
for (let i = 0; i < 80; i++) {
  now += 16;
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach(fn => fn(now));
}
assert.notEqual(table.children[0].style.transform, before, 'papers move with tilt');
setActive(false);
assert.equal(frames.size, 0, 'animation stops when home is hidden');
window.DeviceOrientationEvent.requestPermission = async () => 'granted';
const iosTable = Object.assign(element(), { clientWidth: 390, clientHeight: 844 });
const iosButton = element();
const setIosActive = createPaperTable(iosTable, iosButton);
setIosActive(true);
assert.equal(iosButton.hidden, false, 'permission button is offered when required');
await iosButton.click();
assert.equal(iosButton.hidden, true, 'permission button disappears after approval');
setIosActive(false);
media.matches = true;
const quietTable = Object.assign(element(), { clientWidth: 390, clientHeight: 844 });
const quietButton = element();
const setQuietActive = createPaperTable(quietTable, quietButton);
setQuietActive(true);
assert.equal(quietButton.hidden, true, 'reduced motion does not request sensor access');
setQuietActive(false);
console.log('paper table motion: ok');
