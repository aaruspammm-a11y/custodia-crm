import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Opens or initializes a JSON-persisted data store at the given path (or ':memory:').
 * Seeds sample business customer data if empty.
 */
export function createDatabase(
  dbPath = process.env.VERCEL
    ? '/tmp/customers.json'
    : path.join(process.cwd(), 'data', 'customers.json'),
  { seed = true } = {}
) {
  let state = {
    customers: [],
    interactions: [],
    audit_logs: [],
    nextAuditId: 1,
  };

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    if (fs.existsSync(dbPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
        state = {
          customers: Array.isArray(raw.customers) ? raw.customers : [],
          interactions: Array.isArray(raw.interactions) ? raw.interactions : [],
          audit_logs: Array.isArray(raw.audit_logs) ? raw.audit_logs : [],
          nextAuditId: Number(raw.nextAuditId) || 1,
        };
      } catch {
        // Reinitialize if corrupted
      }
    }
  }

  const persist = () => {
    if (dbPath === ':memory:') return;
    fs.writeFileSync(dbPath, JSON.stringify(state, null, 2), 'utf8');
  };

  if (seed && state.customers.length === 0) {
    seedSampleData(state);
    persist();
  }

  return {
    state,
    persist,
    close() {},
  };
}

export function getSeedData() {
  const state = {
    customers: [],
    interactions: [],
    audit_logs: [],
    nextAuditId: 1,
  };
  seedSampleData(state);
  return state;
}

function seedSampleData(state) {
  const now = new Date();
  const daysAgo = (d) => new Date(now.getTime() - d * 86400_000).toISOString();

  const sampleCustomers = [
    {
      id: randomUUID(),
      full_name: 'Elena Rostova',
      email: 'elena.rostova@nordiccloud.io',
      phone: '+46 70 123 4567',
      company: 'NordicCloud AB',
      job_title: 'VP of Engineering',
      status: 'vip',
      tier: 'enterprise',
      lifetime_value: 84500,
      country: 'Sweden',
      consent_marketing: true,
      consent_analytics: true,
      tags: ['cloud', 'annual-contract', 'q4-renewal'],
      notes: 'Primary technical sponsor. Interested in SSO & SOC2 audit export features.',
      created_at: daysAgo(120),
      updated_at: daysAgo(2),
    },
    {
      id: randomUUID(),
      full_name: 'Marcus Vance',
      email: 'mvance@apexlogistics.com',
      phone: '+1 415 890 2311',
      company: 'Apex Logistics',
      job_title: 'Head of Operations',
      status: 'active',
      tier: 'growth',
      lifetime_value: 28400,
      country: 'United States',
      consent_marketing: true,
      consent_analytics: true,
      tags: ['logistics', 'multi-seat'],
      notes: 'Expanding from 15 to 40 seats next quarter.',
      created_at: daysAgo(90),
      updated_at: daysAgo(5),
    },
    {
      id: randomUUID(),
      full_name: 'Priya Nair',
      email: 'priya@finpulse.co.uk',
      phone: '+44 20 7946 0821',
      company: 'FinPulse Ltd',
      job_title: 'Chief Compliance Officer',
      status: 'vip',
      tier: 'enterprise',
      lifetime_value: 112000,
      country: 'United Kingdom',
      consent_marketing: false,
      consent_analytics: true,
      tags: ['fintech', 'gdpr-strict', 'enterprise'],
      notes: 'Requires strict GDPR consent tracking. Do not enroll in promotional drips.',
      created_at: daysAgo(210),
      updated_at: daysAgo(1),
    },
    {
      id: randomUUID(),
      full_name: 'Lucas Meyer',
      email: 'l.meyer@rheinwerk.de',
      phone: '+49 30 555 0194',
      company: 'RheinWerk GmbH',
      job_title: 'IT Procurement Lead',
      status: 'at_risk',
      tier: 'growth',
      lifetime_value: 19200,
      country: 'Germany',
      consent_marketing: true,
      consent_analytics: true,
      tags: ['manufacturing', 'renewal-risk'],
      notes: 'Opened two high-priority support tickets regarding CSV bulk import latency.',
      created_at: daysAgo(75),
      updated_at: daysAgo(3),
    },
    {
      id: randomUUID(),
      full_name: 'Sofia Alvarez',
      email: 'sofia@brightretail.es',
      phone: '+34 91 123 9876',
      company: 'BrightRetail SL',
      job_title: 'Founder & CEO',
      status: 'lead',
      tier: 'starter',
      lifetime_value: 0,
      country: 'Spain',
      consent_marketing: true,
      consent_analytics: true,
      tags: ['retail', 'inbound-demo'],
      notes: 'Requested product walkthrough for 10-person sales team.',
      created_at: daysAgo(10),
      updated_at: daysAgo(1),
    },
    {
      id: randomUUID(),
      full_name: 'Kenji Takahashi',
      email: 'ktakahashi@soramedia.jp',
      phone: '+81 3 5555 0142',
      company: 'Sora Media KK',
      job_title: 'Director of Analytics',
      status: 'active',
      tier: 'growth',
      lifetime_value: 34800,
      country: 'Japan',
      consent_marketing: false,
      consent_analytics: true,
      tags: ['media', 'api-user'],
      notes: 'Uses REST API daily for automated customer sync.',
      created_at: daysAgo(60),
      updated_at: daysAgo(4),
    },
    {
      id: randomUUID(),
      full_name: 'Claire Dubois',
      email: 'claire@atelier-lumiere.fr',
      phone: '+33 1 42 68 55 00',
      company: 'Atelier Lumière',
      job_title: 'Marketing Director',
      status: 'churned',
      tier: 'starter',
      lifetime_value: 4200,
      country: 'France',
      consent_marketing: false,
      consent_analytics: false,
      tags: ['design', 'paused'],
      notes: 'Paused subscription after seasonal campaign ended.',
      created_at: daysAgo(180),
      updated_at: daysAgo(30),
    },
  ];

  state.customers.push(...sampleCustomers);

  state.interactions.push(
    { id: randomUUID(), customer_id: sampleCustomers[0].id, type: 'purchase', summary: 'Annual Enterprise License Renewal', amount: 42500, occurred_at: daysAgo(15) },
    { id: randomUUID(), customer_id: sampleCustomers[0].id, type: 'meeting', summary: 'Quarterly Business Review with Engineering VP', amount: 0, occurred_at: daysAgo(2) },
    { id: randomUUID(), customer_id: sampleCustomers[1].id, type: 'call', summary: 'Discussed seat expansion for Q1', amount: 0, occurred_at: daysAgo(5) },
    { id: randomUUID(), customer_id: sampleCustomers[2].id, type: 'email', summary: 'Delivered GDPR DPA & SOC2 Type II report', amount: 0, occurred_at: daysAgo(1) },
    { id: randomUUID(), customer_id: sampleCustomers[3].id, type: 'support', summary: 'Escalated CSV import performance ticket #4082', amount: 0, occurred_at: daysAgo(3) },
    { id: randomUUID(), customer_id: sampleCustomers[4].id, type: 'meeting', summary: 'Inbound discovery & product demo', amount: 0, occurred_at: daysAgo(1) }
  );

  state.audit_logs.push({
    id: state.nextAuditId++,
    action: 'CREATE',
    entity_type: 'system',
    entity_id: 'seed',
    details: `Initialized database with ${sampleCustomers.length} sample business customers`,
    created_at: now.toISOString(),
  });
}
