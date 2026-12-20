import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { escapeCsvCell, parseCsv, validateCustomerInput } from '../src/validation.js';

test('validation rejects missing name/email and negative LTV', () => {
  const res = validateCustomerInput({
    full_name: '',
    email: 'not-an-email',
    lifetime_value: -50,
  });
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);
});

test('CSV parser and escaper handle quoted commas and quotes', () => {
  const cell = escapeCsvCell('Acme, "Global" Inc.');
  assert.equal(cell, '"Acme, ""Global"" Inc."');

  const parsed = parseCsv('full_name,email,company\n"Jane Doe",jane@acme.com,"Acme, ""Global"" Inc."');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].full_name, 'Jane Doe');
  assert.equal(parsed[0].company, 'Acme, "Global" Inc.');
});

test('HTTP API supports full customer lifecycle, interactions, CSV import/export, and GDPR compliance', async () => {
  const { server, db } = createApp({ dbPath: ':memory:', seed: true, requireAuth: false });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check & static index
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    const html = await indexRes.text();
    assert.ok(html.includes('Custodia'));

    // 2. Stats & seeded list
    const statsRes = await fetch(`${baseUrl}/api/stats`);
    const stats = await statsRes.json();
    assert.equal(stats.total_customers, 7);

    // 3. Create customer
    const createRes = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Ada Lovelace',
        email: 'ada@analytical.org',
        company: 'Analytical Engines Ltd',
        status: 'active',
        tier: 'enterprise',
        lifetime_value: 10000,
        consent_marketing: true,
        tags: ['vip', 'pioneer'],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.email, 'ada@analytical.org');
    assert.deepEqual(created.tags, ['vip', 'pioneer']);

    // 4. Duplicate email returns 409
    const dupRes = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Ada Clone',
        email: 'ADA@analytical.org',
      }),
    });
    assert.equal(dupRes.status, 409);

    // 5. Log purchase interaction increases LTV
    const intRes = await fetch(`${baseUrl}/api/customers/${created.id}/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'purchase',
        summary: 'Enterprise Add-on Pack',
        amount: 2500,
      }),
    });
    assert.equal(intRes.status, 201);
    const updatedCustomer = await intRes.json();
    assert.equal(updatedCustomer.lifetime_value, 12500);
    assert.equal(updatedCustomer.interactions.length, 1);

    // 6. GDPR DSAR Export
    const dsarRes = await fetch(`${baseUrl}/api/customers/${created.id}/export`);
    assert.equal(dsarRes.status, 200);
    const dsar = await dsarRes.json();
    assert.equal(dsar.subject.email, 'ada@analytical.org');
    assert.equal(dsar.interactions.length, 1);

    // 7. CSV Import & Export
    const importRes = await fetch(`${baseUrl}/api/import/csv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        csv: 'full_name,email,company,status,tier,lifetime_value\nGrace Hopper,grace@compiler.io,Compiler Inc,vip,enterprise,50000\nInvalid Row,bad-email,NoCo,lead,starter,0',
      }),
    });
    assert.equal(importRes.status, 200);
    const importSummary = await importRes.json();
    assert.equal(importSummary.imported, 1);
    assert.equal(importSummary.skipped, 1);

    const exportRes = await fetch(`${baseUrl}/api/export/csv`);
    assert.equal(exportRes.status, 200);
    const csvOut = await exportRes.text();
    assert.ok(csvOut.includes('grace@compiler.io'));

    // 8. GDPR Erasure
    const delRes = await fetch(`${baseUrl}/api/customers/${created.id}?gdpr=true`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
    const getDeleted = await fetch(`${baseUrl}/api/customers/${created.id}`);
    assert.equal(getDeleted.status, 404);

    // 9. Audit log contains GDPR_ERASE
    const auditRes = await fetch(`${baseUrl}/api/audit-logs`);
    const audit = await auditRes.json();
    assert.ok(audit.items.some((a) => a.action === 'GDPR_ERASE' && a.entity_id === created.id));
  } finally {
    server.close();
    db.close();
  }
});

test('HTTP API enforces Firebase authentication when requireAuth is enabled', async () => {
  const { server, db } = createApp({ dbPath: ':memory:', seed: false, requireAuth: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const cfgRes = await fetch(`${baseUrl}/api/auth/config`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.authEnabled, true);
    assert.equal(cfg.firebase.projectId, 'clientdata12344');

    const unauthRes = await fetch(`${baseUrl}/api/customers`);
    assert.equal(unauthRes.status, 401);

    const badTokenRes = await fetch(`${baseUrl}/api/stats`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(badTokenRes.status, 401);
  } finally {
    server.close();
    db.close();
  }
});
