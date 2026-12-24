/**
 * Data persistence & real-time repository.
 *
 * Supports two modes automatically:
 * 1. Local Prototype Mode (default when js/supabase-config.js url/anonKey are empty):
 *    Saves state in browser localStorage and syncs across tabs in the same browser.
 * 2. Supabase Production Mode (when url + anonKey are configured):
 *    Uses Supabase Auth for manager/staff protection, Row Level Security (RLS),
 *    server-side SECURITY DEFINER RPCs for customer QR check-in, and Supabase
 *    Realtime (postgres_changes) so the manager dashboard updates live.
 */
(function (global) {
  'use strict';

  const CueClub = (global.CueClub = global.CueClub || {});
  const { CLUB, PRICING, createSeedState } = CueClub.Config;
  const { calculateBill, validatePlayerName } = CueClub.Pricing;
  const SupaCfg = CueClub.SupabaseConfig || {};

  const PLAYER_TOKENS_KEY = 'cueclub_player_tokens_v1';
  const ACTIVE_CLUB_KEY = 'cueclub_active_club_v1';
  const PENDING_REG_KEY = 'cueclub_pending_reg_v1';

  const supabaseEnabled = Boolean(
    SupaCfg.url &&
      SupaCfg.anonKey &&
      !String(SupaCfg.url).includes('YOUR_PROJECT') &&
      !String(SupaCfg.anonKey).includes('YOUR_ANON_KEY') &&
      global.supabase &&
      typeof global.supabase.createClient === 'function'
  );

  const sb = supabaseEnabled ? global.supabase.createClient(SupaCfg.url, SupaCfg.anonKey) : null;

  let memoryState = null;
  let storageAvailable = true;
  let lastWarning = null;
  const listeners = new Set();

  // Supabase-specific state
  const supaState = {
    club: null,
    customerClub: null,
    clubs: [], // [{ role, club }]
    realtimeChannel: null,
    realtimeStatus: 'disconnected', // disconnected | connecting | connected | error
    loading: false,
    auth: {
      loading: supabaseEnabled,
      user: null,
      isStaff: false,
      role: null,
      error: null,
    },
    otherAvailableTables: [],
  };

  /* ----------------------------------------------------------------------
     Shared Helpers
     ---------------------------------------------------------------------- */
  function generateId(prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
  }

  function isValidStateShape(data) {
    return (
      data &&
      typeof data === 'object' &&
      Array.isArray(data.tables) &&
      data.tables.length > 0 &&
      data.activeSessions &&
      typeof data.activeSessions === 'object' &&
      Array.isArray(data.history)
    );
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function notify() {
    const snapshot = getState();
    listeners.forEach((fn) => {
      try {
        fn(snapshot);
      } catch (err) {
        console.error('Store listener error:', err);
      }
    });
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /* ----------------------------------------------------------------------
     Player Control Token Storage (for Customer QR sessions in Supabase)
     ---------------------------------------------------------------------- */
  function readPlayerTokens() {
    try {
      const raw = global.localStorage.getItem(PLAYER_TOKENS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function savePlayerToken(sessionId, token) {
    if (!sessionId || !token) return;
    try {
      const map = readPlayerTokens();
      map[String(sessionId)] = token;
      global.localStorage.setItem(PLAYER_TOKENS_KEY, JSON.stringify(map));
    } catch {
      // Ignore storage errors
    }
  }

  function getPlayerToken(sessionId) {
    if (!sessionId) return null;
    const map = readPlayerTokens();
    return map[String(sessionId)] || null;
  }

  function removePlayerToken(sessionId) {
    if (!sessionId) return;
    try {
      const map = readPlayerTokens();
      delete map[String(sessionId)];
      global.localStorage.setItem(PLAYER_TOKENS_KEY, JSON.stringify(map));
    } catch {
      // Ignore
    }
  }

  function hasCustomerToken(sessionId) {
    if (!supabaseEnabled) return true;
    return Boolean(getPlayerToken(sessionId));
  }

  /* ----------------------------------------------------------------------
     LocalStorage Mode Helpers
     ---------------------------------------------------------------------- */
  function readRawStorage() {
    try {
      const raw = global.localStorage.getItem(CLUB.storageKey);
      storageAvailable = true;
      return raw;
    } catch {
      storageAvailable = false;
      lastWarning =
        'Browser storage is unavailable (private mode or blocked). Data will only stay in memory for this visit.';
      return null;
    }
  }

  function writeRawStorage(state) {
    state.updatedAt = Date.now();
    try {
      global.localStorage.setItem(CLUB.storageKey, JSON.stringify(state));
      storageAvailable = true;
      return { ok: true };
    } catch (err) {
      storageAvailable = false;
      const msg =
        err && err.name === 'QuotaExceededError'
          ? 'Browser storage is full. Consider clearing older session history.'
          : 'Could not save to browser storage. Changes may be lost after refresh.';
      lastWarning = msg;
      return { ok: false, error: msg };
    }
  }

  function loadInitialLocalState() {
    const raw = readRawStorage();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (isValidStateShape(parsed)) {
          memoryState = parsed;
          return memoryState;
        }
        lastWarning = 'Saved data was corrupted and has been reset to sample tables.';
      } catch {
        lastWarning = 'Saved data could not be read and has been reset to sample tables.';
      }
    }

    memoryState = createSeedState();
    writeRawStorage(memoryState);
    return memoryState;
  }

  function refreshFromDisk(silent) {
    if (supabaseEnabled) return;
    const prevSerialized = memoryState ? JSON.stringify(memoryState) : null;
    const raw = readRawStorage();
    if (!raw || raw === prevSerialized) return;
    try {
      const parsed = JSON.parse(raw);
      if (isValidStateShape(parsed)) {
        memoryState = parsed;
        if (!silent) notify();
      }
    } catch {
      // Ignore malformed external updates
    }
  }

  if (!supabaseEnabled) {
    global.addEventListener('storage', (event) => {
      if (event.key === CLUB.storageKey) {
        refreshFromDisk(false);
      }
    });
  }

  /* ----------------------------------------------------------------------
     Supabase Mapping Helpers
     ---------------------------------------------------------------------- */
  function mapDbTable(row) {
    return {
      uuid: row.id,
      id: Number(row.table_number),
      label: row.label,
      type: row.table_type,
      size: row.size || '',
    };
  }

  function mapDbSession(row, tableNumber) {
    const startedAt = row.started_at ? new Date(row.started_at).getTime() : Date.now();
    const endedAt = row.ended_at ? new Date(row.ended_at).getTime() : null;
    return {
      id: row.id,
      tableId: Number(tableNumber),
      playerName: row.player_name,
      startedAt,
      endedAt,
      bookedMinutes: Number(row.booked_minutes) || PRICING.baseMinutes,
      extensions: Array.isArray(row.extensions) ? row.extensions : [],
      startedBy: row.started_by || 'customer',
      endedBy: row.ended_by || null,
      durationMs: row.duration_ms != null ? Number(row.duration_ms) : null,
      baseAmount: row.base_amount != null ? Number(row.base_amount) : PRICING.basePrice,
      extraBlocks: row.extra_blocks != null ? Number(row.extra_blocks) : 0,
      extraAmount: row.extra_amount != null ? Number(row.extra_amount) : 0,
      finalBill: row.final_bill != null ? Number(row.final_bill) : null,
    };
  }

  function mapRpcSession(s) {
    if (!s) return null;
    return {
      id: s.id,
      tableId: Number(s.table_id),
      playerName: s.player_name,
      startedAt: new Date(s.started_at).getTime(),
      endedAt: s.ended_at ? new Date(s.ended_at).getTime() : null,
      bookedMinutes: Number(s.booked_minutes) || PRICING.baseMinutes,
      extensions: Array.isArray(s.extensions) ? s.extensions : [],
      startedBy: s.started_by || 'customer',
      endedBy: s.ended_by || null,
      durationMs: s.duration_ms != null ? Number(s.duration_ms) : null,
      baseAmount: s.base_amount != null ? Number(s.base_amount) : PRICING.basePrice,
      extraBlocks: s.extra_blocks != null ? Number(s.extra_blocks) : 0,
      extraAmount: s.extra_amount != null ? Number(s.extra_amount) : 0,
      finalBill: s.final_bill != null ? Number(s.final_bill) : null,
    };
  }

  function ensureEmptySupabaseShell() {
    if (!memoryState) {
      memoryState = {
        version: 2,
        tables: [],
        activeSessions: {},
        history: [],
        updatedAt: Date.now(),
      };
    }
    return memoryState;
  }

  /* ----------------------------------------------------------------------
     Supabase Auth & Staff Verification
     ---------------------------------------------------------------------- */
  async function verifyStaffMembership(user) {
    if (!sb || !user) {
      supaState.clubs = [];
      supaState.club = null;
      supaState.auth = { loading: false, user: null, isStaff: false, role: null, error: null };
      return supaState.auth;
    }

    try {
      const { data: staffRows, error: staffErr } = await sb
        .from('club_staff')
        .select('role, club:clubs(*)')
        .eq('user_id', user.id);

      if (staffErr) {
        supaState.clubs = [];
        supaState.club = null;
        supaState.auth = {
          loading: false,
          user,
          isStaff: false,
          role: null,
          error: staffErr.message,
        };
        return supaState.auth;
      }

      let validEntries = (staffRows || []).filter((r) => r && r.club && r.club.id);

      // If user just confirmed their email after registering, finish creating their club
      if (validEntries.length === 0) {
        let pending = null;
        try {
          const rawPending = global.localStorage.getItem(PENDING_REG_KEY);
          pending = rawPending ? JSON.parse(rawPending) : null;
        } catch {}
        if (pending && pending.email && user.email && pending.email.toLowerCase() === user.email.toLowerCase()) {
          const { data: regRes } = await sb.rpc('register_club_owner', {
            p_club_name: pending.clubName,
            p_snooker_count: Number(pending.snookerCount),
            p_pool_count: Number(pending.poolCount),
          });
          if (regRes && regRes.ok) {
            try {
              global.localStorage.removeItem(PENDING_REG_KEY);
              if (regRes.club && regRes.club.slug) {
                global.localStorage.setItem(ACTIVE_CLUB_KEY, regRes.club.slug);
              }
            } catch {}
            const { data: refreshed } = await sb
              .from('club_staff')
              .select('role, club:clubs(*)')
              .eq('user_id', user.id);
            validEntries = (refreshed || []).filter((r) => r && r.club && r.club.id);
          }
        }
      }

      if (validEntries.length === 0) {
        supaState.clubs = [];
        supaState.club = null;
        supaState.auth = {
          loading: false,
          user,
          isStaff: false,
          role: null,
          error: 'Your account is signed in, but not listed in club_staff for any club.',
        };
        return supaState.auth;
      }

      supaState.clubs = validEntries;

      let savedSlug = null;
      try {
        savedSlug = global.localStorage.getItem(ACTIVE_CLUB_KEY);
      } catch {}

      const preferred =
        validEntries.find((e) => savedSlug && e.club.slug === savedSlug) ||
        validEntries.find((e) => e.club.slug === (SupaCfg.clubSlug || 'slate-and-brass')) ||
        validEntries[0];

      supaState.club = preferred.club;
      supaState.auth = {
        loading: false,
        user,
        isStaff: true,
        role: preferred.role,
        error: null,
      };
      return supaState.auth;
    } catch (err) {
      supaState.clubs = [];
      supaState.club = null;
      supaState.auth = {
        loading: false,
        user,
        isStaff: false,
        role: null,
        error: err && err.message ? err.message : 'Failed to verify staff permissions.',
      };
      return supaState.auth;
    }
  }

  async function initSupabaseAuth() {
    if (!sb) return;
    try {
      const { data } = await sb.auth.getSession();
      const user = data && data.session ? data.session.user : null;
      await verifyStaffMembership(user);
      if (supaState.auth.isStaff) {
        await loadStaffDashboard();
      } else {
        notify();
      }

      sb.auth.onAuthStateChange(async (_event, session) => {
        const nextUser = session ? session.user : null;
        const prevUid = supaState.auth.user ? supaState.auth.user.id : null;
        const nextUid = nextUser ? nextUser.id : null;
        if (prevUid === nextUid && supaState.auth.isStaff === Boolean(nextUser)) {
          return;
        }
        await verifyStaffMembership(nextUser);
        if (supaState.auth.isStaff) {
          await loadStaffDashboard();
        } else {
          unsubscribeRealtime();
          notify();
        }
      });
    } catch (err) {
      supaState.auth = {
        loading: false,
        user: null,
        isStaff: false,
        role: null,
        error: err && err.message ? err.message : 'Could not initialize Supabase Auth.',
      };
      notify();
    }
  }

  async function signIn(email, password) {
    if (!sb) return { ok: false, error: 'Supabase is not configured.' };
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password) {
      return { ok: false, error: 'Please enter both email and password.' };
    }

    const { data, error } = await sb.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (error) {
      return { ok: false, error: error.message || 'Invalid email or password.' };
    }

    const authResult = await verifyStaffMembership(data.user);
    if (!authResult.isStaff) {
      notify();
      return { ok: false, error: authResult.error || 'Account is not authorized as club staff.' };
    }

    await loadStaffDashboard();
    return { ok: true };
  }

  async function registerClubOwner({ email, password, clubName, snookerCount, poolCount }) {
    if (!sb) return { ok: false, error: 'Supabase is not configured.' };

    const cleanEmail = String(email || '').trim();
    const cleanClub = String(clubName || '').trim().replace(/\s+/g, ' ');
    const snooker = Math.max(0, Math.min(30, parseInt(snookerCount, 10) || 0));
    const pool = Math.max(0, Math.min(30, parseInt(poolCount, 10) || 0));

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (!password || password.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters.' };
    }
    if (cleanClub.length < 2 || cleanClub.length > 60) {
      return { ok: false, error: 'Club or room name must be 2 to 60 characters.' };
    }
    if (snooker + pool < 1) {
      return { ok: false, error: 'Please include at least 1 snooker or pool table.' };
    }

    const { data, error } = await sb.auth.signUp({
      email: cleanEmail,
      password,
    });

    if (error) {
      return { ok: false, error: error.message || 'Could not register account.' };
    }

    // If Supabase requires email confirmation, save pending club details for first login
    if (!data || !data.session) {
      try {
        global.localStorage.setItem(
          PENDING_REG_KEY,
          JSON.stringify({ email: cleanEmail, clubName: cleanClub, snookerCount: snooker, poolCount: pool })
        );
      } catch {}
      return { ok: true, needsEmailConfirmation: true, email: cleanEmail };
    }

    // Session is immediately active -> create club, owner role, and tables right now
    const { data: regData, error: regErr } = await sb.rpc('register_club_owner', {
      p_club_name: cleanClub,
      p_snooker_count: snooker,
      p_pool_count: pool,
    });

    if (regErr) {
      return { ok: false, error: regErr.message || 'Account created, but failed to create club.' };
    }
    if (!regData || !regData.ok) {
      return regData || { ok: false, error: 'Could not create club in database.' };
    }

    try {
      global.localStorage.removeItem(PENDING_REG_KEY);
      if (regData.club && regData.club.slug) {
        global.localStorage.setItem(ACTIVE_CLUB_KEY, regData.club.slug);
      }
    } catch {}

    await verifyStaffMembership(data.user);
    await loadStaffDashboard();
    return { ok: true, needsEmailConfirmation: false, club: regData.club };
  }

  async function signOut() {
    if (!sb) return { ok: true };
    unsubscribeRealtime();
    await sb.auth.signOut();
    supaState.auth = { loading: false, user: null, isStaff: false, role: null, error: null };
    memoryState = {
      version: 2,
      tables: [],
      activeSessions: {},
      history: [],
      updatedAt: Date.now(),
    };
    notify();
    return { ok: true };
  }

  /* ----------------------------------------------------------------------
     Supabase Data Loaders & Realtime
     ---------------------------------------------------------------------- */
  function unsubscribeRealtime() {
    if (sb && supaState.realtimeChannel) {
      sb.removeChannel(supaState.realtimeChannel);
      supaState.realtimeChannel = null;
      supaState.realtimeStatus = 'disconnected';
    }
  }

  function ensureRealtimeSubscription(clubId) {
    if (!sb || !clubId || supaState.realtimeChannel) return;

    supaState.realtimeStatus = 'connecting';
    const channel = sb
      .channel(`club-live-${clubId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sessions', filter: `club_id=eq.${clubId}` },
        () => {
          loadStaffDashboard({ silent: true });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tables', filter: `club_id=eq.${clubId}` },
        () => {
          loadStaffDashboard({ silent: true });
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          supaState.realtimeStatus = 'connected';
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          supaState.realtimeStatus = 'error';
        } else if (status === 'CLOSED') {
          supaState.realtimeStatus = 'disconnected';
        }
        notify();
      });

    supaState.realtimeChannel = channel;
  }

  async function loadStaffDashboard(options) {
    if (!supabaseEnabled || !sb) return { ok: true };
    if (!supaState.auth.isStaff) return { ok: false, error: 'Not signed in as staff.' };

    const silent = options && options.silent;
    if (!silent) {
      supaState.loading = true;
      notify();
    }

    try {
      let club = supaState.club;
      if (!club) {
        const { data: clubRow, error: clubErr } = await sb
          .from('clubs')
          .select('*')
          .eq('slug', SupaCfg.clubSlug || 'slate-and-brass')
          .single();
        if (clubErr) throw clubErr;
        club = clubRow;
        supaState.club = club;
      }

      const [tablesRes, sessionsRes] = await Promise.all([
        sb
          .from('tables')
          .select('*')
          .eq('club_id', club.id)
          .eq('is_active', true)
          .order('table_number', { ascending: true }),
        sb
          .from('sessions')
          .select('*')
          .eq('club_id', club.id)
          .order('started_at', { ascending: false })
          .limit(200),
      ]);

      if (tablesRes.error) throw tablesRes.error;
      if (sessionsRes.error) throw sessionsRes.error;

      const tables = (tablesRes.data || []).map(mapDbTable);
      const uuidToNumber = Object.fromEntries(tables.map((t) => [t.uuid, t.id]));

      const activeSessions = {};
      const history = [];

      (sessionsRes.data || []).forEach((row) => {
        const num = uuidToNumber[row.table_id];
        if (!num) return;
        const mapped = mapDbSession(row, num);
        if (!mapped.endedAt) {
          activeSessions[String(num)] = mapped;
        } else {
          history.push(mapped);
        }
      });

      history.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));

      memoryState = {
        version: 2,
        tables,
        activeSessions,
        history,
        updatedAt: Date.now(),
      };

      supaState.loading = false;
      ensureRealtimeSubscription(club.id);
      notify();
      return { ok: true };
    } catch (err) {
      supaState.loading = false;
      lastWarning = err && err.message ? `Supabase sync error: ${err.message}` : 'Failed to load club data.';
      notify();
      return { ok: false, error: lastWarning };
    }
  }

  async function loadCustomerTable(tableNumber, clubSlug) {
    if (!supabaseEnabled || !sb) return { ok: true };
    const targetSlug = clubSlug || SupaCfg.clubSlug || 'slate-and-brass';
    supaState.loading = true;

    try {
      const { data, error } = await sb.rpc('get_public_table_view', {
        p_club_slug: targetSlug,
        p_table_number: Number(tableNumber),
      });

      supaState.loading = false;
      if (error) throw error;

      if (!data || !data.ok) {
        const shell = ensureEmptySupabaseShell();
        if (supaState.customerClub && supaState.customerClub.slug !== targetSlug) {
          shell.tables = [];
          shell.activeSessions = {};
        }
        supaState.otherAvailableTables = [];
        notify();
        return data || { ok: false, error: 'Table not found.' };
      }

      const prevSlug = supaState.customerClub ? supaState.customerClub.slug : null;
      supaState.customerClub = data.club;
      supaState.otherAvailableTables = Array.isArray(data.other_available_tables)
        ? data.other_available_tables
        : [];

      const shell = ensureEmptySupabaseShell();
      if (prevSlug && prevSlug !== data.club.slug) {
        shell.tables = [];
        shell.activeSessions = {};
      }
      const tbl = {
        uuid: data.table.uuid,
        id: Number(data.table.id),
        label: data.table.label,
        type: data.table.type,
        size: data.table.size || '',
      };

      const idx = shell.tables.findIndex((t) => Number(t.id) === tbl.id);
      if (idx >= 0) shell.tables[idx] = tbl;
      else shell.tables.push(tbl);

      if (data.active_session) {
        shell.activeSessions[String(tbl.id)] = mapRpcSession(data.active_session);
      } else {
        delete shell.activeSessions[String(tbl.id)];
      }

      notify();
      return { ok: true };
    } catch (err) {
      supaState.loading = false;
      lastWarning = err && err.message ? err.message : 'Could not load table status from Supabase.';
      notify();
      return { ok: false, error: lastWarning };
    }
  }

  /* ----------------------------------------------------------------------
     Public Read API
     ---------------------------------------------------------------------- */
  function getState() {
    if (!memoryState) {
      if (supabaseEnabled) ensureEmptySupabaseShell();
      else loadInitialLocalState();
    }
    return cloneState(memoryState);
  }

  function getTable(tableId) {
    const state = memoryState || (supabaseEnabled ? ensureEmptySupabaseShell() : loadInitialLocalState());
    return state.tables.find((t) => Number(t.id) === Number(tableId)) || null;
  }

  function getActiveSession(tableId) {
    const state = memoryState || (supabaseEnabled ? ensureEmptySupabaseShell() : loadInitialLocalState());
    return state.activeSessions[String(tableId)] || null;
  }

  function getStorageStatus() {
    return { available: storageAvailable, warning: lastWarning };
  }

  function clearWarning() {
    lastWarning = null;
  }

  function isSupabaseMode() {
    return supabaseEnabled;
  }

  function getAuthState() {
    return { ...supaState.auth };
  }

  function getRealtimeStatus() {
    return supaState.realtimeStatus;
  }

  function isLoading() {
    return supaState.loading;
  }

  function getOtherAvailableTables() {
    return supaState.otherAvailableTables;
  }

  function getAvailableClubs() {
    return supaState.clubs.map((entry) => ({
      role: entry.role,
      ...entry.club,
    }));
  }

  function getCurrentClub() {
    return supaState.club;
  }

  function getClubDisplayInfo(isCustomer) {
    if (!supabaseEnabled) {
      return { name: CLUB.name, tagline: CLUB.tagline, slug: SupaCfg.clubSlug || 'slate-and-brass' };
    }
    const c = isCustomer ? supaState.customerClub || supaState.club : supaState.club;
    if (!c) {
      return { name: CLUB.name, tagline: CLUB.tagline, slug: SupaCfg.clubSlug || 'slate-and-brass' };
    }
    return {
      name: c.name || CLUB.name,
      tagline: c.tagline || CLUB.tagline,
      slug: c.slug || SupaCfg.clubSlug || 'slate-and-brass',
    };
  }

  async function switchClub(clubSlug) {
    if (!supabaseEnabled || !sb) return { ok: false };
    const match = supaState.clubs.find((e) => e.club && e.club.slug === clubSlug);
    if (!match) return { ok: false, error: 'Club not found in your memberships.' };
    if (supaState.club && supaState.club.id === match.club.id) return { ok: true };

    unsubscribeRealtime();
    supaState.club = match.club;
    supaState.auth.role = match.role;
    try {
      global.localStorage.setItem(ACTIVE_CLUB_KEY, match.club.slug);
    } catch {}

    memoryState = {
      version: 2,
      tables: [],
      activeSessions: {},
      history: [],
      updatedAt: Date.now(),
    };
    return loadStaffDashboard();
  }

  /* ----------------------------------------------------------------------
     Mutations (Async Promises in both Local & Supabase modes)
     ---------------------------------------------------------------------- */
  async function startSession(tableId, rawPlayerName, startedBy, clubSlug) {
    const nameCheck = validatePlayerName(rawPlayerName);
    if (!nameCheck.ok) {
      return { ok: false, code: 'INVALID_NAME', error: nameCheck.error };
    }

    if (supabaseEnabled && sb) {
      try {
        if (startedBy === 'staff') {
          const tbl = getTable(tableId);
          if (!tbl || !tbl.uuid) {
            return { ok: false, code: 'TABLE_NOT_FOUND', error: `Table ${tableId} not found.` };
          }
          const { data, error } = await sb.rpc('staff_start_session', {
            p_table_id: tbl.uuid,
            p_player_name: nameCheck.value,
          });
          if (error) throw error;
          if (!data || !data.ok) {
            await loadStaffDashboard({ silent: true });
            return data || { ok: false, error: 'Could not start session.' };
          }
          const mapped = mapRpcSession(data.session);
          memoryState.activeSessions[String(tableId)] = mapped;
          notify();
          return { ok: true, session: mapped };
        }

        // Customer QR start
        const targetSlug =
          clubSlug ||
          (supaState.customerClub && supaState.customerClub.slug) ||
          SupaCfg.clubSlug ||
          'slate-and-brass';

        const { data, error } = await sb.rpc('start_customer_session', {
          p_club_slug: targetSlug,
          p_table_number: Number(tableId),
          p_player_name: nameCheck.value,
        });
        if (error) throw error;
        if (!data || !data.ok) {
          await loadCustomerTable(tableId, targetSlug);
          return data || { ok: false, error: 'Could not start session.' };
        }
        const mapped = mapRpcSession(data.session);
        savePlayerToken(mapped.id, data.session_token);
        memoryState.activeSessions[String(tableId)] = mapped;
        notify();
        return { ok: true, session: mapped };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Network error starting session.' };
      }
    }

    // Local prototype mode
    refreshFromDisk(true);
    const state = memoryState || loadInitialLocalState();
    const idKey = String(Number(tableId));
    const table = state.tables.find((t) => String(t.id) === idKey);

    if (!table) {
      return {
        ok: false,
        code: 'TABLE_NOT_FOUND',
        error: `Table ${tableId} does not exist. Please pick a valid table from the list.`,
      };
    }

    const existing = state.activeSessions[idKey];
    if (existing) {
      return {
        ok: false,
        code: 'TABLE_OCCUPIED',
        error: `${table.label} is already occupied by ${existing.playerName}. End that session first before starting a new one.`,
        session: { ...existing },
      };
    }

    const session = {
      id: generateId('sess'),
      tableId: table.id,
      playerName: nameCheck.value,
      startedAt: Date.now(),
      endedAt: null,
      bookedMinutes: PRICING.baseMinutes,
      extensions: [],
      startedBy: startedBy === 'staff' ? 'staff' : 'customer',
    };

    state.activeSessions[idKey] = session;
    const saved = writeRawStorage(state);
    notify();

    return {
      ok: true,
      session: { ...session },
      storageWarning: saved.ok ? null : saved.error,
    };
  }

  async function extendSession(tableId, byRole) {
    if (supabaseEnabled && sb) {
      const session = getActiveSession(tableId);
      if (!session) {
        return {
          ok: false,
          code: 'NO_ACTIVE_SESSION',
          error: `There is no active session on Table ${tableId} to extend.`,
        };
      }
      try {
        let res;
        if (byRole === 'staff') {
          res = await sb.rpc('staff_extend_session', { p_session_id: session.id });
        } else {
          const token = getPlayerToken(session.id);
          if (!token) {
            return {
              ok: false,
              code: 'UNAUTHORIZED',
              error: 'Only the device that started this session (or club staff) can extend it.',
            };
          }
          res = await sb.rpc('extend_customer_session', {
            p_session_id: session.id,
            p_session_token: token,
          });
        }
        if (res.error) throw res.error;
        if (!res.data || !res.data.ok) return res.data || { ok: false, error: 'Could not extend session.' };

        const mapped = mapRpcSession(res.data.session);
        memoryState.activeSessions[String(tableId)] = mapped;
        notify();
        return { ok: true, session: mapped, extension: res.data.extension };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Network error extending session.' };
      }
    }

    // Local prototype mode
    refreshFromDisk(true);
    const state = memoryState || loadInitialLocalState();
    const idKey = String(Number(tableId));
    const session = state.activeSessions[idKey];

    if (!session) {
      return {
        ok: false,
        code: 'NO_ACTIVE_SESSION',
        error: `There is no active session on Table ${tableId} to extend.`,
      };
    }

    const extensionEntry = {
      at: Date.now(),
      minutes: PRICING.extensionMinutes,
      by: byRole === 'staff' ? 'staff' : 'customer',
    };

    session.bookedMinutes =
      (Number(session.bookedMinutes) || PRICING.baseMinutes) + PRICING.extensionMinutes;
    session.extensions = Array.isArray(session.extensions) ? session.extensions : [];
    session.extensions.push(extensionEntry);

    const saved = writeRawStorage(state);
    notify();

    return {
      ok: true,
      session: JSON.parse(JSON.stringify(session)),
      extension: extensionEntry,
      storageWarning: saved.ok ? null : saved.error,
    };
  }

  async function endSession(tableId, endedBy) {
    if (supabaseEnabled && sb) {
      const session = getActiveSession(tableId);
      if (!session) {
        return {
          ok: false,
          code: 'NO_ACTIVE_SESSION',
          error: `Table ${tableId} does not have an active session to end.`,
        };
      }
      try {
        let res;
        if (endedBy === 'staff') {
          res = await sb.rpc('staff_end_session', { p_session_id: session.id });
        } else {
          const token = getPlayerToken(session.id);
          if (!token) {
            return {
              ok: false,
              code: 'UNAUTHORIZED',
              error: 'Only the device that started this session (or club staff) can end it.',
            };
          }
          res = await sb.rpc('end_customer_session', {
            p_session_id: session.id,
            p_session_token: token,
          });
        }
        if (res.error) throw res.error;
        if (!res.data || !res.data.ok) return res.data || { ok: false, error: 'Could not end session.' };

        const receipt = mapRpcSession(res.data.receipt);
        removePlayerToken(session.id);
        delete memoryState.activeSessions[String(tableId)];
        memoryState.history.unshift(receipt);
        notify();
        return { ok: true, receipt };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Network error ending session.' };
      }
    }

    // Local prototype mode
    refreshFromDisk(true);
    const state = memoryState || loadInitialLocalState();
    const idKey = String(Number(tableId));
    const session = state.activeSessions[idKey];

    if (!session) {
      return {
        ok: false,
        code: 'NO_ACTIVE_SESSION',
        error: `Table ${tableId} does not have an active session to end.`,
      };
    }

    const endedAt = Math.max(Date.now(), session.startedAt);
    const bill = calculateBill(session.startedAt, endedAt, session.bookedMinutes);

    const completedRecord = {
      id: session.id,
      tableId: session.tableId,
      playerName: session.playerName,
      startedAt: session.startedAt,
      endedAt,
      bookedMinutes: session.bookedMinutes || PRICING.baseMinutes,
      extensions: Array.isArray(session.extensions) ? [...session.extensions] : [],
      startedBy: session.startedBy || 'customer',
      endedBy: endedBy === 'staff' ? 'staff' : 'customer',
      durationMs: bill.elapsedMs,
      baseAmount: bill.baseAmount,
      extraBlocks: bill.extraBlocks,
      extraAmount: bill.extraAmount,
      finalBill: bill.total,
    };

    delete state.activeSessions[idKey];
    state.history.unshift(completedRecord);

    const saved = writeRawStorage(state);
    notify();

    return {
      ok: true,
      receipt: JSON.parse(JSON.stringify(completedRecord)),
      storageWarning: saved.ok ? null : saved.error,
    };
  }

  async function resetDemoData() {
    if (supabaseEnabled) {
      return { ok: false, error: 'Demo reset is disabled when connected to a live Supabase database.' };
    }
    memoryState = createSeedState();
    const saved = writeRawStorage(memoryState);
    notify();
    return { ok: true, storageWarning: saved.ok ? null : saved.error };
  }

  function canManageTables() {
    if (!supabaseEnabled) return true;
    return Boolean(
      supaState.auth.isStaff &&
        (supaState.auth.role === 'owner' || supaState.auth.role === 'manager')
    );
  }

  async function addTable({ label, type, size }) {
    const cleanLabel = String(label || '').trim().replace(/\s+/g, ' ');
    const cleanType = type === 'Snooker' ? 'Snooker' : type === 'Pool' ? 'Pool' : '';
    const cleanSize = String(size || '').trim().replace(/\s+/g, ' ');

    if (cleanLabel.length < 2 || cleanLabel.length > 40) {
      return { ok: false, error: 'Table name must be 2 to 40 characters.' };
    }
    if (!cleanType) {
      return { ok: false, error: 'Please select Snooker or Pool.' };
    }
    if (cleanSize.length < 2 || cleanSize.length > 40) {
      return { ok: false, error: 'Please enter a table size (e.g. 9 ft American or 12 ft Full-Size).' };
    }

    if (supabaseEnabled && sb) {
      if (!canManageTables() || !supaState.club) {
        return { ok: false, error: 'Only club owners or managers can add tables.' };
      }
      try {
        const { data: maxRow, error: maxErr } = await sb
          .from('tables')
          .select('table_number')
          .eq('club_id', supaState.club.id)
          .order('table_number', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (maxErr) throw maxErr;
        const nextNum = (maxRow && Number(maxRow.table_number) ? Number(maxRow.table_number) : 0) + 1;

        const { data: inserted, error: insErr } = await sb
          .from('tables')
          .insert({
            club_id: supaState.club.id,
            table_number: nextNum,
            label: cleanLabel,
            table_type: cleanType,
            size: cleanSize,
            is_active: true,
          })
          .select('*')
          .single();

        if (insErr) throw insErr;
        const mapped = mapDbTable(inserted);
        memoryState.tables.push(mapped);
        memoryState.tables.sort((a, b) => a.id - b.id);
        notify();
        return { ok: true, table: mapped };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Could not add table in Supabase.' };
      }
    }

    // Local prototype mode
    refreshFromDisk(true);
    const state = memoryState || loadInitialLocalState();
    const maxId = state.tables.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0);
    const newTable = {
      id: maxId + 1,
      label: cleanLabel,
      type: cleanType,
      size: cleanSize,
    };
    state.tables.push(newTable);
    const saved = writeRawStorage(state);
    notify();
    return { ok: true, table: newTable, storageWarning: saved.ok ? null : saved.error };
  }

  async function removeTable(tableId) {
    const existingSession = getActiveSession(tableId);
    if (existingSession) {
      return {
        ok: false,
        error: `End ${existingSession.playerName}'s active session on Table ${tableId} before removing it.`,
      };
    }

    if (supabaseEnabled && sb) {
      if (!canManageTables() || !supaState.club) {
        return { ok: false, error: 'Only club owners or managers can remove tables.' };
      }
      const tbl = getTable(tableId);
      if (!tbl || !tbl.uuid) {
        return { ok: false, error: `Table ${tableId} not found.` };
      }
      try {
        const { error } = await sb
          .from('tables')
          .update({ is_active: false })
          .eq('id', tbl.uuid)
          .eq('club_id', supaState.club.id);

        if (error) throw error;
        memoryState.tables = memoryState.tables.filter((t) => Number(t.id) !== Number(tableId));
        notify();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Could not remove table in Supabase.' };
      }
    }

    // Local prototype mode
    refreshFromDisk(true);
    const state = memoryState || loadInitialLocalState();
    if (state.tables.length <= 1) {
      return { ok: false, error: 'Keep at least one table in the club.' };
    }
    state.tables = state.tables.filter((t) => Number(t.id) !== Number(tableId));
    const saved = writeRawStorage(state);
    notify();
    return { ok: true, storageWarning: saved.ok ? null : saved.error };
  }

  async function clearHistory() {
    if (supabaseEnabled) {
      return { ok: false, error: 'History records are preserved in Supabase.' };
    }
    refreshFromDisk(true);
    const state = memoryState || loadInitialLocalState();
    state.history = [];
    const saved = writeRawStorage(state);
    notify();
    return { ok: true, storageWarning: saved.ok ? null : saved.error };
  }

  // Theme & UI preferences
  function getTheme() {
    try {
      const saved = global.localStorage.getItem(CLUB.themeKey);
      return saved === 'light' || saved === 'dark' ? saved : 'dark';
    } catch {
      return 'dark';
    }
  }

  function setTheme(theme) {
    const val = theme === 'light' ? 'light' : 'dark';
    try {
      global.localStorage.setItem(CLUB.themeKey, val);
    } catch {
      // Ignore
    }
    return val;
  }

  function isNoticeDismissed() {
    try {
      return global.localStorage.getItem(CLUB.noticeDismissedKey) === '1';
    } catch {
      return false;
    }
  }

  function dismissNotice() {
    try {
      global.localStorage.setItem(CLUB.noticeDismissedKey, '1');
    } catch {
      // Ignore
    }
  }

  // Initialize eagerly
  if (supabaseEnabled) {
    ensureEmptySupabaseShell();
    initSupabaseAuth();
  } else {
    loadInitialLocalState();
  }

  CueClub.Store = {
    isSupabaseMode,
    getAuthState,
    signIn,
    registerClubOwner,
    signOut,
    loadStaffDashboard,
    loadCustomerTable,
    getRealtimeStatus,
    isLoading,
    getOtherAvailableTables,
    getAvailableClubs,
    getCurrentClub,
    getClubDisplayInfo,
    switchClub,
    canManageTables,
    addTable,
    removeTable,
    hasCustomerToken,
    getState,
    getTable,
    getActiveSession,
    getStorageStatus,
    clearWarning,
    subscribe,
    startSession,
    extendSession,
    endSession,
    resetDemoData,
    clearHistory,
    getTheme,
    setTheme,
    isNoticeDismissed,
    dismissNotice,
  };
})(window);
