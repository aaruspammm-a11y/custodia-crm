import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Opens or initializes a SQLite database at the given path (or ':memory:').
 * Creates schema tables and seeds sample business customer data if empty.
 */
export function createDatabase(
  dbPath = process.env.VERCEL
    ? '/tmp/customers.db'
    : path.join(process.cwd(), 'data', 'customers.db'),
  { seed = true } = {}
) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT DEFAULT '',
      company TEXT DEFAULT '',
      job_title TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'lead' CHECK (status IN ('lead', 'active', 'at_risk', 'churned', 'vip')),
      tier TEXT NOT NULL DEFAULT 'starter' CHECK (tier IN ('starter', 'growth', 'enterprise')),
      lifetime_value REAL NOT NULL DEFAULT 0,
      country TEXT DEFAULT '',
      consent_marketing INTEGER NOT NULL DEFAULT 0,
      consent_analytics INTEGER NOT NULL DEFAULT 1,
      tags TEXT NOT NULL DEFAULT '[]',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
    CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
    CREATE INDEX IF NOT EXISTS idx_customers_tier ON customers(tier);

    CREATE TABLE IF NOT EXISTS interactions (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('call', 'email', 'meeting', 'support', 'purchase', 'note')),
      summary TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      occurred_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_interactions_customer ON interactions(customer_id);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  if (seed) {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM customers').get();
    if (countRow.count === 0) {
      seedSampleData(db);
    }
  }

  return db;
}

function seedSampleData(db) {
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
      consent_marketing: 1,
      consent_analytics: 1,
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
      consent_marketing: 1,
      consent_analytics: 1,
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
      consent_marketing: 0,
      consent_analytics: 1,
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
      consent_marketing: 1,
      consent_analytics: 1,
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
      consent_marketing: 1,
      consent_analytics: 1,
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
      consent_marketing: 0,
      consent_analytics: 1,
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
      consent_marketing: 0,
      consent_analytics: 0,
      tags: ['design', 'paused'],
      notes: 'Paused subscription after seasonal campaign ended.',
      created_at: daysAgo(180),
      updated_at: daysAgo(30),
    },
  ];

  const insertCustomer = db.prepare(`
    INSERT INTO customers (
      id, full_name, email, phone, company, job_title, status, tier,
      lifetime_value, country, consent_marketing, consent_analytics, tags, notes,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertInteraction = db.prepare(`
    INSERT INTO interactions (id, customer_id, type, summary, amount, occurred_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertAudit = db.prepare(`
    INSERT INTO audit_logs (action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    for (const c of sampleCustomers) {
      insertCustomer.run(
        c.id, c.full_name, c.email, c.phone, c.company, c.job_title,
        c.status, c.tier, c.lifetime_value, c.country,
        c.consent_marketing, c.consent_analytics, JSON.stringify(c.tags),
        c.notes, c.created_at, c.updated_at
      );
    }

    insertInteraction.run(randomUUID(), sampleCustomers[0].id, 'purchase', 'Annual Enterprise License Renewal', 42500, daysAgo(15));
    insertInteraction.run(randomUUID(), sampleCustomers[0].id, 'meeting', 'Quarterly Business Review with Engineering VP', 0, daysAgo(2));
    insertInteraction.run(randomUUID(), sampleCustomers[1].id, 'call', 'Discussed seat expansion for Q1', 0, daysAgo(5));
    insertInteraction.run(randomUUID(), sampleCustomers[2].id, 'email', 'Delivered GDPR DPA & SOC2 Type II report', 0, daysAgo(1));
    insertInteraction.run(randomUUID(), sampleCustomers[3].id, 'support', 'Escalated CSV import performance ticket #4082', 0, daysAgo(3));
    insertInteraction.run(randomUUID(), sampleCustomers[4].id, 'meeting', 'Inbound discovery & product demo', 0, daysAgo(1));

    insertAudit.run('CREATE', 'system', 'seed', `Initialized database with ${sampleCustomers.length} sample business customers`, now.toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
