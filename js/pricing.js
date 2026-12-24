/**
 * Pure timestamp-based duration and billing calculations.
 *
 * All timers and bills derive directly from saved start/end epoch timestamps
 * (never from incrementing counters), so reloads and closed tabs stay accurate.
 */
(function (global) {
  'use strict';

  const CueClub = (global.CueClub = global.CueClub || {});
  const { PRICING } = CueClub.Config;

  const BASE_SECONDS = PRICING.baseMinutes * 60;
  const BLOCK_SECONDS = PRICING.extraBlockMinutes * 60;

  /**
   * Computes elapsed time and itemized bill between two timestamps.
   *
   * Rule: ₹100 covers the first hour (up to 01:00:00).
   * After that, ₹10 is charged for each started 5-minute block.
   * Whole elapsed seconds are used so the displayed clock and bill always match.
   */
  function calculateBill(startedAtMs, endAtMs, bookedMinutes) {
    const safeStart = Number(startedAtMs) || Date.now();
    const safeEnd = typeof endAtMs === 'number' ? endAtMs : Date.now();
    const elapsedMs = Math.max(0, safeEnd - safeStart);
    const elapsedSeconds = Math.floor(elapsedMs / 1000);

    const safeBookedMinutes =
      typeof bookedMinutes === 'number' && bookedMinutes >= PRICING.baseMinutes
        ? bookedMinutes
        : PRICING.baseMinutes;

    const bookedMs = safeBookedMinutes * 60 * 1000;
    const bookedEndAt = safeStart + bookedMs;
    const remainingBookedMs = bookedEndAt - safeEnd;
    const isOvertime = safeEnd > bookedEndAt;

    const extraSeconds = Math.max(0, elapsedSeconds - BASE_SECONDS);
    const extraBlocks = extraSeconds > 0 ? Math.ceil(extraSeconds / BLOCK_SECONDS) : 0;
    const baseAmount = PRICING.basePrice;
    const extraAmount = extraBlocks * PRICING.extraBlockPrice;
    const total = baseAmount + extraAmount;

    // Seconds remaining until the next ₹10 block starts
    let nextChargeInSeconds = 0;
    if (elapsedSeconds <= BASE_SECONDS) {
      nextChargeInSeconds = BASE_SECONDS - elapsedSeconds + 1;
    } else {
      const mod = extraSeconds % BLOCK_SECONDS;
      nextChargeInSeconds = mod === 0 ? 1 : BLOCK_SECONDS - mod + 1;
    }

    // What the total would be if the player uses the full booked time
    const bookedExtraMinutes = Math.max(0, safeBookedMinutes - PRICING.baseMinutes);
    const bookedFullBlocks = Math.ceil(bookedExtraMinutes / PRICING.extraBlockMinutes);
    const bookedFullEstimate = baseAmount + bookedFullBlocks * PRICING.extraBlockPrice;

    return {
      elapsedMs,
      elapsedSeconds,
      baseAmount,
      extraSeconds,
      extraBlocks,
      extraAmount,
      total,
      nextChargeInSeconds,
      bookedMinutes: safeBookedMinutes,
      bookedMs,
      bookedEndAt,
      remainingBookedMs,
      isOvertime,
      bookedFullEstimate,
      progressPct: Math.min(100, (elapsedMs / Math.max(1, bookedMs)) * 100),
    };
  }

  /**
   * Formats currency with ₹ symbol and Indian number grouping.
   */
  function formatCurrency(amount) {
    const num = Math.round(Number(amount) || 0);
    try {
      return PRICING.currencySymbol + num.toLocaleString('en-IN');
    } catch {
      return PRICING.currencySymbol + String(num);
    }
  }

  /**
   * Formats milliseconds as HH:MM:SS (always zero-padded for tabular-nums).
   */
  function formatClock(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
  }

  /**
   * Formats milliseconds as a human-friendly short duration (e.g., "1h 22m" or "24m").
   */
  function formatDurationShort(ms) {
    const totalMin = Math.max(0, Math.floor((Number(ms) || 0) / 60000));
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hrs === 0 && mins === 0) {
      const secs = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
      return secs + 's';
    }
    if (hrs === 0) return mins + 'm';
    if (mins === 0) return hrs + 'h';
    return hrs + 'h ' + mins + 'm';
  }

  /**
   * Formats a short reference schedule showing example prices.
   */
  function getSampleRateRows() {
    const minutes = [60, 65, 75, 90, 120];
    return minutes.map((m) => {
      const extraMin = Math.max(0, m - PRICING.baseMinutes);
      const blocks = Math.ceil(extraMin / PRICING.extraBlockMinutes);
      const total = PRICING.basePrice + blocks * PRICING.extraBlockPrice;
      return {
        label: m === 60 ? 'Up to 1 hr' : m === 120 ? '2 hrs' : `1h ${extraMin}m`,
        blocks,
        total,
      };
    });
  }

  /**
   * Validates a player name with helpful user-facing error messages.
   */
  function validatePlayerName(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, error: 'Please enter your name to start the session.' };
    }
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) {
      return { ok: false, error: 'Please enter your name before starting.' };
    }
    if (name.length < 2) {
      return { ok: false, error: 'Name must be at least 2 characters long.' };
    }
    if (name.length > 40) {
      return { ok: false, error: 'Please keep the name under 40 characters.' };
    }
    // Allow Unicode letters (for regional names too), spaces, apostrophes, dots, hyphens
    if (!/[\p{L}]/u.test(name)) {
      return {
        ok: false,
        error: 'Please enter a valid name with at least one letter (not just numbers or symbols).',
      };
    }
    if (!/^[\p{L}\p{M}\s.'-]+$/u.test(name)) {
      return {
        ok: false,
        error: "Use only letters, spaces, apostrophes ('), dots (.), or hyphens (-).",
      };
    }
    return { ok: true, value: name };
  }

  CueClub.Pricing = {
    calculateBill,
    formatCurrency,
    formatClock,
    formatDurationShort,
    getSampleRateRows,
    validatePlayerName,
  };
})(window);
