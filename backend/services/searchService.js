'use strict';

const { supabaseAdmin } = require('../config/supabase');

// =============================================================================
// CONSTANTS  — kept in sync with the CHECK constraints in schema.sql
// =============================================================================

const VALID_VOICE_TYPES = ['SATB', 'SSA', 'TTB', 'SSAA', 'Unison', 'Other'];
const VALID_GENRES      = ['Gospel', 'Classical', 'Contemporary', 'Hymn', 'Afrobeats', 'Other'];
const VALID_OCCASIONS   = ['Christmas', 'Easter', 'General', 'Funeral', 'Wedding', 'Other'];
const VALID_SORTS       = ['newest', 'most_downloaded', 'relevance'];

const MAX_LIMIT         = 20;

// Columns returned by the query builder path (search_vector excluded)
const SCRIPT_SELECT = `
  id, user_id, title, description, composer, arranger,
  voice_type, genre, occasion, language,
  file_url, file_type, file_size_bytes,
  downloads, is_published, created_at, updated_at,
  profiles!user_id ( username, avatar_url, full_name )
`.trim();

// =============================================================================
// searchScripts
// =============================================================================
// Unified entry point for browsing + full-text search.
//
// Strategy:
//   • relevance sort + search query → Supabase RPC (search_scripts),
//     which uses ts_rank for accurate relevance ordering.
//   • all other cases → query builder, which supports exact count for
//     pagination metadata and flexible ordering.
//
// @param {object} params
//   @param {string}  params.query      - free-text search term (can be empty)
//   @param {object}  params.filters    - { voice_type, genre, occasion, language }
//   @param {string}  params.sort       - 'newest' | 'most_downloaded' | 'relevance'
//   @param {number}  params.page       - 1-based page number
//   @param {number}  params.limit      - results per page (capped at MAX_LIMIT)
//
// @returns {Promise<{ scripts, total, page, limit, pages }>}
// =============================================================================
async function searchScripts({ query = '', filters = {}, sort = 'newest', page = 1, limit = 10 } = {}) {
  // ── Sanitize / clamp inputs ─────────────────────────────────────────────────
  const safeLimit  = Math.min(Math.max(parseInt(limit, 10) || 10, 1), MAX_LIMIT);
  const safePage   = Math.max(parseInt(page,  10) || 1,  1);
  const offset     = (safePage - 1) * safeLimit;
  const safeSort   = VALID_SORTS.includes(sort) ? sort : 'newest';

  // Validate enum filters against known values to prevent injection
  const safeFilters = {
    voice_type: VALID_VOICE_TYPES.includes(filters.voice_type) ? filters.voice_type : null,
    genre:      VALID_GENRES.includes(filters.genre)           ? filters.genre      : null,
    occasion:   VALID_OCCASIONS.includes(filters.occasion)     ? filters.occasion   : null,
    // Language is free-text but capped in length and escaped by the query builder
    language:   typeof filters.language === 'string' && filters.language.trim()
                  ? filters.language.trim().slice(0, 50)
                  : null,
  };

  const hasSearch = typeof query === 'string' && query.trim().length > 0;

  // ── Branch A: relevance sort with a search query → RPC path ────────────────
  // The search_scripts() function (defined in schema.sql) returns ts_rank-ordered
  // results. We cannot get ts_rank via the query builder without raw SQL.
  if (hasSearch && safeSort === 'relevance') {
    const { data, error } = await supabaseAdmin.rpc('search_scripts', {
      query:        query.trim(),
      p_genre:      safeFilters.genre,
      p_voice_type: safeFilters.voice_type,
      p_occasion:   safeFilters.occasion,
      p_limit:      safeLimit,
      p_offset:     offset,
    });

    if (error) throw new Error(`[searchService] RPC error: ${error.message}`);

    // RPC doesn't return a total count — callers should handle null gracefully
    return {
      scripts: data || [],
      total:   null,
      page:    safePage,
      limit:   safeLimit,
      pages:   null,
    };
  }

  // ── Branch B: query builder (filter-only, or search + non-relevance sort) ──
  let dbQuery = supabaseAdmin
    .from('scripts')
    .select(SCRIPT_SELECT, { count: 'exact' })
    .eq('is_published', true);

  // Full-text search — uses the GIN index on search_vector
  if (hasSearch) {
    dbQuery = dbQuery.textSearch('search_vector', query.trim(), {
      type: 'plain',    // safer than 'websearch' for user-facing input
      config: 'english',
    });
  }

  // Enum filters — values already validated against allowlist above
  if (safeFilters.voice_type) dbQuery = dbQuery.eq('voice_type', safeFilters.voice_type);
  if (safeFilters.genre)      dbQuery = dbQuery.eq('genre',      safeFilters.genre);
  if (safeFilters.occasion)   dbQuery = dbQuery.eq('occasion',   safeFilters.occasion);

  // Language: case-insensitive match
  if (safeFilters.language) {
    dbQuery = dbQuery.ilike('language', safeFilters.language);
  }

  // Sort order
  switch (safeSort) {
    case 'most_downloaded':
      dbQuery = dbQuery.order('downloads',  { ascending: false });
      break;
    default: // 'newest' (and 'relevance' without a query — meaningless without FTS score)
      dbQuery = dbQuery.order('created_at', { ascending: false });
  }

  // Pagination
  dbQuery = dbQuery.range(offset, offset + safeLimit - 1);

  const { data, error, count } = await dbQuery;

  if (error) throw new Error(`[searchService] Query error: ${error.message}`);

  return {
    scripts: data || [],
    total:   count  ?? 0,
    page:    safePage,
    limit:   safeLimit,
    pages:   count != null ? Math.ceil(count / safeLimit) : null,
  };
}

module.exports = { searchScripts };
