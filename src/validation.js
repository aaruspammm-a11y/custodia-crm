export const VALID_STATUSES = ['lead', 'active', 'at_risk', 'churned', 'vip'];
export const VALID_TIERS = ['starter', 'growth', 'enterprise'];
export const VALID_INTERACTION_TYPES = ['call', 'email', 'meeting', 'support', 'purchase', 'note'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))];
  }
  if (typeof tags === 'string') {
    return [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))];
  }
  return [];
}

export function validateCustomerInput(input, { partial = false } = {}) {
  const errors = [];
  const data = {};

  if (!partial || input.full_name !== undefined) {
    const fullName = typeof input.full_name === 'string' ? input.full_name.trim() : '';
    if (!fullName) {
      errors.push('full_name is required');
    } else if (fullName.length > 160) {
      errors.push('full_name must be 160 characters or fewer');
    } else {
      data.full_name = fullName;
    }
  }

  if (!partial || input.email !== undefined) {
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (!email || !EMAIL_RE.test(email)) {
      errors.push('Valid email is required');
    } else {
      data.email = email;
    }
  }

  for (const field of ['phone', 'company', 'job_title', 'country', 'notes']) {
    if (input[field] !== undefined) {
      data[field] = input[field] === null ? '' : String(input[field]).trim();
    } else if (!partial) {
      data[field] = '';
    }
  }

  if (input.status !== undefined) {
    if (!VALID_STATUSES.includes(input.status)) {
      errors.push(`status must be one of: ${VALID_STATUSES.join(', ')}`);
    } else {
      data.status = input.status;
    }
  } else if (!partial) {
    data.status = 'lead';
  }

  if (input.tier !== undefined) {
    if (!VALID_TIERS.includes(input.tier)) {
      errors.push(`tier must be one of: ${VALID_TIERS.join(', ')}`);
    } else {
      data.tier = input.tier;
    }
  } else if (!partial) {
    data.tier = 'starter';
  }

  if (input.lifetime_value !== undefined) {
    const num = Number(input.lifetime_value);
    if (!Number.isFinite(num) || num < 0) {
      errors.push('lifetime_value must be a non-negative number');
    } else {
      data.lifetime_value = Math.round(num * 100) / 100;
    }
  } else if (!partial) {
    data.lifetime_value = 0;
  }

  if (input.consent_marketing !== undefined) {
    data.consent_marketing = input.consent_marketing ? 1 : 0;
  } else if (!partial) {
    data.consent_marketing = 0;
  }

  if (input.consent_analytics !== undefined) {
    data.consent_analytics = input.consent_analytics ? 1 : 0;
  } else if (!partial) {
    data.consent_analytics = 1;
  }

  if (input.tags !== undefined) {
    data.tags = normalizeTags(input.tags);
  } else if (!partial) {
    data.tags = [];
  }

  return { valid: errors.length === 0, errors, data };
}

export function validateInteractionInput(input) {
  const errors = [];
  const type = input?.type;
  if (!VALID_INTERACTION_TYPES.includes(type)) {
    errors.push(`type must be one of: ${VALID_INTERACTION_TYPES.join(', ')}`);
  }

  const summary = typeof input?.summary === 'string' ? input.summary.trim() : '';
  if (!summary) {
    errors.push('summary is required');
  }

  let amount = 0;
  if (input?.amount !== undefined && input.amount !== '' && input.amount !== null) {
    amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      errors.push('amount must be a non-negative number');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    data: { type, summary, amount: Math.round(amount * 100) / 100 },
  };
}

/**
 * Escapes a single cell value for RFC-4180 CSV output.
 */
export function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Parses an RFC-4180 CSV string into an array of objects keyed by the header row.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((v) => v.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((v) => v.trim() !== '')) {
      rows.push(row);
    }
  }

  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = (r[i] ?? '').trim();
    }
    return obj;
  });
}
