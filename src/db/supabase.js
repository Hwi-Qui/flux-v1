'use strict';

const { SUPABASE } = require('../config');

/**
 * Client REST Supabase (PostgREST + RPC) prêt pour la bascule en production.
 * Utilise le Service Role Key côté serveur (jamais exposé au navigateur).
 */
class SupabaseAdapter {
  constructor(url = SUPABASE.url, serviceKey = SUPABASE.serviceRoleKey) {
    this.url = url;
    this.serviceKey = serviceKey;
  }

  isConfigured() {
    return Boolean(this.url && this.serviceKey);
  }

  async request(restPath, options = {}) {
    if (!this.isConfigured()) {
      throw new Error('Supabase non configuré (SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant).');
    }
    const target = `${this.url}/rest/v1/${restPath.replace(/^\/+/, '')}`;
    const res = await fetch(target, {
      method: options.method || 'GET',
      headers: {
        apikey: this.serviceKey,
        Authorization: `Bearer ${this.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: options.prefer || 'return=representation',
        ...(options.headers || {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = (data && (data.message || data.error || data.hint)) || `HTTP ${res.status}`;
      throw new Error(`Supabase error: ${msg}`);
    }
    return data;
  }

  async ping() {
    if (!this.isConfigured()) {
      return { configured: false, ok: false, message: 'Variables SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY vides dans .env' };
    }
    try {
      await this.request('config?select=key&limit=1');
      return { configured: true, ok: true, message: 'Connexion Supabase REST opérationnelle' };
    } catch (err) {
      return { configured: true, ok: false, message: err.message };
    }
  }

  async select(table, query = '') {
    return this.request(`${table}${query ? '?' + query : ''}`);
  }

  async insert(table, rows) {
    return this.request(table, { method: 'POST', body: rows });
  }

  async update(table, matchQuery, patch) {
    return this.request(`${table}?${matchQuery}`, { method: 'PATCH', body: patch });
  }

  async rpc(fnName, params = {}) {
    return this.request(`rpc/${fnName}`, { method: 'POST', body: params });
  }
}

module.exports = new SupabaseAdapter();
