import { createPaperTable } from './paper-table.js';

const home = document.querySelector('#home');
const editor = document.querySelector('#editor');
const menu = document.querySelector('#archive-menu');
const opener = document.querySelector('#open-menu');
const note = document.querySelector('#menu-note');
const setTableActive = createPaperTable(document.querySelector('#paper-table'));

function syncTable() {
  setTableActive(!home.hidden && !menu.open && !document.hidden);
}

function showRoute() {
  const isEditor = location.hash === '#editor' || (!location.hash && location.pathname === '/paper.html');
  if (menu.open) menu.close();
  home.hidden = isEditor;
  editor.hidden = !isEditor;
  document.body.classList.toggle('in-editor', isEditor);
  document.title = isEditor ? 'Редактор — paper archive' : 'paper archive';
  for (const link of menu.querySelectorAll('a')) {
    if (link.hash === (isEditor ? '#editor' : '#home')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  syncTable();
  if (isEditor) import('./paper.js').catch(() => {
    document.querySelector('#paper-loading').textContent = 'Не удалось загрузить редактор. Обновите страницу.';
  });
}

opener.addEventListener('click', () => {
  note.textContent = '';
  menu.showModal();
  opener.setAttribute('aria-expanded', 'true');
  syncTable();
});
document.querySelector('#close-menu').addEventListener('click', () => menu.close());
menu.addEventListener('close', () => {
  opener.setAttribute('aria-expanded', 'false');
  syncTable();
});
menu.addEventListener('click', e => {
  if (e.target === menu && e.clientX >= menu.getBoundingClientRect().right) menu.close();
  const section = e.target.closest('[data-pending]');
  if (section) note.textContent = section.dataset.pending + ' появится позже.';
});

for (const link of document.querySelectorAll('.start, #archive-menu a')) {
  link.addEventListener('click', e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    showRoute();
    opener.focus({ preventScroll: true });
  });
}
window.addEventListener('hashchange', showRoute);
document.addEventListener('visibilitychange', syncTable);
showRoute();
