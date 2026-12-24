/**
 * Application configuration, pricing rules, and initial sample seed data.
 *
 * Centralizing these values makes it easy to adjust club rates, add tables,
 * or swap in server-provided configuration later.
 */
(function (global) {
  'use strict';

  const CueClub = (global.CueClub = global.CueClub || {});

  const PRICING = Object.freeze({
    currencySymbol: '₹',
    currencyCode: 'INR',
    baseMinutes: 60,
    basePrice: 100, // ₹100 covers the first hour
    extraBlockMinutes: 5,
    extraBlockPrice: 10, // ₹10 for each additional 5-minute block
    extensionMinutes: 60, // "Extend by 1 hour" adds 60 minutes to booked time
  });

  const CLUB = Object.freeze({
    name: 'Slate & Brass',
    tagline: 'Pool & Snooker Lounge',
    storageKey: 'cueclub_state_v1',
    themeKey: 'cueclub_theme_v1',
    noticeDismissedKey: 'cueclub_notice_dismissed_v1',
  });

  const DEFAULT_TABLES = Object.freeze([
    { id: 1, label: 'Table 1', type: 'Snooker', size: '12 ft Full-Size' },
    { id: 2, label: 'Table 2', type: 'Snooker', size: '12 ft Full-Size' },
    { id: 3, label: 'Table 3', type: 'Snooker', size: '12 ft Match Grade' },
    { id: 4, label: 'Table 4', type: 'Pool', size: '9 ft American' },
    { id: 5, label: 'Table 5', type: 'Pool', size: '9 ft American' },
    { id: 6, label: 'Table 6', type: 'Pool', size: '8 ft Classic' },
  ]);

  /**
   * Builds fresh sample data using timestamps relative to `now`
   * so active timers and recent history immediately look realistic.
   */
  function createSeedState(now) {
    const t = typeof now === 'number' ? now : Date.now();
    const min = 60 * 1000;

    const tables = DEFAULT_TABLES.map((tbl) => ({ ...tbl }));

    // Two live sample sessions so the dashboard feels alive right away.
    // Table 1 is intentionally available for instant customer QR testing.
    const activeSessions = {
      2: {
        id: 'sess_seed_active_2',
        tableId: 2,
        playerName: 'Aarav Mehta',
        startedAt: t - 82 * min, // 1h 22m ago -> demonstrates overtime billing (₹150)
        endedAt: null,
        bookedMinutes: 60,
        extensions: [],
        startedBy: 'customer',
      },
      5: {
        id: 'sess_seed_active_5',
        tableId: 5,
        playerName: 'Priya Nair',
        startedAt: t - 24 * min, // 24m ago -> within first hour (₹100)
        endedAt: null,
        bookedMinutes: 60,
        extensions: [],
        startedBy: 'staff',
      },
    };

    const historyDefs = [
      {
        id: 'sess_seed_hist_1',
        tableId: 1,
        playerName: 'Rohan Kapoor',
        startOffsetMin: 210,
        durationMin: 48,
        bookedMinutes: 60,
        extensions: [],
        startedBy: 'customer',
        endedBy: 'customer',
      },
      {
        id: 'sess_seed_hist_2',
        tableId: 4,
        playerName: 'Ananya Verma',
        startOffsetMin: 315,
        durationMin: 72,
        bookedMinutes: 60,
        extensions: [],
        startedBy: 'customer',
        endedBy: 'customer',
      },
      {
        id: 'sess_seed_hist_3',
        tableId: 3,
        playerName: 'Vikram Singh',
        startOffsetMin: 460,
        durationMin: 128,
        bookedMinutes: 120,
        extensionOffsetMin: 55,
        startedBy: 'staff',
        endedBy: 'staff',
      },
      {
        id: 'sess_seed_hist_4',
        tableId: 6,
        playerName: 'Kabir Joshi',
        startOffsetMin: 600,
        durationMin: 60,
        bookedMinutes: 60,
        extensions: [],
        startedBy: 'customer',
        endedBy: 'customer',
      },
      {
        id: 'sess_seed_hist_5',
        tableId: 2,
        playerName: 'Meera Iyer',
        startOffsetMin: 1520,
        durationMin: 95,
        bookedMinutes: 120,
        extensionOffsetMin: 50,
        startedBy: 'staff',
        endedBy: 'customer',
      },
    ];

    const history = historyDefs.map((def) => {
      const startedAt = t - def.startOffsetMin * min;
      const endedAt = startedAt + def.durationMin * min;
      const extensions = def.extensionOffsetMin
        ? [{ at: startedAt + def.extensionOffsetMin * min, minutes: 60, by: def.startedBy }]
        : [];
      const bill = CueClub.Pricing
        ? CueClub.Pricing.calculateBill(startedAt, endedAt, def.bookedMinutes)
        : null;

      return {
        id: def.id,
        tableId: def.tableId,
        playerName: def.playerName,
        startedAt,
        endedAt,
        bookedMinutes: def.bookedMinutes,
        extensions,
        startedBy: def.startedBy,
        endedBy: def.endedBy,
        finalBill: bill ? bill.total : 100,
        extraBlocks: bill ? bill.extraBlocks : 0,
        extraAmount: bill ? bill.extraAmount : 0,
        baseAmount: PRICING.basePrice,
        durationMs: endedAt - startedAt,
      };
    });

    return {
      version: 1,
      tables,
      activeSessions,
      history,
      updatedAt: t,
    };
  }

  CueClub.Config = {
    PRICING,
    CLUB,
    DEFAULT_TABLES,
    createSeedState,
  };
})(window);
