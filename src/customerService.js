import { randomUUID } from 'node:crypto';
import {
  escapeCsvCell,
  parseCsv,
  validateCustomerInput,
  validateInteractionInput,
} from './validation.js';

const SORT_COLUMNS = new Set([
  'full_name',
  'company',
  'lifetime_value',
  'updated_at',
  'created_at',
  'status',
  'tier',
]);

export class CustomerService {
  constructor(db) {
    this.db = db;
  }

  logAudit(action, entityType, entityId, details = '') {
    this.db.state.audit_logs.push({
      id: this.db.state.nextAuditId++,
      action,
      entity_type: entityType,
      entity_id: entityId,
      details,
      created_at: new Date().toISOString(),
    });
  }

  getStats() {
    const customers = this.db.state.customers;
    const total = customers.length;
    const totalLtv = customers.reduce((sum, c) => sum + (Number(c.lifetime_value) || 0), 0);
    const avgLtv = total ? totalLtv / total : 0;
    const activeVip = customers.filter((c) => c.status === 'active' || c.status === 'vip').length;
    const atRisk = customers.filter((c) => c.status === 'at_risk').length;
    const marketingConsent = customers.filter((c) => Boolean(c.consent_marketing)).length;

    const statusCounts = {};
    const tierCounts = {};
    for (const c of customers) {
      statusCounts[c.status] = (statusCounts[c.status] || 0) + 1;
      tierCounts[c.tier] = (tierCounts[c.tier] || 0) + 1;
    }

    return {
      total_customers: total,
      total_ltv: Math.round(totalLtv * 100) / 100,
      avg_ltv: Math.round(avgLtv * 100) / 100,
      active_vip_count: activeVip,
      at_risk_count: atRisk,
      marketing_consent_count: marketingConsent,
      by_status: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
      by_tier: Object.entries(tierCounts).map(([tier, count]) => ({ tier, count })),
    };
  }

