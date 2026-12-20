const state = {
  q: '',
  status: '',
  tier: '',
  consent: '',
  sortBy: 'updated_at',
  sortDir: 'desc',
  limit: 25,
  offset: 0,
  total: 0,
  selectedCustomerId: null,
  currentCustomer: null,
  authEnabled: false,
  authMode: 'signin',
  authInstance: null,
  currentUser: null,
};

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatCurrency(val) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Number(val) || 0);
}

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function getInitials(name) {
  return String(name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function showToast(message, isError = false) {
  const container = el('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' error' : ''}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

async function getAuthHeaders() {
  if (!state.authEnabled || !state.currentUser) return {};
  const token = await state.currentUser.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

async function api(path, options = {}) {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...authHeaders, ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      msg = errData.errors?.join(', ') || errData.error || msg;
    } catch {
      // ignore non-json error
    }
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

async function downloadAuthenticatedFile(path, filename) {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(path, { headers: authHeaders });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function loadStats() {
  const stats = await api('/api/stats');
  el('kpi-total').textContent = stats.total_customers;
  el('kpi-at-risk').textContent = `${stats.at_risk_count} at risk`;
  el('kpi-ltv').textContent = formatCurrency(stats.total_ltv);
  el('kpi-avg-ltv').textContent = `Avg ${formatCurrency(stats.avg_ltv)} / account`;
  el('kpi-active').textContent = stats.active_vip_count;
  const activePct = stats.total_customers
    ? Math.round((stats.active_vip_count / stats.total_customers) * 100)
    : 0;
  el('kpi-active-pct').textContent = `${activePct}% of total`;
  const consentPct = stats.total_customers
    ? Math.round((stats.marketing_consent_count / stats.total_customers) * 100)
    : 0;
  el('kpi-consent').textContent = `${consentPct}%`;
  el('kpi-consent-count').textContent = `${stats.marketing_consent_count} opted in`;
}

async function loadCustomers() {
  const params = new URLSearchParams({
    q: state.q,
    status: state.status,
    tier: state.tier,
    consent: state.consent,
    sortBy: state.sortBy,
    sortDir: state.sortDir,
    limit: String(state.limit),
    offset: String(state.offset),
  });
  const data = await api(`/api/customers?${params.toString()}`);
  state.total = data.total;
  renderTable(data.items);
  renderPagination(data);
}

function renderTable(items) {
  const tbody = el('customers-tbody');
  if (!items.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No customers match your current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = items
    .map(
      (c) => `
    <tr data-id="${escapeHtml(c.id)}">
      <td>
        <div class="customer-cell">
          <div class="avatar">${escapeHtml(getInitials(c.full_name))}</div>
          <div>
            <span class="primary-text">${escapeHtml(c.full_name)}</span>
            <span class="secondary-text">${escapeHtml(c.email)}</span>
          </div>
        </div>
      </td>
      <td>
        <span class="primary-text">${escapeHtml(c.company || '—')}</span>
        <span class="secondary-text">${escapeHtml(c.job_title || c.country || '')}</span>
      </td>
      <td><span class="badge status-${escapeHtml(c.status)}">${escapeHtml(c.status.replace('_', ' '))}</span></td>
      <td><span class="badge tier-${escapeHtml(c.tier)}">${escapeHtml(c.tier)}</span></td>
      <td class="num"><strong>${escapeHtml(formatCurrency(c.lifetime_value))}</strong></td>
      <td>
        <span class="consent-pill ${c.consent_marketing ? 'yes' : ''}">
          ${c.consent_marketing ? 'Marketing: Yes' : 'Marketing: No'}
        </span>
      </td>
      <td class="actions-col">
        <button class="btn btn-ghost btn-sm" data-action="edit" data-id="${escapeHtml(c.id)}" type="button">Edit</button>
        <button class="btn btn-ghost btn-sm" data-action="delete" data-id="${escapeHtml(c.id)}" type="button">Delete</button>
      </td>
    </tr>
  `
    )
    .join('');
}

function renderPagination(data) {
  const start = data.total === 0 ? 0 : data.offset + 1;
  const end = Math.min(data.offset + data.items.length, data.total);
  el('pagination-info').textContent = `Showing ${start}–${end} of ${data.total}`;
  el('btn-prev').disabled = data.offset === 0;
  el('btn-next').disabled = data.offset + data.limit >= data.total;
}

async function refreshAll() {
  await Promise.all([loadStats(), loadCustomers()]);
}

// Drawer
async function openCustomerDrawer(id) {
  const customer = await api(`/api/customers/${encodeURIComponent(id)}`);
  state.selectedCustomerId = id;
  state.currentCustomer = customer;

  el('drawer-name').textContent = customer.full_name;
  el('drawer-subtitle').textContent = `${customer.job_title ? `${customer.job_title} at ` : ''}${customer.company || customer.email}`;

  el('drawer-overview').innerHTML = `
    <div><dt>Email</dt><dd>${escapeHtml(customer.email)}</dd></div>
    <div><dt>Phone</dt><dd>${escapeHtml(customer.phone || '—')}</dd></div>
    <div><dt>Status</dt><dd><span class="badge status-${escapeHtml(customer.status)}">${escapeHtml(customer.status.replace('_', ' '))}</span></dd></div>
    <div><dt>Tier</dt><dd><span class="badge tier-${escapeHtml(customer.tier)}">${escapeHtml(customer.tier)}</span></dd></div>
    <div><dt>Lifetime Value</dt><dd>${escapeHtml(formatCurrency(customer.lifetime_value))}</dd></div>
    <div><dt>Country</dt><dd>${escapeHtml(customer.country || '—')}</dd></div>
    <div><dt>Tags</dt><dd>${escapeHtml(customer.tags.join(', ') || '—')}</dd></div>
    <div><dt>Updated</dt><dd>${escapeHtml(formatDate(customer.updated_at))}</dd></div>
    <div style="grid-column: 1 / -1;"><dt>Notes</dt><dd>${escapeHtml(customer.notes || 'No notes recorded.')}</dd></div>
  `;

  el('toggle-marketing').checked = Boolean(customer.consent_marketing);
  el('toggle-analytics').checked = Boolean(customer.consent_analytics);

  const timeline = el('drawer-interactions');
  if (!customer.interactions.length) {
    timeline.innerHTML = '<li class="muted">No interactions logged yet.</li>';
  } else {
    timeline.innerHTML = customer.interactions
      .map(
        (item) => `
      <li>
        <div class="timeline-head">
          <strong>${escapeHtml(item.type.toUpperCase())}${item.amount > 0 ? ` · ${escapeHtml(formatCurrency(item.amount))}` : ''}</strong>
          <span>${escapeHtml(formatDate(item.occurred_at))}</span>
        </div>
        <div>${escapeHtml(item.summary)}</div>
      </li>
    `
      )
      .join('');
  }

  el('detail-drawer').classList.remove('hidden');
  el('detail-drawer').setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  el('detail-drawer').classList.add('hidden');
  el('detail-drawer').setAttribute('aria-hidden', 'true');
  state.selectedCustomerId = null;
}

// Modals
function openModal(id) {
  el(id).classList.remove('hidden');
}

function closeModal(id) {
  el(id).classList.add('hidden');
}

function openCustomerModal(customer = null) {
  el('form-error').classList.add('hidden');
  el('modal-title').textContent = customer ? 'Edit Customer' : 'Add Customer';
  el('cust-id').value = customer?.id || '';
  el('cust-name').value = customer?.full_name || '';
  el('cust-email').value = customer?.email || '';
  el('cust-phone').value = customer?.phone || '';
  el('cust-company').value = customer?.company || '';
  el('cust-title').value = customer?.job_title || '';
  el('cust-country').value = customer?.country || '';
  el('cust-status').value = customer?.status || 'lead';
  el('cust-tier').value = customer?.tier || 'starter';
  el('cust-ltv').value = customer?.lifetime_value ?? 0;
  el('cust-tags').value = customer?.tags?.join(', ') || '';
  el('cust-notes').value = customer?.notes || '';
  el('cust-consent-mkt').checked = Boolean(customer?.consent_marketing);
  el('cust-consent-ana').checked = customer ? Boolean(customer.consent_analytics) : true;
  openModal('customer-modal');
}

// Event Wiring
let searchTimer = null;
el('filter-q').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value;
    state.offset = 0;
    loadCustomers().catch((err) => showToast(err.message, true));
  }, 200);
});

for (const [id, key] of [
  ['filter-status', 'status'],
  ['filter-tier', 'tier'],
  ['filter-consent', 'consent'],
]) {
  el(id).addEventListener('change', (e) => {
    state[key] = e.target.value;
    state.offset = 0;
    loadCustomers().catch((err) => showToast(err.message, true));
  });
}

el('sort-by').addEventListener('change', (e) => {
  const [sortBy, sortDir] = e.target.value.split(':');
  state.sortBy = sortBy;
  state.sortDir = sortDir;
  state.offset = 0;
  loadCustomers().catch((err) => showToast(err.message, true));
});

el('btn-clear-filters').addEventListener('click', () => {
  state.q = '';
  state.status = '';
  state.tier = '';
  state.consent = '';
  state.sortBy = 'updated_at';
  state.sortDir = 'desc';
  state.offset = 0;
  el('filter-q').value = '';
  el('filter-status').value = '';
  el('filter-tier').value = '';
  el('filter-consent').value = '';
  el('sort-by').value = 'updated_at:desc';
  loadCustomers().catch((err) => showToast(err.message, true));
});

el('btn-prev').addEventListener('click', () => {
  state.offset = Math.max(0, state.offset - state.limit);
  loadCustomers().catch((err) => showToast(err.message, true));
});

el('btn-next').addEventListener('click', () => {
  state.offset += state.limit;
  loadCustomers().catch((err) => showToast(err.message, true));
});

el('customers-tbody').addEventListener('click', async (e) => {
  const actionBtn = e.target.closest('button[data-action]');
  if (actionBtn) {
    e.stopPropagation();
    const id = actionBtn.dataset.id;
    const action = actionBtn.dataset.action;
    if (action === 'edit') {
      const cust = await api(`/api/customers/${encodeURIComponent(id)}`);
      openCustomerModal(cust);
    } else if (action === 'delete') {
      if (!confirm('Delete this customer record permanently?')) return;
      await api(`/api/customers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Customer deleted');
      if (state.selectedCustomerId === id) closeDrawer();
      await refreshAll();
    }
    return;
  }

  const row = e.target.closest('tr[data-id]');
  if (row) {
    openCustomerDrawer(row.dataset.id).catch((err) => showToast(err.message, true));
  }
});

document.querySelectorAll('[data-close-drawer]').forEach((node) => {
  node.addEventListener('click', closeDrawer);
});

document.querySelectorAll('[data-close-modal]').forEach((node) => {
  node.addEventListener('click', () => closeModal(node.dataset.closeModal));
});

el('btn-add-customer').addEventListener('click', () => openCustomerModal(null));

el('customer-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = el('cust-id').value;
  const payload = {
    full_name: el('cust-name').value,
    email: el('cust-email').value,
    phone: el('cust-phone').value,
    company: el('cust-company').value,
    job_title: el('cust-title').value,
    country: el('cust-country').value,
    status: el('cust-status').value,
    tier: el('cust-tier').value,
    lifetime_value: Number(el('cust-ltv').value) || 0,
    tags: el('cust-tags').value,
    notes: el('cust-notes').value,
    consent_marketing: el('cust-consent-mkt').checked,
    consent_analytics: el('cust-consent-ana').checked,
  };

  try {
    if (id) {
      await api(`/api/customers/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showToast('Customer updated');
      if (state.selectedCustomerId === id) {
        await openCustomerDrawer(id);
      }
    } else {
      await api('/api/customers', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('Customer created');
    }
    closeModal('customer-modal');
    await refreshAll();
  } catch (err) {
    el('form-error').textContent = err.message;
    el('form-error').classList.remove('hidden');
  }
});

el('btn-drawer-edit').addEventListener('click', () => {
  if (state.currentCustomer) openCustomerModal(state.currentCustomer);
});

el('btn-drawer-dsar').addEventListener('click', () => {
  if (!state.selectedCustomerId) return;
  downloadAuthenticatedFile(
    `/api/customers/${encodeURIComponent(state.selectedCustomerId)}/export`,
    `dsar-${state.selectedCustomerId}.json`
  )
    .then(() => showToast('Exported GDPR DSAR package'))
    .catch((err) => showToast(err.message, true));
});

el('btn-drawer-erase').addEventListener('click', async () => {
  if (!state.selectedCustomerId) return;
  if (!confirm('Execute GDPR Right-to-Erasure? This permanently removes all customer PII and interaction history.')) return;
  await api(`/api/customers/${encodeURIComponent(state.selectedCustomerId)}?gdpr=true`, {
    method: 'DELETE',
  });
  closeDrawer();
  showToast('GDPR erasure completed and logged');
  await refreshAll();
});

for (const [elId, field] of [
  ['toggle-marketing', 'consent_marketing'],
  ['toggle-analytics', 'consent_analytics'],
]) {
  el(elId).addEventListener('change', async (e) => {
    if (!state.selectedCustomerId) return;
    await api(`/api/customers/${encodeURIComponent(state.selectedCustomerId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ [field]: e.target.checked }),
    });
    showToast('Privacy preference updated');
    await refreshAll();
  });
}

el('interaction-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.selectedCustomerId) return;
  const type = el('int-type').value;
  const amount = el('int-amount').value;
  const summary = el('int-summary').value;

  await api(`/api/customers/${encodeURIComponent(state.selectedCustomerId)}/interactions`, {
    method: 'POST',
    body: JSON.stringify({ type, amount: amount ? Number(amount) : 0, summary }),
  });

  el('int-summary').value = '';
  el('int-amount').value = '';
  showToast('Interaction logged');
  await openCustomerDrawer(state.selectedCustomerId);
  await refreshAll();
});

el('btn-export').addEventListener('click', () => {
  const params = new URLSearchParams({
    q: state.q,
    status: state.status,
    tier: state.tier,
    consent: state.consent,
  });
  downloadAuthenticatedFile(`/api/export/csv?${params.toString()}`, 'customers-export.csv')
    .then(() => showToast('Downloading CSV export'))
    .catch((err) => showToast(err.message, true));
});

el('btn-import').addEventListener('click', () => {
  el('import-result').classList.add('hidden');
  openModal('import-modal');
});

el('csv-file-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  el('csv-textarea').value = await file.text();
});

el('btn-sample-csv').addEventListener('click', () => {
  el('csv-textarea').value = [
    'full_name,email,company,job_title,status,tier,lifetime_value,country,consent_marketing,tags',
    'Hannah Abbott,hannah@veloxdata.io,Velox Data,CTO,active,enterprise,48000,Canada,true,cloud;api',
    'Omar Farooq,omar@zenithpay.ae,ZenithPay,Product Lead,lead,growth,0,UAE,false,fintech;demo',
  ].join('\n');
});

el('btn-run-import').addEventListener('click', async () => {
  const csv = el('csv-textarea').value;
  try {
    const res = await api('/api/import/csv', {
      method: 'POST',
      body: JSON.stringify({ csv }),
    });
    const box = el('import-result');
    box.classList.remove('hidden');
    box.innerHTML = `<strong>Import complete:</strong> ${res.imported} imported, ${res.skipped} skipped.${
      res.errors?.length ? `<br><span class="muted">${escapeHtml(res.errors.join(' | '))}</span>` : ''
    }`;
    await refreshAll();
  } catch (err) {
    showToast(err.message, true);
  }
});

el('btn-audit').addEventListener('click', async () => {
  const data = await api('/api/audit-logs?limit=100');
  const tbody = el('audit-tbody');
  tbody.innerHTML = data.items
    .map(
      (log) => `
    <tr>
      <td>${escapeHtml(new Date(log.created_at).toLocaleString())}</td>
      <td><span class="badge tier-growth">${escapeHtml(log.action)}</span></td>
      <td>${escapeHtml(log.entity_type)}</td>
      <td>${escapeHtml(log.details)}</td>
    </tr>
  `
    )
    .join('');
  openModal('audit-modal');
});

function setAuthMode(mode) {
  state.authMode = mode;
  el('tab-signin').classList.toggle('active', mode === 'signin');
  el('tab-signup').classList.toggle('active', mode === 'signup');
  el('tab-signin').setAttribute('aria-selected', String(mode === 'signin'));
  el('tab-signup').setAttribute('aria-selected', String(mode === 'signup'));
  el('auth-submit-btn').textContent = mode === 'signin' ? 'Sign In' : 'Create Account';
  el('auth-error').classList.add('hidden');
}

el('tab-signin').addEventListener('click', () => setAuthMode('signin'));
el('tab-signup').addEventListener('click', () => setAuthMode('signup'));

async function bootstrap() {
  const cfgRes = await fetch('/api/auth/config');
  const cfg = await cfgRes.json();
  state.authEnabled = Boolean(cfg.authEnabled);

  if (!state.authEnabled) {
    el('auth-screen').classList.add('hidden');
    el('app-shell').classList.remove('hidden');
    await refreshAll();
    return;
  }

  const [{ initializeApp }, {
    getAuth,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    GoogleAuthProvider,
    signInWithPopup,
    signOut,
  }] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js'),
  ]);

  const app = initializeApp(cfg.firebase);
  const auth = getAuth(app);
  state.authInstance = auth;

  el('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    el('auth-error').classList.add('hidden');
    const email = el('auth-email').value.trim();
    const password = el('auth-password').value;
    try {
      if (state.authMode === 'signin') {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      el('auth-error').textContent = err.message.replace(/^Firebase:\s*/i, '');
      el('auth-error').classList.remove('hidden');
    }
  });

  el('btn-google-signin').addEventListener('click', async () => {
    el('auth-error').classList.add('hidden');
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
      el('auth-error').textContent = err.message.replace(/^Firebase:\s*/i, '');
      el('auth-error').classList.remove('hidden');
    }
  });

  el('btn-signout').addEventListener('click', async () => {
    await signOut(auth);
    closeDrawer();
  });

  onAuthStateChanged(auth, async (user) => {
    state.currentUser = user;
    if (user) {
      el('auth-screen').classList.add('hidden');
      el('app-shell').classList.remove('hidden');
      el('user-badge').textContent = user.email || user.displayName || 'Signed In';
      el('user-badge').classList.remove('hidden');
      el('btn-signout').classList.remove('hidden');
      try {
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    } else {
      el('app-shell').classList.add('hidden');
      el('auth-screen').classList.remove('hidden');
      el('user-badge').classList.add('hidden');
      el('btn-signout').classList.add('hidden');
    }
  });
}

bootstrap().catch((err) => showToast(err.message, true));
