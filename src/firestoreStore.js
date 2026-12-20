import { getGoogleAccessToken, loadServiceAccount } from './firebaseAuth.js';
import { getSeedData } from './db.js';

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(fv) {
  if (!fv || 'nullValue' in fv) return null;
  if ('booleanValue' in fv) return fv.booleanValue;
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('stringValue' in fv) return fv.stringValue;
  if ('timestampValue' in fv) return fv.timestampValue;
  if ('arrayValue' in fv) return (fv.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in fv) {
    const obj = {};
    for (const [k, v] of Object.entries(fv.mapValue.fields || {})) {
      obj[k] = fromFirestoreValue(v);
    }
    return obj;
  }
  return null;
}

function docToObject(doc) {
  const obj = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    obj[k] = fromFirestoreValue(v);
  }
  return obj;
}

function objectToFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export class FirestoreDatabase {
  constructor() {
    const sa = loadServiceAccount();
    this.projectId = sa.project_id;
    this.baseUrl = `https://firestore.googleapis.com/v1/projects/${this.projectId}/databases/(default)/documents`;
    this.initialized = false;
  }

  async headers() {
    const token = await getGoogleAccessToken();
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  async listCollection(collection) {
    const h = await this.headers();
    const docs = [];
    let pageToken = '';
    do {
      const url = `${this.baseUrl}/${collection}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await fetch(url, { headers: h });
      if (!res.ok) {
        throw new Error(`Firestore list ${collection} failed (${res.status}): ${await res.text()}`);
      }
      const data = await res.json();
      if (Array.isArray(data.documents)) {
        for (const d of data.documents) {
          docs.push(docToObject(d));
        }
      }
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return docs;
  }

  async putDoc(collection, docId, data) {
    const h = await this.headers();
    const res = await fetch(`${this.baseUrl}/${collection}/${encodeURIComponent(docId)}`, {
      method: 'PATCH',
      headers: h,
      body: JSON.stringify({ fields: objectToFields(data) }),
    });
    if (!res.ok) {
      throw new Error(`Firestore put ${collection}/${docId} failed (${res.status}): ${await res.text()}`);
    }
    return docToObject(await res.json());
  }

  async deleteDoc(collection, docId) {
    const h = await this.headers();
    const res = await fetch(`${this.baseUrl}/${collection}/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
      headers: h,
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Firestore delete ${collection}/${docId} failed (${res.status}): ${await res.text()}`);
    }
  }

  async ensureSeeded() {
    if (this.initialized) return;
    const existing = await this.listCollection('customers');
    if (existing.length === 0) {
      const seed = getSeedData();
      await Promise.all([
        ...seed.customers.map((c) => this.putDoc('customers', c.id, c)),
        ...seed.interactions.map((i) => this.putDoc('interactions', i.id, i)),
        ...seed.audit_logs.map((a) => this.putDoc('audit_logs', String(a.id), a)),
      ]);
    }
    this.initialized = true;
  }
}
