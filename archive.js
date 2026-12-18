import { createPaperTable } from './paper-table.js?v=3';

const home = document.querySelector('#home');
const editor = document.querySelector('#editor');
const about = document.querySelector('#about');
const menu = document.querySelector('#archive-menu');
const opener = document.querySelector('#open-menu');
const note = document.querySelector('#menu-note');
const setTableActive = createPaperTable(document.querySelector('#paper-table'));

window.addEventListener('keydown', event => {
  if (event.key === 'Tab') document.body.classList.add('keyboard-navigation');
});
window.addEventListener('pointerdown', () => document.body.classList.remove('keyboard-navigation'));

function syncTable() {
  setTableActive(!home.hidden && !menu.open && !document.hidden);
}

function showRoute() {
  const isEditor = location.hash === '#editor' || (!location.hash && location.pathname === '/paper.html');
  const isAbout = location.hash === '#about';
  if (menu.open) menu.close();
  home.hidden = isEditor || isAbout;
  editor.hidden = !isEditor;
  about.hidden = !isAbout;
  document.body.classList.toggle('in-editor', isEditor);
  document.body.classList.toggle('in-home', !isEditor && !isAbout);
  document.body.classList.toggle('about-scrolled', isAbout && about.scrollTop > 12);
  document.title = isEditor ? 'Редактор — paper archive' : isAbout ? 'Об авторе — paper archive' : 'paper archive';
  for (const link of menu.querySelectorAll('a')) {
    if (link.hash === (isEditor ? '#editor' : isAbout ? '#about' : '#home')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  syncTable();
  if (isEditor) import('./paper.js?v=6').catch(() => {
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
about.addEventListener('scroll', () => {
  document.body.classList.toggle('about-scrolled', !about.hidden && about.scrollTop > 12);
}, { passive: true });
document.addEventListener('visibilitychange', syncTable);
showRoute();