  listCustomers({ q = '', status = '', tier = '', consent = '', sortBy = 'updated_at', sortDir = 'desc', limit = 50, offset = 0 } = {}) {
    let items = this.db.state.customers;

    if (q && q.trim()) {
      const term = q.trim().toLowerCase();
      items = items.filter(
        (c) =>
          (c.full_name || '').toLowerCase().includes(term) ||
          (c.email || '').toLowerCase().includes(term) ||
          (c.company || '').toLowerCase().includes(term) ||
          (c.country || '').toLowerCase().includes(term) ||
          (c.tags || []).some((t) => t.toLowerCase().includes(term))
      );
    }

    if (status) items = items.filter((c) => c.status === status);
    if (tier) items = items.filter((c) => c.tier === tier);
    if (consent === 'marketing') items = items.filter((c) => Boolean(c.consent_marketing));
    if (consent === 'no_marketing') items = items.filter((c) => !c.consent_marketing);

    const col = SORT_COLUMNS.has(sortBy) ? sortBy : 'updated_at';
    const dir = String(sortDir).toLowerCase() === 'asc' ? 1 : -1;

    const sorted = [...items].sort((a, b) => {
      const av = a[col];
      const bv = b[col];
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dir;
      }
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    return {
      items: sorted.slice(safeOffset, safeOffset + safeLimit),
      total: sorted.length,
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  getCustomerById(id) {
    const customer = this.db.state.customers.find((c) => c.id === id);
    if (!customer) return null;

    const interactions = this.db.state.interactions
      .filter((i) => i.customer_id === id)
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

    const auditHistory = this.db.state.audit_logs
      .filter((a) => a.entity_id === id)
      .sort((a, b) => b.id - a.id)
      .slice(0, 25);

    return {
      ...customer,
      consent_marketing: Boolean(customer.consent_marketing),
      consent_analytics: Boolean(customer.consent_analytics),
      interactions,
      audit_history: auditHistory,
    };
  }

  createCustomer(input) {
    const { valid, errors, data } = validateCustomerInput(input, { partial: false });
    if (!valid) {
      return { ok: false, status: 400, errors };
    }

    const existing = this.db.state.customers.find(
      (c) => c.email.toLowerCase() === data.email.toLowerCase()
    );
    if (existing) {
      return { ok: false, status: 409, errors: [`A customer with email ${data.email} already exists`] };
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const record = {
      id,
      ...data,
      consent_marketing: Boolean(data.consent_marketing),
      consent_analytics: Boolean(data.consent_analytics),
      created_at: now,
      updated_at: now,
    };

    this.db.state.customers.push(record);
    this.logAudit('CREATE', 'customer', id, `Created customer ${data.full_name} (${data.email})`);
    this.db.persist();

    return { ok: true, status: 201, customer: this.getCustomerById(id) };
  }

  updateCustomer(id, input) {
    const idx = this.db.state.customers.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, errors: ['Customer not found'] };
    }

    const existing = this.db.state.customers[idx];
    const { valid, errors, data } = validateCustomerInput(input, { partial: true });
    if (!valid) {
      return { ok: false, status: 400, errors };
    }

    if (data.email && data.email !== existing.email.toLowerCase()) {
      const dup = this.db.state.customers.find(
        (c) => c.email.toLowerCase() === data.email && c.id !== id
      );
      if (dup) {
        return { ok: false, status: 409, errors: [`Email ${data.email} is already assigned to another customer`] };
      }
    }

    const keys = Object.keys(data);
    if (keys.length === 0) {
      return { ok: true, status: 200, customer: this.getCustomerById(id) };
    }

    const updated = { ...existing, ...data, updated_at: new Date().toISOString() };
    if (data.consent_marketing !== undefined) updated.consent_marketing = Boolean(data.consent_marketing);
    if (data.consent_analytics !== undefined) updated.consent_analytics = Boolean(data.consent_analytics);

    this.db.state.customers[idx] = updated;
    this.logAudit('UPDATE', 'customer', id, `Updated fields: ${keys.join(', ')}`);
    this.db.persist();

    return { ok: true, status: 200, customer: this.getCustomerById(id) };
  }

  deleteCustomer(id, { gdprErase = false } = {}) {
    const idx = this.db.state.customers.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, errors: ['Customer not found'] };
    }

    const existing = this.db.state.customers[idx];
    this.db.state.customers.splice(idx, 1);
    this.db.state.interactions = this.db.state.interactions.filter((i) => i.customer_id !== id);
    this.logAudit(
      gdprErase ? 'GDPR_ERASE' : 'DELETE',
      'customer',
      id,
      `${gdprErase ? 'GDPR right-to-erasure executed' : 'Deleted customer'}: ${existing.full_name} (${existing.email})`
    );
    this.db.persist();

    return { ok: true, status: 200 };
  }

  addInteraction(customerId, input) {
    const customer = this.db.state.customers.find((c) => c.id === customerId);
    if (!customer) {
      return { ok: false, status: 404, errors: ['Customer not found'] };
    }

    const { valid, errors, data } = validateInteractionInput(input);
    if (!valid) {
      return { ok: false, status: 400, errors };
    }

    const now = new Date().toISOString();
    this.db.state.interactions.push({
      id: randomUUID(),
      customer_id: customerId,
      type: data.type,
      summary: data.summary,
      amount: data.amount,
      occurred_at: now,
    });

    if (data.type === 'purchase' && data.amount > 0) {
      customer.lifetime_value = Math.round(((Number(customer.lifetime_value) || 0) + data.amount) * 100) / 100;
    }
    customer.updated_at = now;

    this.logAudit(
      'UPDATE',
      'customer',
      customerId,
      `Logged ${data.type} interaction${data.amount > 0 ? ` ($${data.amount})` : ''}: ${data.summary}`
    );
    this.db.persist();

    return { ok: true, status: 201, customer: this.getCustomerById(customerId) };
  }

  exportCustomerDsar(id) {
    const customer = this.getCustomerById(id);
    if (!customer) return null;

    this.logAudit('EXPORT', 'customer', id, `Exported GDPR DSAR package for ${customer.email}`);
    this.db.persist();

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
        (c.tags || []).join(';'),
        c.notes,
        c.created_at,
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }

    this.logAudit('EXPORT', 'customer_batch', 'csv', `Exported ${items.length} customer records to CSV`);
    this.db.persist();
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
    this.db.persist();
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
    return [...this.db.state.audit_logs]
      .sort((a, b) => b.id - a.id)
      .slice(0, safeLimit);
  }
}
