import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { CustomerService } from './customerService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { status: 400 });
  }
}

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Not found' });
      } else {
        sendJson(res, 500, { error: 'Failed to read static asset' });
      }
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': content.length,
    });
    res.end(content);
  });
}

export function createApp({ dbPath, seed = true } = {}) {
  const db = createDatabase(dbPath, { seed });
  const service = new CustomerService(db);

  const handleRequest = async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method;

    try {
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { status: 'ok', timestamp: new Date().toISOString() });
      }

      if (pathname === '/api/stats' && method === 'GET') {
        return sendJson(res, 200, service.getStats());
      }

      if (pathname === '/api/audit-logs' && method === 'GET') {
        const limit = url.searchParams.get('limit') || 50;
        return sendJson(res, 200, { items: service.listAuditLogs(limit) });
      }

      if (pathname === '/api/customers' && method === 'GET') {
        const result = service.listCustomers({
          q: url.searchParams.get('q') || '',
          status: url.searchParams.get('status') || '',
          tier: url.searchParams.get('tier') || '',
          consent: url.searchParams.get('consent') || '',
          sortBy: url.searchParams.get('sortBy') || 'updated_at',
          sortDir: url.searchParams.get('sortDir') || 'desc',
          limit: url.searchParams.get('limit') || 50,
          offset: url.searchParams.get('offset') || 0,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/customers' && method === 'POST') {
        const body = await readJsonBody(req);
        const result = service.createCustomer(body);
        if (!result.ok) return sendJson(res, result.status, { errors: result.errors });
        return sendJson(res, 201, result.customer);
      }

      if (pathname === '/api/export/csv' && method === 'GET') {
        const csv = service.exportCsv({
          q: url.searchParams.get('q') || '',
          status: url.searchParams.get('status') || '',
          tier: url.searchParams.get('tier') || '',
          consent: url.searchParams.get('consent') || '',
        });
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="customers-export.csv"',
          'Content-Length': Buffer.byteLength(csv),
        });
        return res.end(csv);
      }

      if (pathname === '/api/import/csv' && method === 'POST') {
        const contentType = req.headers['content-type'] || '';
        let csvText = '';
        if (contentType.includes('application/json')) {
          const body = await readJsonBody(req);
          csvText = typeof body.csv === 'string' ? body.csv : '';
        } else {
          csvText = await readBody(req);
        }
        const result = service.importCsv(csvText);
        if (!result.ok) return sendJson(res, result.status, { errors: result.errors });
        return sendJson(res, 200, result);
      }

      const customerMatch = pathname.match(/^\/api\/customers\/([^/]+)$/);
      if (customerMatch) {
        const id = decodeURIComponent(customerMatch[1]);
        if (method === 'GET') {
          const customer = service.getCustomerById(id);
          if (!customer) return sendJson(res, 404, { error: 'Customer not found' });
          return sendJson(res, 200, customer);
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const result = service.updateCustomer(id, body);
          if (!result.ok) return sendJson(res, result.status, { errors: result.errors });
          return sendJson(res, 200, result.customer);
        }
        if (method === 'DELETE') {
          const gdprErase = url.searchParams.get('gdpr') === 'true';
          const result = service.deleteCustomer(id, { gdprErase });
          if (!result.ok) return sendJson(res, result.status, { errors: result.errors });
          return sendJson(res, 200, { deleted: true, gdprErase });
        }
      }

      const interactionMatch = pathname.match(/^\/api\/customers\/([^/]+)\/interactions$/);
      if (interactionMatch && method === 'POST') {
        const id = decodeURIComponent(interactionMatch[1]);
        const body = await readJsonBody(req);
        const result = service.addInteraction(id, body);
        if (!result.ok) return sendJson(res, result.status, { errors: result.errors });
        return sendJson(res, 201, result.customer);
      }

      const dsarMatch = pathname.match(/^\/api\/customers\/([^/]+)\/export$/);
      if (dsarMatch && method === 'GET') {
        const id = decodeURIComponent(dsarMatch[1]);
        const pkg = service.exportCustomerDsar(id);
        if (!pkg) return sendJson(res, 404, { error: 'Customer not found' });
        const body = JSON.stringify(pkg, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="dsar-${id}.json"`,
          'Content-Length': Buffer.byteLength(body),
        });
        return res.end(body);
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API route not found' });
      }

      return serveStatic(pathname, res);
    } catch (err) {
      const status = err.status || 500;
      return sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  };

  const server = http.createServer(handleRequest);

  return { server, db, service, handleRequest };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createApp();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Custodia CRM running at http://127.0.0.1:${port}`);
  });
}
