'use strict';

const { DB_PROVIDER } = require('../config');
const supabase = require('./supabase');

const useSupabase = DB_PROVIDER === 'supabase' && supabase.isConfigured();
if (DB_PROVIDER === 'supabase' && !supabase.isConfigured()) {
  console.warn('[FLUX DB] DB_PROVIDER=supabase défini mais clés Supabase absentes — bascule automatique sur SQLite local.');
}

const repo = useSupabase ? require('./supabase-repo') : require('./sqlite-repo');

module.exports = repo;
