/**
 * 旅行记录目录 API（仅 dev / preview 服务可用）。
 *
 * 浏览器不能直接读磁盘目录，所以由 vite 中间件把 workspace 下的「旅行记录」
 * 目录暴露成两个只读接口：
 * - GET /api/travel/list     → 目录里的 xlsx 列表（含大小、修改时间）
 * - GET /api/travel/raw?name=xxx.xlsx → 文件二进制
 *
 * 每次请求都实时读盘，所以往目录里加一个新的 Excel 后，页面点「刷新」即可，
 * 不需要重启 dev 服务。
 */

import fs from 'node:fs';
import path from 'node:path';

const DIR_NAME = '旅行记录';
const ALLOWED = /\.(xlsx|xlsm)$/i;
/** 模板、临时文件不参与展示 */
const SKIP = /^[~._]|模板|template/i;

function listTravelFiles(dir) {
  if (!fs.existsSync(dir)) {
    return { dir: DIR_NAME, exists: false, files: [] };
  }

  const files = [];
  for (const name of fs.readdirSync(dir)) {
    if (!ALLOWED.test(name) || SKIP.test(name)) continue;
    try {
      const stat = fs.statSync(path.join(dir, name));
      if (!stat.isFile() || stat.size === 0) continue;
      files.push({ name, size: stat.size, mtime: stat.mtimeMs });
    } catch {
      // 单个文件读不到不影响其它文件
    }
  }

  files.sort((a, b) => b.mtime - a.mtime);
  return { dir: DIR_NAME, exists: true, files };
}

/** 读取文件二进制；name 必须落在目录内，防目录穿越 */
function resolveFile(dir, name) {
  if (!name || typeof name !== 'string') return null;
  if (!ALLOWED.test(name) || /[/\\]/.test(name)) return null;
  const target = path.resolve(dir, name);
  if (!target.startsWith(path.resolve(dir) + path.sep)) return null;
  if (!fs.existsSync(target)) return null;
  return target;
}

export default function travelDirApi() {
  const dir = path.join(process.cwd(), DIR_NAME);

  const handler = (req, res, next) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (url.pathname === '/list') {
      try {
        const payload = listTravelFiles(dir);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(payload));
      } catch (err) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : '读取目录失败' }));
      }
      return;
    }

    if (url.pathname === '/raw') {
      const target = resolveFile(dir, url.searchParams.get('name'));
      if (!target) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      try {
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        res.setHeader('Cache-Control', 'no-store');
        res.end(fs.readFileSync(target));
      } catch (err) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : '读取文件失败');
      }
      return;
    }

    next();
  };

  return {
    name: 'travel-dir-api',
    configureServer(server) {
      server.middlewares.use('/api/travel', handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/travel', handler);
    },
  };
}
