import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['paper.html', 'text/html; charset=utf-8']],
  ['/index.html', ['paper.html', 'text/html; charset=utf-8']],
  ['/archive.css', ['archive.css', 'text/css; charset=utf-8']],
  ['/archive.js', ['archive.js', 'text/javascript; charset=utf-8']],
  ['/paper-table.js', ['paper-table.js', 'text/javascript; charset=utf-8']],
  ['/assets/EmoticalTypeface.otf', ['assets/EmoticalTypeface.otf', 'font/otf']],
  ['/assets/Manrope.ttf', ['assets/Manrope.ttf', 'font/ttf']],
  ['/assets/paper-balls.png', ['assets/paper-balls.png', 'image/png']],
  ['/assets/paper-photo-smooth.png', ['assets/paper-photo-smooth.png', 'image/png']],
  ['/assets/paper-photo-ruled.png', ['assets/paper-photo-ruled.png', 'image/png']],
  ['/assets/paper-photo-assorted.png', ['assets/paper-photo-assorted.png', 'image/png']],
  ['/assets/preview-poster.png', ['assets/preview-poster.png', 'image/png']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/poster.js', ['poster.js', 'text/javascript; charset=utf-8']],
  ['/paper.html', ['paper.html', 'text/html; charset=utf-8']],
  ['/paper.css', ['paper.css', 'text/css; charset=utf-8']],
  ['/paper.js', ['paper.js', 'text/javascript; charset=utf-8']],
  ['/paper-mesh.js', ['paper-mesh.js', 'text/javascript; charset=utf-8']],
  ['/paper-view.js', ['paper-view.js', 'text/javascript; charset=utf-8']],
  ['/assets/foil-lily.png', ['assets/foil-lily.png', 'image/png']],
  ['/assets/matte-paper.png', ['assets/matte-paper.png', 'image/png']],
]);

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const file = files.get(request.url.split('?')[0]);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  try {
    const [path, type] = file;
    const data = await readFile(new URL(path, import.meta.url));
    response.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch (error) {
    console.error(error.message);
    response.writeHead(500).end();
  }
});

server.listen(Number(process.argv[2] ?? 4180), '127.0.0.1', () => {
  console.log(`Local: http://127.0.0.1:${server.address().port}/`);
});
