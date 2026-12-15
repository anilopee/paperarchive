export async function createPoster() {
  const flower = new Image();
  flower.src = new URL('assets/foil-lily.png', import.meta.url);
  await flower.decode();

  const poster = document.createElement('canvas');
  poster.width = 1080;
  poster.height = 1440;
  const ctx = poster.getContext('2d');
  ctx.fillStyle = '#dcfa48';
  ctx.fillRect(0, 0, 1080, 1440);
  ctx.fillStyle = '#161910';
  ctx.strokeStyle = '#161910';

  ctx.font = 'bold 25px Consolas, monospace';
  ctx.fillText('МЕХАНИКА ФОРМЫ', 45, 70);
  ctx.textAlign = 'right';
  ctx.fillText('ПЕЧАТНАЯ СЕРИЯ', 1035, 70);
  ctx.textAlign = 'left';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(45, 92);
  ctx.lineTo(1035, 92);
  ctx.moveTo(45, 1338);
  ctx.lineTo(1035, 1338);
  ctx.stroke();

  ctx.font = '900 290px "Arial Black", "Segoe UI Black", Arial, sans-serif';
  writeHeadline('СБОЙ', 39, 353, 991);
  writeHeadline('ФОРМЫ', 39, 581, 1003);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 605, 1080, 716);
  ctx.clip();
  ctx.globalCompositeOperation = 'multiply';
  ctx.translate(565, 974);
  ctx.rotate(-.105);
  ctx.drawImage(flower, -451, -390, 890, 890);
  ctx.restore();

  ctx.font = 'bold 22px Consolas, monospace';
  ctx.fillText('АТЛАС', 46, 1217);
  ctx.fillText('ДЕФОРМАЦИЙ', 46, 1247);
  ctx.beginPath();
  ctx.arc(74, 1144, 26, 0, 2 * Math.PI);
  ctx.moveTo(36, 1144);
  ctx.lineTo(112, 1144);
  ctx.moveTo(74, 1106);
  ctx.lineTo(74, 1182);
  ctx.stroke();

  ctx.font = 'bold 23px Consolas, monospace';
  ctx.fillText('ИЗОБРАЖЕНИЕ В ДВИЖЕНИИ', 45, 1385);
  drawBarcode(819, 1358);
  return poster;

  function writeHeadline(text, x, y, width) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width / ctx.measureText(text).width, 1);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  function drawBarcode(x, y) {
    const bars = [3, 2, 5, 1, 3, 4, 2, 1, 6, 2, 4, 1, 1, 4, 3, 5, 1, 3, 5, 1, 2, 4, 1, 2, 6, 1, 3, 4, 2, 6, 2, 5, 1, 1, 4, 3, 2, 5, 1];
    for (const width of bars) {
      ctx.fillRect(x, y, width, 33);
      x += width + 2.3;
    }
  }
}
