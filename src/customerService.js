import { randomUUID } from 'node:crypto';
import {
  escapeCsvCell,
  parseCsv,
  validateCustomerInput,
  validateInteractionInput,
} from './validation.js';

const SORT_COLUMNS = {
  full_name: 'full_name',
  company: 'company',
  lifetime_value: 'lifetime_value',
  updated_at: 'updated_at',
  created_at: 'created_at',
  status: 'status',
  tier: 'tier',
};

function hydrateCustomer(row) {
  if (!row) return null;
  let tags = [];
  try {
    tags = JSON.parse(row.tags || '[]');
  } catch {
    tags = [];
  }
  return {
    ...row,
    consent_marketing: Boolean(row.consent_marketing),
    consent_analytics: Boolean(row.consent_analytics),
    tags,
  };
}

export class CustomerService {
  constructor(db) {
    this.db = db;
  }

  logAudit(action, entityType, entityId, details = '') {
    this.db
      .prepare(
        `INSERT INTO audit_logs (action, entity_type, entity_id, details, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(action, entityType, entityId, details, new Date().toISOString());
  }

  getStats() {
    const summary = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_customers,
          COALESCE(SUM(lifetime_value), 0) AS total_ltv,
          COALESCE(AVG(lifetime_value), 0) AS avg_ltv,
          SUM(CASE WHEN status IN ('active', 'vip') THEN 1 ELSE 0 END) AS active_vip_count,
          SUM(CASE WHEN status = 'at_risk' THEN 1 ELSE 0 END) AS at_risk_count,
          SUM(CASE WHEN consent_marketing = 1 THEN 1 ELSE 0 END) AS marketing_consent_count
        FROM customers
      `)
      .get();

    const byStatus = this.db
      .prepare(`SELECT status, COUNT(*) AS count FROM customers GROUP BY status`)
      .all();

    const byTier = this.db
      .prepare(`SELECT tier, COUNT(*) AS count FROM customers GROUP BY tier`)
      .all();

    return {
      total_customers: summary.total_customers || 0,
      total_ltv: Math.round((summary.total_ltv || 0) * 100) / 100,
      avg_ltv: Math.round((summary.avg_ltv || 0) * 100) / 100,
      active_vip_count: summary.active_vip_count || 0,
      at_risk_count: summary.at_risk_count || 0,
      marketing_consent_count: summary.marketing_consent_count || 0,
      by_status: byStatus,
      by_tier: byTier,
    };
  }

  listCustomers({ q = '', status = '', tier = '', consent = '', sortBy = 'updated_at', sortDir = 'desc', limit = 50, offset = 0 } = {}) {
    const clauses = [];
    const params = [];

    if (q && q.trim()) {
      const term = `%${q.trim().toLowerCase()}%`;
      clauses.push(`(
        LOWER(full_name) LIKE ? OR
        LOWER(email) LIKE ? OR
        LOWER(company) LIKE ? OR
        LOWER(country) LIKE ? OR
        LOWER(tags) LIKE ?
      )`);
      params.push(term, term, term, term, term);
    }

    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }

    if (tier) {
      clauses.push('tier = ?');
      params.push(tier);
    }

