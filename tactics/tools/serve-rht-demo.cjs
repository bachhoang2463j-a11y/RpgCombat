'use strict';
// 【救援】【共生愈合雾】【真实之音】特效演示 Demo 本地静态服务
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const port = Number(process.argv[3] || 8128);
const myAssetsDir = 'D:\\Project\\my_assets';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function resolveFile(pathname) {
  const rel = pathname.replace(/^\/+/, '');
  const primary = path.join(root, rel || 'tactics/demo-rht-vfx.html');
  if (fs.existsSync(primary) && fs.statSync(primary).isFile()) return primary;
  if (rel.startsWith('tactics/demo-rht-assets/')) {
    const assetRel = rel.slice('tactics/demo-rht-assets/'.length);
    const fallback = path.join(myAssetsDir, assetRel);
    if (fs.existsSync(fallback) && fs.statSync(fallback).isFile()) return fallback;
  }
  return null;
}

http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = resolveFile(pathname);
  if (!file) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  fs.createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => {
  console.log('RHT VFX Demo: http://127.0.0.1:' + port + '/tactics/demo-rht-vfx.html');
});