    if (consent === 'marketing') {
      clauses.push('consent_marketing = 1');
    } else if (consent === 'no_marketing') {
      clauses.push('consent_marketing = 0');
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderCol = SORT_COLUMNS[sortBy] || 'updated_at';
    const orderDirection = String(sortDir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM customers ${whereSql}`)
      .get(...params);

    const rows = this.db
      .prepare(
        `SELECT * FROM customers ${whereSql}
         ORDER BY ${orderCol} ${orderDirection}
         LIMIT ? OFFSET ?`
      )
      .all(...params, safeLimit, safeOffset);

    return {
      items: rows.map(hydrateCustomer),
      total: totalRow.total,
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  getCustomerById(id) {
    const row = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!row) return null;

    const interactions = this.db
      .prepare('SELECT * FROM interactions WHERE customer_id = ? ORDER BY occurred_at DESC')
      .all(id);

    const auditHistory = this.db
      .prepare('SELECT * FROM audit_logs WHERE entity_id = ? ORDER BY id DESC LIMIT 25')
      .all(id);

    return {
      ...hydrateCustomer(row),
      interactions,
      audit_history: auditHistory,
    };
  }

  createCustomer(input) {
    const { valid, errors, data } = validateCustomerInput(input, { partial: false });
    if (!valid) {
      return { ok: false, status: 400, errors };
    }

    const existing = this.db
      .prepare('SELECT id FROM customers WHERE LOWER(email) = LOWER(?)')
      .get(data.email);
    if (existing) {
      return { ok: false, status: 409, errors: [`A customer with email ${data.email} already exists`] };
    }

    const id = randomUUID();
    const now = new Date().toISOString();

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(`
          INSERT INTO customers (
            id, full_name, email, phone, company, job_title, status, tier,
            lifetime_value, country, consent_marketing, consent_analytics, tags, notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id, data.full_name, data.email, data.phone, data.company, data.job_title,
          data.status, data.tier, data.lifetime_value, data.country,
          data.consent_marketing, data.consent_analytics, JSON.stringify(data.tags),
          data.notes, now, now
        );

      this.logAudit('CREATE', 'customer', id, `Created customer ${data.full_name} (${data.email})`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { ok: true, status: 201, customer: this.getCustomerById(id) };
  }

  updateCustomer(id, input) {
    const existing = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!existing) {
      return { ok: false, status: 404, errors: ['Customer not found'] };
    }

    const { valid, errors, data } = validateCustomerInput(input, { partial: true });
    if (!valid) {
      return { ok: false, status: 400, errors };
    }

    if (data.email && data.email !== existing.email.toLowerCase()) {
      const dup = this.db
        .prepare('SELECT id FROM customers WHERE LOWER(email) = LOWER(?) AND id != ?')
        .get(data.email, id);
      if (dup) {
        return { ok: false, status: 409, errors: [`Email ${data.email} is already assigned to another customer`] };
      }
    }

    const keys = Object.keys(data);
    if (keys.length === 0) {
      return { ok: true, status: 200, customer: this.getCustomerById(id) };
    }

    const now = new Date().toISOString();
    const sets = [];
    const values = [];

    for (const key of keys) {
      sets.push(`${key} = ?`);
      values.push(key === 'tags' ? JSON.stringify(data[key]) : data[key]);
    }
    sets.push('updated_at = ?');
    values.push(now, id);

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      this.logAudit('UPDATE', 'customer', id, `Updated fields: ${keys.join(', ')}`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { ok: true, status: 200, customer: this.getCustomerById(id) };
  }

  deleteCustomer(id, { gdprErase = false } = {}) {
    const existing = this.db.prepare('SELECT full_name, email FROM customers WHERE id = ?').get(id);
    if (!existing) {
      return { ok: false, status: 404, errors: ['Customer not found'] };
    }

    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM customers WHERE id = ?').run(id);
      this.logAudit(
        gdprErase ? 'GDPR_ERASE' : 'DELETE',
        'customer',
        id,
        `${gdprErase ? 'GDPR right-to-erasure executed' : 'Deleted customer'}: ${existing.full_name} (${existing.email})`
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { ok: true, status: 200 };
  }

  addInteraction(customerId, input) {
    const existing = this.db.prepare('SELECT id, lifetime_value FROM customers WHERE id = ?').get(customerId);
    if (!existing) {
      return { ok: false, status: 404, errors: ['Customer not found'] };
    }

    const { valid, errors, data } = validateInteractionInput(input);
    if (!valid) {
      return { ok: false, status: 400, errors };
    }

    const interactionId = randomUUID();
    const now = new Date().toISOString();

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO interactions (id, customer_id, type, summary, amount, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(interactionId, customerId, data.type, data.summary, data.amount, now);

      if (data.type === 'purchase' && data.amount > 0) {
        const newLtv = Math.round((existing.lifetime_value + data.amount) * 100) / 100;
        this.db
          .prepare('UPDATE customers SET lifetime_value = ?, updated_at = ? WHERE id = ?')
          .run(newLtv, now, customerId);
      } else {
        this.db.prepare('UPDATE customers SET updated_at = ? WHERE id = ?').run(now, customerId);
      }

      this.logAudit(
        'UPDATE',
        'customer',
        customerId,
        `Logged ${data.type} interaction${data.amount > 0 ? ` ($${data.amount})` : ''}: ${data.summary}`
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { ok: true, status: 201, customer: this.getCustomerById(customerId) };
  }

  exportCustomerDsar(id) {
    const customer = this.getCustomerById(id);
    if (!customer) return null;

    this.logAudit('EXPORT', 'customer', id, `Exported GDPR DSAR package for ${customer.email}`);
    return {
      exported_at: new Date().toISOString(),
      regulation: 'GDPR Article 15 — Data Subject Access Request',
      subject: {
        id: customer.id,
        full_name: customer.full_name,
        email: customer.email,
        phone: customer.phone,
        company: customer.company,
        job_title: customer.job_title,
        country: customer.country,
        status: customer.status,
        tier: customer.tier,
        lifetime_value: customer.lifetime_value,
        consent_marketing: customer.consent_marketing,
        consent_analytics: customer.consent_analytics,
        tags: customer.tags,
        notes: customer.notes,
        created_at: customer.created_at,
        updated_at: customer.updated_at,
      },
      interactions: customer.interactions,
    };
  }

  exportCsv(filters = {}) {
    const { items } = this.listCustomers({ ...filters, limit: 10000, offset: 0 });
    const headers = [
      'id', 'full_name', 'email', 'phone', 'company', 'job_title',
      'status', 'tier', 'lifetime_value', 'country',
      'consent_marketing', 'consent_analytics', 'tags', 'notes', 'created_at',
    ];

    const lines = [headers.join(',')];
    for (const c of items) {
      const row = [
        c.id, c.full_name, c.email, c.phone, c.company, c.job_title,
        c.status, c.tier, c.lifetime_value, c.country,
        c.consent_marketing ? 'true' : 'false',
        c.consent_analytics ? 'true' : 'false',
        c.tags.join(';'),
        c.notes,
        c.created_at,
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }

    this.logAudit('EXPORT', 'customer_batch', 'csv', `Exported ${items.length} customer records to CSV`);
    return lines.join('\r\n');
  }

  importCsv(csvText) {
    const rows = parseCsv(csvText);
    if (rows.length === 0) {
      return { ok: false, status: 400, errors: ['CSV must contain a header row and at least one data row'] };
    }

    let imported = 0;
    let skipped = 0;
    const rowErrors = [];

    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i];
      const payload = {
        full_name: raw.full_name || raw.name || '',
        email: raw.email || '',
        phone: raw.phone || '',
        company: raw.company || '',
        job_title: raw.job_title || raw.title || '',
        status: raw.status || 'lead',
        tier: raw.tier || 'starter',
        lifetime_value: raw.lifetime_value ? Number(raw.lifetime_value) : 0,
        country: raw.country || '',
        consent_marketing: raw.consent_marketing === 'true' || raw.consent_marketing === '1',
        consent_analytics: raw.consent_analytics === 'false' || raw.consent_analytics === '0' ? false : true,
        tags: raw.tags ? raw.tags.split(/[;|,]/).map((t) => t.trim()).filter(Boolean) : [],
        notes: raw.notes || '',
      };

      const res = this.createCustomer(payload);
      if (res.ok) {
        imported++;
      } else {
        skipped++;
        rowErrors.push(`Row ${i + 2}: ${res.errors.join('; ')}`);
      }
    }

    this.logAudit('IMPORT', 'customer_batch', 'csv', `CSV import: ${imported} imported, ${skipped} skipped`);
    return {
      ok: true,
      status: 200,
      imported,
      skipped,
      errors: rowErrors.slice(0, 20),
    };
  }

  listAuditLogs(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return this.db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(safeLimit);
  }
}
