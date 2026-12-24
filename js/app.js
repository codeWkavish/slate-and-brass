/**
 * Slate & Brass — Main Application Controller
 *
 * Renders the Manager/Staff Dashboard, Session History, QR Code Cards,
 * and the mobile-friendly Customer Table Flow (/table/:id).
 */
(function (global) {
  'use strict';

  const { Config, Pricing, Store, QRCode, Router, UI } = global.CueClub;
  const { escapeHtml, formatTime, formatDateTime, icon, showToast, openModal, closeModal, copyText } = UI;

  // Local transient UI state (never holds authoritative session timing/billing)
  const viewState = {
    filter: 'all', // all | available | inuse | snooker | pool
    search: '',
    historySearch: '',
    historyTableFilter: 'all',
    lastReceipt: null, // Receipt shown on /table/:id right after ending a session
    receiptTableId: null,
    unlockedOccupiedTables: new Set(), // Tracks tables where customer confirmed "This is my session"
    noticeDismissed: Store.isNoticeDismissed(),
    authMode: 'signin', // 'signin' | 'register'
    tickIntervalId: null,
  };

  /* ----------------------------------------------------------------------
     Theme Handling
     ---------------------------------------------------------------------- */
  function applyTheme(theme) {
    const val = Store.setTheme(theme);
    document.documentElement.setAttribute('data-theme', val);
    const meta = document.getElementById('meta-theme-color');
    if (meta) {
      meta.setAttribute('content', val === 'light' ? '#f4f2ed' : '#111214');
    }
    renderHeader();
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  /* ----------------------------------------------------------------------
     Header & Footer
     ---------------------------------------------------------------------- */
  function renderHeader() {
    const header = document.getElementById('app-header');
    if (!header) return;

    const route = Router.getCurrentRoute();
    const isCustomer = route.name === 'table';
    const isSupa = Store.isSupabaseMode();
    const auth = Store.getAuthState();
    const canViewStaff = !isSupa || auth.isStaff;
    const clubInfo = Store.getClubDisplayInfo(isCustomer);
    const availableClubs = isSupa && !isCustomer && auth.isStaff ? Store.getAvailableClubs() : [];
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
    const nextThemeLabel = currentTheme === 'dark' ? 'Light' : 'Dark';
    const themeIcon = currentTheme === 'dark' ? icon('sun') : icon('moon');

    const navHtml =
      isCustomer || !canViewStaff
        ? ''
        : `
        <nav class="topbar__nav" aria-label="Primary navigation">
          <button type="button" class="nav-tab ${route.name === 'dashboard' ? 'is-active' : ''}" data-nav="/">
            ${icon('grid')}<span>Tables</span>
          </button>
          <button type="button" class="nav-tab ${route.name === 'history' ? 'is-active' : ''}" data-nav="/history">
            ${icon('history')}<span>History</span>
          </button>
          <button type="button" class="nav-tab ${route.name === 'qr' ? 'is-active' : ''}" data-nav="/qr">
            ${icon('qr')}<span>QR Codes</span>
          </button>
        </nav>
      `;

    let liveHtml = '';
    if (isSupa && !isCustomer && auth.isStaff) {
      const rt = Store.getRealtimeStatus();
      const isLive = rt === 'connected';
      liveHtml = `
        <span class="badge ${isLive ? 'badge--available' : 'badge--neutral'}" title="Supabase Realtime status: ${escapeHtml(rt)}">
          <span class="badge__dot"></span><span>${isLive ? 'Live' : 'Syncing'}</span>
        </span>
      `;
    }

    const clubSwitcherHtml =
      availableClubs.length > 1
        ? `<select class="club-switcher" id="club-switcher" aria-label="Switch room or club">
            ${availableClubs
              .map(
                (c) =>
                  `<option value="${escapeHtml(c.slug)}" ${c.slug === clubInfo.slug ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
              )
              .join('')}
          </select>`
        : '';

    const signOutHtml =
      isSupa && !isCustomer && auth.user
        ? `<button type="button" class="theme-toggle" id="btn-sign-out" title="Sign out (${escapeHtml(auth.user.email || '')})" aria-label="Sign out">
            ${icon('logOut')}<span class="theme-toggle__label">Sign out</span>
          </button>`
        : '';

    header.innerHTML = `
      <div class="topbar__inner">
        <a class="brand" href="${escapeHtml(Router.getHref('/'))}" data-nav="/" aria-label="${escapeHtml(clubInfo.name)} home">
          <span class="brand__logo">${icon('logo')}</span>
          <span class="brand__text">
            <span class="brand__name">${escapeHtml(clubInfo.name)}</span>
            <span class="brand__sub">${isCustomer ? 'Player Check-In' : escapeHtml(clubInfo.tagline)}</span>
          </span>
        </a>
        ${navHtml}
        <div class="topbar__actions">
          ${clubSwitcherHtml}
          ${liveHtml}
          ${signOutHtml}
          <button type="button" class="theme-toggle" id="theme-toggle-btn" aria-label="Switch to ${nextThemeLabel.toLowerCase()} mode">
            ${themeIcon}
            <span class="theme-toggle__label">${nextThemeLabel}</span>
          </button>
        </div>
      </div>
    `;

    header.querySelector('#theme-toggle-btn').addEventListener('click', toggleTheme);
    const clubSwitcher = header.querySelector('#club-switcher');
    if (clubSwitcher) {
      clubSwitcher.addEventListener('change', async (e) => {
        const res = await Store.switchClub(e.target.value);
        if (!res.ok && res.error) showToast(res.error, 'error');
      });
    }
    const signOutBtn = header.querySelector('#btn-sign-out');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', async () => {
        await Store.signOut();
        showToast('Signed out.', 'info');
      });
    }
    header.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        Router.navigate(el.getAttribute('data-nav'));
      });
    });
  }

  function renderFooter() {
    const footer = document.getElementById('app-footer');
    if (!footer) return;
    const isSupa = Store.isSupabaseMode();
    footer.innerHTML = `
      <div class="app-footer__inner">
        <div>
          ${
            isSupa
              ? 'Connected to <strong>Supabase</strong> · Protected by Row Level Security &amp; live Realtime sync.'
              : 'Local prototype using browser storage (<code>localStorage</code>) · Changes persist on refresh in this browser, not across separate phones/devices.'
          }
        </div>
        <div>
          Pricing: ${Pricing.formatCurrency(Config.PRICING.basePrice)} first hour ·
          +${Pricing.formatCurrency(Config.PRICING.extraBlockPrice)} per additional ${Config.PRICING.extraBlockMinutes}-min block
        </div>
      </div>
    `;
  }

  function renderNoticeBanner() {
    const storageStatus = Store.getStorageStatus();
    let html = '';

    if (storageStatus.warning) {
      html += `
        <div class="notice-banner notice-banner--danger" role="alert">
          <div class="notice-banner__content">
            <span class="notice-banner__icon">${icon('alert')}</span>
            <p><strong>Storage notice:</strong> ${escapeHtml(storageStatus.warning)}</p>
          </div>
          <button type="button" class="icon-btn" id="dismiss-storage-warning" aria-label="Dismiss storage notice" style="width:30px;height:30px;">${icon('close')}</button>
        </div>
      `;
    }

    if (!viewState.noticeDismissed && !Store.isSupabaseMode()) {
      html += `
        <div class="notice-banner" role="region" aria-label="Prototype information">
          <div class="notice-banner__content">
            <span class="notice-banner__icon">${icon('info')}</span>
            <p>
              <strong>Local Prototype:</strong> Data is saved in your browser's local storage for trying the app.
              It persists across refreshes and tabs in this browser, but <strong>won't sync between separate phones and the manager's device</strong>.
            </p>
          </div>
          <button type="button" class="icon-btn" id="dismiss-proto-notice" aria-label="Dismiss notice" style="width:30px;height:30px;">${icon('close')}</button>
        </div>
      `;
    }

    return html;
  }

  function bindNoticeListeners(container) {
    const protoBtn = container.querySelector('#dismiss-proto-notice');
    if (protoBtn) {
      protoBtn.addEventListener('click', () => {
        viewState.noticeDismissed = true;
        Store.dismissNotice();
        renderCurrentRoute();
      });
    }
    const warnBtn = container.querySelector('#dismiss-storage-warning');
    if (warnBtn) {
      warnBtn.addEventListener('click', () => {
        Store.clearWarning();
        renderCurrentRoute();
      });
    }
  }

  /* ----------------------------------------------------------------------
     Shared Helpers
     ---------------------------------------------------------------------- */
  function getTodayCompletedRevenue(history) {
    const todayStr = new Date().toDateString();
    return history.reduce((sum, rec) => {
      if (rec.endedAt && new Date(rec.endedAt).toDateString() === todayStr) {
        return sum + (Number(rec.finalBill) || 0);
      }
      return sum;
    }, 0);
  }

  function getRunningRevenue(activeSessions, now) {
    return Object.values(activeSessions).reduce((sum, sess) => {
      return sum + Pricing.calculateBill(sess.startedAt, now, sess.bookedMinutes).total;
    }, 0);
  }

  function formatBreakdownText(bill) {
    if (bill.extraBlocks === 0) {
      return `First hour covered · Next +${Pricing.formatCurrency(Config.PRICING.extraBlockPrice)} in ${Pricing.formatClock(bill.nextChargeInSeconds * 1000).slice(bill.nextChargeInSeconds >= 3600 ? 0 : 3)}`;
    }
    const blkWord = bill.extraBlocks === 1 ? 'block' : 'blocks';
    return `${Pricing.formatCurrency(bill.baseAmount)} base + ${bill.extraBlocks} × ${Config.PRICING.extraBlockMinutes}-min ${blkWord} (${Pricing.formatCurrency(bill.extraAmount)})`;
  }

  function formatRemainingText(bill) {
    if (bill.isOvertime) {
      return `+${Pricing.formatDurationShort(Math.abs(bill.remainingBookedMs))} past booked time`;
    }
    return `${Pricing.formatDurationShort(bill.remainingBookedMs)} left of ${Math.round(bill.bookedMinutes / 60)}h booked`;
  }

  function renderPricingBoxHtml() {
    const { PRICING } = Config;
    const rows = Pricing.getSampleRateRows();
    return `
      <div class="pricing-box">
        <div class="pricing-box__title">Table Rates</div>
        <div class="pricing-tiers">
          <div class="pricing-tier">
            <div class="pricing-tier__price tabular">${Pricing.formatCurrency(PRICING.basePrice)}</div>
            <div class="pricing-tier__desc">Covers the first hour (0–60 min)</div>
          </div>
          <div class="pricing-tier">
            <div class="pricing-tier__price tabular">+${Pricing.formatCurrency(PRICING.extraBlockPrice)}</div>
            <div class="pricing-tier__desc">Each extra ${PRICING.extraBlockMinutes}-minute block</div>
          </div>
        </div>
        <div class="pricing-examples">
          ${rows
            .map(
              (r) =>
                `<span class="pricing-chip tabular">${escapeHtml(r.label)}: <strong>${Pricing.formatCurrency(r.total)}</strong></span>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  /* ----------------------------------------------------------------------
     View 1: Manager & Staff Dashboard (/)
     ---------------------------------------------------------------------- */
  function renderDashboard(main) {
    const state = Store.getState();
    const now = Date.now();
    const activeMap = state.activeSessions || {};
    const totalTables = state.tables.length;
    const inUseCount = state.tables.filter((t) => Boolean(activeMap[String(t.id)])).length;
    const availableCount = totalTables - inUseCount;
    const runningRev = getRunningRevenue(activeMap, now);
    const todayCollected = getTodayCompletedRevenue(state.history);

    const searchLower = viewState.search.trim().toLowerCase();
    const filteredTables = state.tables.filter((table) => {
      const session = activeMap[String(table.id)];
      if (viewState.filter === 'available' && session) return false;
      if (viewState.filter === 'inuse' && !session) return false;
      if (viewState.filter === 'snooker' && table.type.toLowerCase() !== 'snooker') return false;
      if (viewState.filter === 'pool' && table.type.toLowerCase() !== 'pool') return false;

      if (searchLower) {
        const hay = [
          table.label,
          table.type,
          table.size,
          session ? session.playerName : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const filterDef = [
      { id: 'all', label: `All (${totalTables})` },
      { id: 'available', label: `Available (${availableCount})` },
      { id: 'inuse', label: `In Use (${inUseCount})` },
      { id: 'snooker', label: 'Snooker' },
      { id: 'pool', label: 'Pool' },
    ];

    main.innerHTML = `
      ${renderNoticeBanner()}

      <div class="page-header">
        <div>
          <h1 class="page-title">Tables Overview</h1>
          <p class="page-subtitle">Monitor active sessions, live billing, and table availability in real time.</p>
        </div>
        <div class="page-actions">
          ${
            Store.canManageTables()
              ? `<button type="button" class="btn btn--secondary btn--sm" id="btn-add-table">
                  ${icon('plus')}<span>Add table</span>
                </button>
                <button type="button" class="btn btn--secondary btn--sm" id="btn-manage-tables">
                  ${icon('sliders')}<span>Manage</span>
                </button>`
              : ''
          }
          ${
            Store.isSupabaseMode()
              ? ''
              : `<button type="button" class="btn btn--secondary btn--sm" id="btn-reset-demo">
                  ${icon('refresh')}<span>Reset demo data</span>
                </button>`
          }
          <button type="button" class="btn btn--primary btn--sm" data-nav="/qr">
            ${icon('qr')}<span>Table QR Codes</span>
          </button>
        </div>
      </div>

      <section class="stats-grid" aria-label="Club summary">
        <div class="stat-card">
          <div class="stat-card__label">Total Tables</div>
          <div class="stat-card__value tabular">${totalTables}</div>
          <div class="stat-card__hint">${state.tables.filter((t) => t.type === 'Snooker').length} Snooker · ${state.tables.filter((t) => t.type === 'Pool').length} Pool</div>
        </div>
        <div class="stat-card">
          <div class="stat-card__label">Available</div>
          <div class="stat-card__value stat-card__value--ok tabular">${availableCount}</div>
          <div class="stat-card__hint">Ready for check-in</div>
        </div>
        <div class="stat-card">
          <div class="stat-card__label">In Use</div>
          <div class="stat-card__value stat-card__value--accent tabular">${inUseCount}</div>
          <div class="stat-card__hint" data-live-running-rev>${Pricing.formatCurrency(runningRev)} running</div>
        </div>
        <div class="stat-card">
          <div class="stat-card__label">Today's Revenue</div>
          <div class="stat-card__value tabular" data-live-today-total>${Pricing.formatCurrency(todayCollected + runningRev)}</div>
          <div class="stat-card__hint">${Pricing.formatCurrency(todayCollected)} collected</div>
        </div>
      </section>

      <div class="toolbar">
        <div class="filter-pills" role="group" aria-label="Filter tables">
          ${filterDef
            .map(
              (f) =>
                `<button type="button" class="filter-pill ${viewState.filter === f.id ? 'is-active' : ''}" data-filter="${f.id}">${escapeHtml(f.label)}</button>`
            )
            .join('')}
        </div>
        <input
          type="search"
          class="search-input"
          id="dashboard-search"
          placeholder="Search table or player..."
          value="${escapeHtml(viewState.search)}"
          aria-label="Search tables or players"
        />
      </div>

      <section class="tables-grid" id="tables-grid">
        ${
          filteredTables.length === 0
            ? `<div class="history-card" style="grid-column:1/-1;"><div class="empty-state">
                <p class="empty-state__title">No tables match your filter</p>
                <p>Try clearing your search or switching to "All".</p>
                <button type="button" class="btn btn--secondary btn--sm" id="btn-clear-filter">Show all tables</button>
              </div></div>`
            : filteredTables.map((table) => renderTableCardHtml(table, activeMap[String(table.id)], now)).join('')
        }
      </section>
    `;

    bindNoticeListeners(main);

    main.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        Router.navigate(el.getAttribute('data-nav'));
      });
    });

    const addTableBtn = main.querySelector('#btn-add-table');
    if (addTableBtn) addTableBtn.addEventListener('click', openAddTableModal);

    const manageTablesBtn = main.querySelector('#btn-manage-tables');
    if (manageTablesBtn) manageTablesBtn.addEventListener('click', openManageTablesModal);

    const resetBtn = main.querySelector('#btn-reset-demo');
    if (resetBtn) resetBtn.addEventListener('click', openResetDemoModal);

    main.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        viewState.filter = btn.getAttribute('data-filter');
        renderDashboard(main);
      });
    });

    const searchInput = main.querySelector('#dashboard-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        viewState.search = searchInput.value;
        const pos = searchInput.selectionStart;
        renderDashboard(main);
        const restored = main.querySelector('#dashboard-search');
        if (restored) {
          restored.focus();
          restored.setSelectionRange(pos, pos);
        }
      });
    }

    const clearFilterBtn = main.querySelector('#btn-clear-filter');
    if (clearFilterBtn) {
      clearFilterBtn.addEventListener('click', () => {
        viewState.filter = 'all';
        viewState.search = '';
        renderDashboard(main);
      });
    }

    bindTableCardActions(main);
  }

  function renderTableCardHtml(table, session, now) {
    const clubSlug = Store.getClubDisplayInfo(false).slug;
    const tablePath = Router.getTableShortPath(table.id, clubSlug);

    if (!session) {
      return `
        <article class="table-card" data-table-card="${table.id}">
          <div class="table-card__top">
            <div>
              <h2 class="table-card__title">${escapeHtml(table.label)}</h2>
              <div class="table-card__meta">${escapeHtml(table.type)} · ${escapeHtml(table.size)}</div>
            </div>
            <span class="badge badge--available"><span class="badge__dot"></span>Available</span>
          </div>
          <div class="table-card__body">
            <div class="table-card__empty">
              <span>Ready for next player</span>
              <span class="mono" style="font-size:12px;">${escapeHtml(tablePath)}</span>
            </div>
          </div>
          <div class="table-card__actions">
            <button type="button" class="btn btn--primary btn--sm btn--grow" data-action="start" data-table-id="${table.id}">
              ${icon('play')}<span>Start session</span>
            </button>
            <button type="button" class="icon-btn" data-action="open-url" data-table-id="${table.id}" title="Open customer page (${escapeHtml(tablePath)})" aria-label="Open customer page for ${escapeHtml(table.label)}">
              ${icon('external')}
            </button>
            <button type="button" class="icon-btn" data-action="qr" data-table-id="${table.id}" title="Show QR code" aria-label="Show QR code for ${escapeHtml(table.label)}">
              ${icon('qr')}
            </button>
          </div>
        </article>
      `;
    }

    const bill = Pricing.calculateBill(session.startedAt, now, session.bookedMinutes);
    const extCount = Array.isArray(session.extensions) ? session.extensions.length : 0;
    const statusBadge = bill.isOvertime
      ? `<span class="badge badge--overtime" data-live-status="${table.id}"><span class="badge__dot"></span>Overtime</span>`
      : `<span class="badge badge--inuse" data-live-status="${table.id}"><span class="badge__dot"></span>In Use</span>`;

    return `
      <article class="table-card ${bill.isOvertime ? 'table-card--overtime' : 'table-card--active'}" data-table-card="${table.id}">
        <div class="table-card__top">
          <div>
            <h2 class="table-card__title">${escapeHtml(table.label)}</h2>
            <div class="table-card__meta">${escapeHtml(table.type)} · ${escapeHtml(table.size)}</div>
          </div>
          ${statusBadge}
        </div>

        <div class="table-card__body">
          <div class="table-card__player">
            <div class="player-chip">${icon('user')}<span>${escapeHtml(session.playerName)}</span></div>
            <span class="badge badge--neutral" style="font-size:11px;">${session.startedBy === 'staff' ? 'Staff' : 'QR'} · ${escapeHtml(formatTime(session.startedAt))}</span>
          </div>

          <div class="metrics-pair">
            <div class="metric-box">
              <div class="metric-box__label">Elapsed</div>
              <div class="metric-box__val tabular" data-live-clock="${table.id}">${Pricing.formatClock(bill.elapsedMs)}</div>
            </div>
            <div class="metric-box">
              <div class="metric-box__label">Current Bill</div>
              <div class="metric-box__val metric-box__val--accent tabular" data-live-bill="${table.id}">${Pricing.formatCurrency(bill.total)}</div>
            </div>
          </div>

          <div class="progress" aria-hidden="true">
            <div class="progress__bar ${bill.isOvertime ? 'progress__bar--overtime' : ''}" data-live-progress="${table.id}" style="width:${bill.progressPct.toFixed(1)}%"></div>
          </div>
          <div class="session-submeta">
            <span data-live-remaining="${table.id}">${escapeHtml(formatRemainingText(bill))}</span>
            <span>${extCount > 0 ? `+${extCount}h ext` : '1h base'}</span>
          </div>
        </div>

        <div class="table-card__actions">
          <button type="button" class="btn btn--secondary btn--sm" data-action="extend" data-table-id="${table.id}">
            ${icon('plus')}<span>+1 hr</span>
          </button>
          <button type="button" class="btn btn--danger btn--sm btn--grow" data-action="end" data-table-id="${table.id}">
            ${icon('stop')}<span>End session</span>
          </button>
          <button type="button" class="icon-btn" data-action="open-url" data-table-id="${table.id}" title="Open customer page (${escapeHtml(tablePath)})" aria-label="Open customer page for ${escapeHtml(table.label)}">
            ${icon('external')}
          </button>
          <button type="button" class="icon-btn" data-action="qr" data-table-id="${table.id}" title="Show QR code" aria-label="Show QR code for ${escapeHtml(table.label)}">
            ${icon('qr')}
          </button>
        </div>
      </article>
    `;
  }

  function bindTableCardActions(container) {
    container.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-action');
        const tableId = parseInt(btn.getAttribute('data-table-id'), 10);
        if (action === 'start') openStartSessionModal(tableId);
        if (action === 'extend') handleExtendSession(tableId, 'staff');
        if (action === 'end') openEndSessionModal(tableId, 'staff');
        if (action === 'qr') openTableQrModal(tableId);
        if (action === 'open-url') Router.navigate(Router.getTableShortPath(tableId, Store.getClubDisplayInfo(false).slug));
      });
    });
  }

  /* ----------------------------------------------------------------------
     View 2: Session History (/history)
     ---------------------------------------------------------------------- */
  function renderHistory(main) {
    const state = Store.getState();
    const tableMap = Object.fromEntries(state.tables.map((t) => [String(t.id), t]));
    const searchLower = viewState.historySearch.trim().toLowerCase();

    const filtered = state.history.filter((rec) => {
      if (viewState.historyTableFilter !== 'all' && String(rec.tableId) !== viewState.historyTableFilter) {
        return false;
      }
      if (searchLower) {
        const tbl = tableMap[String(rec.tableId)];
        const hay = `${rec.playerName} ${tbl ? tbl.label : 'Table ' + rec.tableId}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const totalRevenue = filtered.reduce((s, r) => s + (Number(r.finalBill) || 0), 0);
    const totalDurationMs = filtered.reduce((s, r) => s + (Number(r.durationMs) || Math.max(0, r.endedAt - r.startedAt)), 0);

    main.innerHTML = `
      ${renderNoticeBanner()}

      <div class="page-header">
        <div>
          <h1 class="page-title">Session History</h1>
          <p class="page-subtitle">Completed sessions with saved timestamps and itemized billing.</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn--secondary btn--sm" id="btn-export-csv" ${filtered.length === 0 ? 'disabled' : ''}>
            ${icon('download')}<span>Export CSV</span>
          </button>
          ${
            Store.isSupabaseMode()
              ? ''
              : `<button type="button" class="btn btn--danger btn--sm" id="btn-clear-history" ${state.history.length === 0 ? 'disabled' : ''}>
                  <span>Clear history</span>
                </button>`
          }
        </div>
      </div>

      <section class="stats-grid" style="grid-template-columns: repeat(3, 1fr);" aria-label="History summary">
        <div class="stat-card">
          <div class="stat-card__label">Sessions</div>
          <div class="stat-card__value tabular">${filtered.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-card__label">Total Play Time</div>
          <div class="stat-card__value tabular">${Pricing.formatDurationShort(totalDurationMs)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-card__label">Total Billed</div>
          <div class="stat-card__value stat-card__value--accent tabular">${Pricing.formatCurrency(totalRevenue)}</div>
        </div>
      </section>

      <div class="toolbar">
        <div class="filter-pills" role="group" aria-label="Filter history by table">
          <button type="button" class="filter-pill ${viewState.historyTableFilter === 'all' ? 'is-active' : ''}" data-htable="all">All tables</button>
          ${state.tables
            .map(
              (t) =>
                `<button type="button" class="filter-pill ${viewState.historyTableFilter === String(t.id) ? 'is-active' : ''}" data-htable="${t.id}">${escapeHtml(t.label)}</button>`
            )
            .join('')}
        </div>
        <input
          type="search"
          class="search-input"
          id="history-search"
          placeholder="Search player name..."
          value="${escapeHtml(viewState.historySearch)}"
          aria-label="Search session history by player name"
        />
      </div>

      <section class="history-card">
        ${
          filtered.length === 0
            ? `<div class="empty-state">
                <p class="empty-state__title">No completed sessions found</p>
                <p>Completed sessions will appear here automatically once ended.</p>
                ${
                  state.history.length > 0
                    ? `<button type="button" class="btn btn--secondary btn--sm" id="btn-reset-hfilter">Clear filters</button>`
                    : ''
                }
              </div>`
            : `
              <div class="desktop-only data-table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Table</th>
                      <th>Player</th>
                      <th>Started</th>
                      <th>Ended</th>
                      <th>Duration</th>
                      <th>Extensions</th>
                      <th class="num">Final Bill</th>
                      <th class="num">Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filtered
                      .map((rec) => {
                        const tbl = tableMap[String(rec.tableId)];
                        const label = tbl ? tbl.label : `Table ${rec.tableId}`;
                        const extCount = Array.isArray(rec.extensions) ? rec.extensions.length : 0;
                        const dur = rec.durationMs != null ? rec.durationMs : Math.max(0, rec.endedAt - rec.startedAt);
                        return `
                          <tr>
                            <td><strong>${escapeHtml(label)}</strong></td>
                            <td>${escapeHtml(rec.playerName)}</td>
                            <td class="tabular">${escapeHtml(formatDateTime(rec.startedAt))}</td>
                            <td class="tabular">${escapeHtml(formatTime(rec.endedAt))}</td>
                            <td class="tabular">${escapeHtml(Pricing.formatDurationShort(dur))}</td>
                            <td>${extCount > 0 ? `<span class="badge badge--neutral">+${extCount}h</span>` : '—'}</td>
                            <td class="num tabular" style="font-weight:700;color:var(--accent);">${Pricing.formatCurrency(rec.finalBill)}</td>
                            <td class="num">
                              <button type="button" class="btn btn--ghost btn--sm" data-view-receipt="${escapeHtml(rec.id)}">View</button>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>

              <div class="mobile-only history-mobile-list">
                ${filtered
                  .map((rec) => {
                    const tbl = tableMap[String(rec.tableId)];
                    const label = tbl ? tbl.label : `Table ${rec.tableId}`;
                    const extCount = Array.isArray(rec.extensions) ? rec.extensions.length : 0;
                    const dur = rec.durationMs != null ? rec.durationMs : Math.max(0, rec.endedAt - rec.startedAt);
                    return `
                      <div class="history-item">
                        <div class="history-item__top">
                          <div>
                            <strong>${escapeHtml(rec.playerName)}</strong>
                            <span style="color:var(--text-muted);font-size:13px;"> · ${escapeHtml(label)}</span>
                          </div>
                          <span class="tabular" style="font-size:16px;font-weight:700;color:var(--accent);">${Pricing.formatCurrency(rec.finalBill)}</span>
                        </div>
                        <div class="history-item__meta tabular">
                          <span>${escapeHtml(formatDateTime(rec.startedAt))} – ${escapeHtml(formatTime(rec.endedAt))}</span>
                          <span>${escapeHtml(Pricing.formatDurationShort(dur))}</span>
                          ${extCount > 0 ? `<span>+${extCount}h ext</span>` : ''}
                        </div>
                        <div>
                          <button type="button" class="btn btn--secondary btn--sm" data-view-receipt="${escapeHtml(rec.id)}">View receipt</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>
    `;

    bindNoticeListeners(main);

    main.querySelectorAll('[data-htable]').forEach((btn) => {
      btn.addEventListener('click', () => {
        viewState.historyTableFilter = btn.getAttribute('data-htable');
        renderHistory(main);
      });
    });

    const searchInput = main.querySelector('#history-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        viewState.historySearch = searchInput.value;
        const pos = searchInput.selectionStart;
        renderHistory(main);
        const restored = main.querySelector('#history-search');
        if (restored) {
          restored.focus();
          restored.setSelectionRange(pos, pos);
        }
      });
    }

    const resetFilterBtn = main.querySelector('#btn-reset-hfilter');
    if (resetFilterBtn) {
      resetFilterBtn.addEventListener('click', () => {
        viewState.historyTableFilter = 'all';
        viewState.historySearch = '';
        renderHistory(main);
      });
    }

    main.querySelectorAll('[data-view-receipt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-view-receipt');
        const rec = state.history.find((r) => r.id === id);
        if (rec) openReceiptModal(rec);
      });
    });

    const exportBtn = main.querySelector('#btn-export-csv');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => exportHistoryCsv(filtered, tableMap));
    }

    const clearBtn = main.querySelector('#btn-clear-history');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        openModal({
          title: 'Clear session history?',
          subtitle: 'This removes all completed session records from this browser.',
          size: 'sm',
          bodyHtml: `<p style="margin:0;color:var(--text-secondary);font-size:14px;">Active table sessions will remain running. You cannot undo clearing history.</p>`,
          footerHtml: `
            <button type="button" class="btn btn--secondary" data-modal-close>Cancel</button>
            <button type="button" class="btn btn--danger-solid" id="confirm-clear-history">Clear history</button>
          `,
          onMount: (modal) => {
            modal.querySelector('#confirm-clear-history').addEventListener('click', async () => {
              await Store.clearHistory();
              closeModal();
              showToast('Session history cleared.', 'info');
            });
          },
        });
      });
    }
  }

  function exportHistoryCsv(records, tableMap) {
    const header = ['Session ID', 'Table', 'Player', 'Start Time', 'End Time', 'Duration (min)', 'Extensions (hrs)', 'Base (INR)', 'Extra Blocks', 'Extra (INR)', 'Final Bill (INR)', 'Started By', 'Ended By'];
    const lines = [header.join(',')];
    records.forEach((r) => {
      const tbl = tableMap[String(r.tableId)];
      const durMin = Math.round(((r.durationMs != null ? r.durationMs : r.endedAt - r.startedAt) / 60000) * 10) / 10;
      const extCount = Array.isArray(r.extensions) ? r.extensions.length : 0;
      const row = [
        r.id,
        tbl ? tbl.label : `Table ${r.tableId}`,
        r.playerName,
        new Date(r.startedAt).toISOString(),
        new Date(r.endedAt).toISOString(),
        durMin,
        extCount,
        r.baseAmount || Config.PRICING.basePrice,
        r.extraBlocks || 0,
        r.extraAmount || 0,
        r.finalBill,
        r.startedBy || 'customer',
        r.endedBy || 'customer',
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
      lines.push(row.join(','));
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `slate-and-brass-history-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('History exported as CSV.', 'success');
  }

  /* ----------------------------------------------------------------------
     View 3: QR Codes & Printable Cards (/qr)
     ---------------------------------------------------------------------- */
  function renderQrView(main) {
    const state = Store.getState();

    main.innerHTML = `
      ${renderNoticeBanner()}

      <div class="page-header">
        <div>
          <h1 class="page-title">Table QR Codes</h1>
          <p class="page-subtitle">Unique URLs and scannable offline QR codes for every table.</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn--primary btn--sm" id="btn-print-qr">
            ${icon('print')}<span>Print all cards</span>
          </button>
        </div>
      </div>

      ${
        Router.isFileProtocol
          ? `
            <div class="notice-banner no-print" role="note">
              <div class="notice-banner__content">
                <span class="notice-banner__icon">${icon('info')}</span>
                <p>
                  You opened <code>index.html</code> directly from disk, so links use <code>#/table/1</code>.
                  Run <code>python3 server.py</code> to serve clean <code>http://localhost:8000/table/1</code> URLs that work on refreshes.
                </p>
              </div>
            </div>
          `
          : ''
      }

      <section class="qr-grid">
        ${state.tables
          .map((table) => {
            const clubSlug = Store.getClubDisplayInfo(false).slug;
            const fullUrl = Router.getTableFullUrl(table.id, clubSlug);
            const shortPath = Router.getTableShortPath(table.id, clubSlug);
            const svg = QRCode.toSVG(fullUrl, { size: 176, label: `QR code for ${table.label}` });
            return `
              <article class="qr-card">
                <div>
                  <h2 class="qr-card__title">${escapeHtml(table.label)}</h2>
                  <p class="qr-card__sub">${escapeHtml(table.type)} · ${escapeHtml(table.size)} · ${Pricing.formatCurrency(Config.PRICING.basePrice)}/hr</p>
                </div>
                <div class="qr-frame">${svg}</div>
                <div class="qr-url" title="${escapeHtml(fullUrl)}">${escapeHtml(fullUrl)}</div>
                <div class="qr-card__actions">
                  <button type="button" class="btn btn--primary btn--sm btn--span2" data-open-table="${table.id}">
                    ${icon('external')}<span>Open ${escapeHtml(shortPath)}</span>
                  </button>
                  <button type="button" class="btn btn--secondary btn--sm" data-copy-url="${escapeHtml(fullUrl)}">
                    ${icon('copy')}<span>Copy URL</span>
                  </button>
                  <button type="button" class="btn btn--secondary btn--sm" data-download-qr="${table.id}">
                    ${icon('download')}<span>Save PNG</span>
                  </button>
                </div>
              </article>
            `;
          })
          .join('')}
      </section>
    `;

    bindNoticeListeners(main);

    main.querySelector('#btn-print-qr').addEventListener('click', () => window.print());

    main.querySelectorAll('[data-open-table]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = parseInt(btn.getAttribute('data-open-table'), 10);
        Router.navigate(Router.getTableShortPath(id, Store.getClubDisplayInfo(false).slug));
      });
    });

    main.querySelectorAll('[data-copy-url]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const url = btn.getAttribute('data-copy-url');
        const ok = await copyText(url);
        showToast(ok ? 'Table URL copied to clipboard.' : 'Could not copy automatically — select the URL manually.', ok ? 'success' : 'error');
      });
    });

    main.querySelectorAll('[data-download-qr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = parseInt(btn.getAttribute('data-download-qr'), 10);
        const table = Store.getTable(id);
        if (!table) return;
        downloadTableQrPng(table);
      });
    });
  }

  /* ----------------------------------------------------------------------
     View 4: Customer Table Flow (/table/:id)
     ---------------------------------------------------------------------- */
  function renderCustomerView(main, route) {
    const state = Store.getState();

    // Handle invalid or missing table IDs gracefully
    const table = route.validId ? state.tables.find((t) => Number(t.id) === Number(route.tableId)) : null;
    if (!table && Store.isSupabaseMode() && Store.isLoading()) {
      main.innerHTML = `
        <div class="customer-wrap">
          <div class="customer-card" style="text-align:center;padding:42px 24px;">
            <p class="customer-table-sub">Loading table status…</p>
          </div>
        </div>
      `;
      return;
    }
    if (!table) {
      main.innerHTML = `
        <div class="customer-wrap">
          <div class="customer-breadcrumb">
            <button type="button" class="back-link" data-nav="/">
              ${icon('arrowLeft')}<span>Staff dashboard</span>
            </button>
            <span class="url-pill">${escapeHtml(route.path)}</span>
          </div>
          <div class="customer-card" style="text-align:center;">
            <div class="receipt-check" style="background:var(--danger-soft);border-color:var(--danger-border);color:var(--danger);">
              ${icon('alert')}
            </div>
            <h1 class="customer-table-num" style="font-size:26px;">Table not found</h1>
            <p class="customer-table-sub">
              We couldn't find a table matching <code>${escapeHtml(route.path)}</code>.
              Please scan a valid table QR code or pick one below.
            </p>
            <div class="table-jump-grid">
              ${state.tables
                .map(
                  (t) =>
                    `<button type="button" class="btn btn--secondary btn--sm" data-nav="${escapeHtml(Router.getTableShortPath(t.id, route.clubSlug))}">${escapeHtml(t.label)}</button>`
                )
                .join('')}
            </div>
          </div>
        </div>
      `;
      main.querySelectorAll('[data-nav]').forEach((el) => {
        el.addEventListener('click', () => Router.navigate(el.getAttribute('data-nav')));
      });
      return;
    }

    const session = state.activeSessions[String(table.id)];

    // State C: Just ended session -> Show Final Bill / Receipt
    if (!session && viewState.lastReceipt && Number(viewState.receiptTableId) === Number(table.id)) {
      renderCustomerReceipt(main, table, viewState.lastReceipt, route);
      return;
    }

    // Clear stale receipt if someone navigated away or started again
    if (viewState.lastReceipt && Number(viewState.receiptTableId) !== Number(table.id)) {
      viewState.lastReceipt = null;
      viewState.receiptTableId = null;
    }

    // State A: Table Available -> Show Pricing + Name Form
    if (!session) {
      renderCustomerStart(main, table, route);
      return;
    }

    // State B: Table In Use -> Active Session or Occupied Guard
    renderCustomerActive(main, table, session, route);
  }

  function renderCustomerStart(main, table, route) {
    const shortPath = Router.getTableShortPath(table.id, route && route.clubSlug);

    main.innerHTML = `
      <div class="customer-wrap">
        <div class="customer-breadcrumb">
          <button type="button" class="back-link" data-nav="/">
            ${icon('arrowLeft')}<span>Staff dashboard</span>
          </button>
          <span class="url-pill">${escapeHtml(shortPath)}</span>
        </div>

        <section class="customer-card">
          <div class="customer-hero">
            <span class="badge badge--available"><span class="badge__dot"></span>Available</span>
            <h1 class="customer-table-num">${escapeHtml(table.label)}</h1>
            <p class="customer-table-sub">${escapeHtml(table.type)} · ${escapeHtml(table.size)}</p>
          </div>

          ${renderPricingBoxHtml()}

          <form id="customer-start-form" novalidate>
            <div class="field">
              <label class="field__label" for="player-name-input">Your name</label>
              <input
                type="text"
                id="player-name-input"
                class="field__input"
                name="playerName"
                placeholder="e.g. Aarav Mehta"
                autocomplete="name"
                maxlength="45"
                required
              />
              <div class="field__error" id="name-error" role="alert" style="display:none;"></div>
              <p class="field__hint">Your session timer starts the moment you tap <strong>Start playing</strong>.</p>
            </div>

            <button type="submit" class="btn btn--primary btn--lg btn--block">
              ${icon('play')}<span>Start playing</span>
            </button>
          </form>
        </section>

        <p style="text-align:center;font-size:12px;color:var(--text-muted);margin-top:16px;">
          ${
            Store.isSupabaseMode()
              ? 'Refresh anytime — your elapsed time is calculated from the server-saved start timestamp.'
              : 'Prototype note: stored locally in this browser. Refresh anytime — your elapsed time is calculated from the saved start timestamp.'
          }
        </p>
      </div>
    `;

    main.querySelector('[data-nav]').addEventListener('click', () => Router.navigate('/'));

    const form = main.querySelector('#customer-start-form');
    const input = main.querySelector('#player-name-input');
    const errEl = main.querySelector('#name-error');
    const submitBtn = form.querySelector('button[type="submit"]');

    const clearErr = () => {
      input.classList.remove('is-invalid');
      errEl.style.display = 'none';
      errEl.innerHTML = '';
    };

    const showErr = (msg) => {
      input.classList.add('is-invalid');
      errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(msg)}</span>`;
      errEl.style.display = 'flex';
      input.focus();
    };

    input.addEventListener('input', clearErr);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErr();

      if (submitBtn) submitBtn.disabled = true;
      const result = await Store.startSession(table.id, input.value, 'customer', route && route.clubSlug);
      if (submitBtn) submitBtn.disabled = false;

      if (!result.ok) {
        if (result.code === 'TABLE_OCCUPIED') {
          showToast(result.error, 'error', 5000);
          renderCustomerView(main, Router.getCurrentRoute());
          return;
        }
        showErr(result.error);
        return;
      }

      viewState.lastReceipt = null;
      viewState.receiptTableId = null;
      if (result.storageWarning) showToast(result.storageWarning, 'error');
      showToast(`Session started for ${result.session.playerName} on ${table.label}.`, 'success');
      renderCustomerView(main, Router.getCurrentRoute());
    });
  }

  function renderCustomerActive(main, table, session, route) {
    const now = Date.now();
    const bill = Pricing.calculateBill(session.startedAt, now, session.bookedMinutes);
    const shortPath = Router.getTableShortPath(table.id, route && route.clubSlug);
    const extCount = Array.isArray(session.extensions) ? session.extensions.length : 0;

    const isSupa = Store.isSupabaseMode();
    const hasToken = Store.hasCustomerToken(session.id);

    // In Supabase mode, only the device holding the session's token can extend/end it
    // (staff can always manage any table from the protected manager dashboard).
    // In Local mode, keep the existing staff-started occupied guard behavior.
    const showOccupiedGuard = isSupa
      ? !hasToken
      : session.startedBy === 'staff' && !viewState.unlockedOccupiedTables.has(session.id);

    const statusBadge = bill.isOvertime
      ? `<span class="badge badge--overtime" data-live-status="${table.id}"><span class="badge__dot"></span>Overtime</span>`
      : `<span class="badge badge--inuse" data-live-status="${table.id}"><span class="badge__dot"></span>In Use</span>`;

    if (showOccupiedGuard) {
      const otherAvailable = isSupa
        ? Store.getOtherAvailableTables()
        : Store.getState().tables.filter((t) => t.id !== table.id && !Store.getActiveSession(t.id));

      const startedByLabel = session.startedBy === 'staff' ? 'opened by staff' : 'active on another device';
      const canSelfUnlock = !isSupa;

      main.innerHTML = `
        <div class="customer-wrap">
          <div class="customer-breadcrumb">
            <button type="button" class="back-link" data-nav="/">
              ${icon('arrowLeft')}<span>Staff dashboard</span>
            </button>
            <span class="url-pill">${escapeHtml(shortPath)}</span>
          </div>

          <section class="customer-card">
            <div class="customer-hero">
              ${statusBadge}
              <h1 class="customer-table-num">${escapeHtml(table.label)}</h1>
              <p class="customer-table-sub">${escapeHtml(table.type)} · ${escapeHtml(table.size)}</p>
            </div>

            <div class="occupied-alert" role="alert">
              <p class="occupied-alert__title">${icon('alert')}<span>This table is currently occupied</span></p>
              <p>
                A session for <strong>${escapeHtml(session.playerName)}</strong> started at
                <strong>${escapeHtml(formatTime(session.startedAt))}</strong> (${startedByLabel}).
                A new player cannot start on ${escapeHtml(table.label)} until the current session ends.
              </p>
            </div>

            <div class="metrics-pair" style="margin-bottom:20px;">
              <div class="metric-box">
                <div class="metric-box__label">Elapsed Time</div>
                <div class="metric-box__val tabular" data-live-clock="${table.id}">${Pricing.formatClock(bill.elapsedMs)}</div>
              </div>
              <div class="metric-box">
                <div class="metric-box__label">Current Bill</div>
                <div class="metric-box__val metric-box__val--accent tabular" data-live-bill="${table.id}">${Pricing.formatCurrency(bill.total)}</div>
              </div>
            </div>

            <div class="stack-actions">
              ${
                canSelfUnlock
                  ? `<button type="button" class="btn btn--primary btn--lg btn--block" id="btn-unlock-session">
                      <span>This is my session — view controls</span>
                    </button>`
                  : `<p style="margin:0;font-size:12.5px;color:var(--text-muted);text-align:center;">
                      Ask club staff at the counter if you need to extend or end this session from another phone.
                    </p>`
              }
              <button type="button" class="btn btn--secondary btn--block" data-nav="/">
                <span>Back to dashboard</span>
              </button>
            </div>

            ${
              otherAvailable.length > 0
                ? `
                  <div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--border);">
                    <p style="margin:0 0 10px;font-size:13px;color:var(--text-secondary);text-align:center;">
                      Available tables right now:
                    </p>
                    <div class="table-jump-grid" style="margin-top:0;">
                      ${otherAvailable
                        .map(
                          (t) =>
                            `<button type="button" class="btn btn--secondary btn--sm" data-nav="${escapeHtml(Router.getTableShortPath(t.id, route && route.clubSlug))}">${escapeHtml(t.label)}</button>`
                        )
                        .join('')}
                    </div>
                  </div>
                `
                : ''
            }
          </section>
        </div>
      `;

      main.querySelectorAll('[data-nav]').forEach((el) => {
        el.addEventListener('click', () => Router.navigate(el.getAttribute('data-nav')));
      });
      const unlockBtn = main.querySelector('#btn-unlock-session');
      if (unlockBtn) {
        unlockBtn.addEventListener('click', () => {
          viewState.unlockedOccupiedTables.add(session.id);
          renderCustomerView(main, Router.getCurrentRoute());
        });
      }
      return;
    }

    main.innerHTML = `
      <div class="customer-wrap">
        <div class="customer-breadcrumb">
          <button type="button" class="back-link" data-nav="/">
            ${icon('arrowLeft')}<span>Staff dashboard</span>
          </button>
          <span class="url-pill">${escapeHtml(shortPath)}</span>
        </div>

        <section class="customer-card">
          <div class="customer-hero" style="margin-bottom:18px;">
            ${statusBadge}
            <h1 class="customer-table-num">${escapeHtml(table.label)}</h1>
            <p class="customer-table-sub">
              Playing as <strong style="color:var(--text);">${escapeHtml(session.playerName)}</strong>
              · Started ${escapeHtml(formatTime(session.startedAt))}
            </p>
          </div>

          <div class="live-clock-panel">
            <div class="live-clock-panel__label">Elapsed Time</div>
            <div class="live-clock-panel__time tabular" data-live-clock="${table.id}">${Pricing.formatClock(bill.elapsedMs)}</div>
            <div class="live-clock-panel__bill">
              <span class="live-clock-panel__bill-label">Current bill</span>
              <span class="live-clock-panel__bill-value tabular" data-live-bill="${table.id}">${Pricing.formatCurrency(bill.total)}</span>
            </div>
            <div class="live-breakdown tabular" data-live-breakdown="${table.id}">${escapeHtml(formatBreakdownText(bill))}</div>
          </div>

          <div class="booked-strip">
            <div class="booked-strip__row">
              <strong>Booked window: ${Math.round(bill.bookedMinutes / 60)} hr${bill.bookedMinutes > 60 ? 's' : ''}</strong>
              <span style="color:var(--text-secondary);" class="tabular">Until ${escapeHtml(formatTime(bill.bookedEndAt))}</span>
            </div>
            <div class="progress">
              <div class="progress__bar ${bill.isOvertime ? 'progress__bar--overtime' : ''}" data-live-progress="${table.id}" style="width:${bill.progressPct.toFixed(1)}%"></div>
            </div>
            <div class="booked-strip__foot">
              <span data-live-remaining="${table.id}">${escapeHtml(formatRemainingText(bill))}</span>
              <span>${extCount > 0 ? `Extended ${extCount}× (+${extCount}h)` : `Full ${Math.round(bill.bookedMinutes / 60)}h est.: ${Pricing.formatCurrency(bill.bookedFullEstimate)}`}</span>
            </div>
          </div>

          <div class="stack-actions">
            <button type="button" class="btn btn--secondary btn--lg btn--block" id="btn-extend-hour">
              ${icon('plus')}<span>Extend by 1 hour</span>
            </button>
            <button type="button" class="btn btn--danger btn--lg btn--block" id="btn-end-session">
              ${icon('stop')}<span>End session &amp; view bill</span>
            </button>
          </div>

          <p style="margin:16px 0 0;font-size:12px;color:var(--text-muted);text-align:center;">
            Rates: ${Pricing.formatCurrency(Config.PRICING.basePrice)} first hour, then
            +${Pricing.formatCurrency(Config.PRICING.extraBlockPrice)} per ${Config.PRICING.extraBlockMinutes}-min block.
            Extending reserves +60 min; you are billed strictly for elapsed time.
          </p>
        </section>
      </div>
    `;

    main.querySelector('[data-nav]').addEventListener('click', () => Router.navigate('/'));
    main.querySelector('#btn-extend-hour').addEventListener('click', () => {
      handleExtendSession(table.id, 'customer');
    });
    main.querySelector('#btn-end-session').addEventListener('click', () => {
      openEndSessionModal(table.id, 'customer');
    });
  }

  function renderCustomerReceipt(main, table, receipt, route) {
    const shortPath = Router.getTableShortPath(table.id, route && route.clubSlug);
    const durMs = receipt.durationMs != null ? receipt.durationMs : Math.max(0, receipt.endedAt - receipt.startedAt);
    const extCount = Array.isArray(receipt.extensions) ? receipt.extensions.length : 0;

    main.innerHTML = `
      <div class="customer-wrap">
        <div class="customer-breadcrumb">
          <button type="button" class="back-link" data-nav="/">
            ${icon('arrowLeft')}<span>Staff dashboard</span>
          </button>
          <span class="url-pill">${escapeHtml(shortPath)}</span>
        </div>

        <section class="customer-card">
          <div class="customer-hero">
            <div class="receipt-check">${icon('check')}</div>
            <h1 class="customer-table-num" style="font-size:28px;">Session complete</h1>
            <p class="customer-table-sub">Final bill for ${escapeHtml(table.label)} · ${escapeHtml(receipt.playerName)}</p>
          </div>

          <div class="receipt-rows">
            <div class="receipt-row">
              <span class="receipt-row__label">Table</span>
              <span class="receipt-row__val">${escapeHtml(table.label)} (${escapeHtml(table.type)})</span>
            </div>
            <div class="receipt-row">
              <span class="receipt-row__label">Player</span>
              <span class="receipt-row__val">${escapeHtml(receipt.playerName)}</span>
            </div>
            <div class="receipt-row">
              <span class="receipt-row__label">Started</span>
              <span class="receipt-row__val tabular">${escapeHtml(formatDateTime(receipt.startedAt))}</span>
            </div>
            <div class="receipt-row">
              <span class="receipt-row__label">Ended</span>
              <span class="receipt-row__val tabular">${escapeHtml(formatDateTime(receipt.endedAt))}</span>
            </div>
            <div class="receipt-row">
              <span class="receipt-row__label">Total duration</span>
              <span class="receipt-row__val tabular">${escapeHtml(Pricing.formatClock(durMs))} (${escapeHtml(Pricing.formatDurationShort(durMs))})</span>
            </div>
            ${
              extCount > 0
                ? `<div class="receipt-row">
                    <span class="receipt-row__label">Extensions reserved</span>
                    <span class="receipt-row__val">+${extCount} hour${extCount > 1 ? 's' : ''}</span>
                  </div>`
                : ''
            }
            <div class="receipt-row">
              <span class="receipt-row__label">First hour (up to 60 min)</span>
              <span class="receipt-row__val tabular">${Pricing.formatCurrency(receipt.baseAmount)}</span>
            </div>
            <div class="receipt-row">
              <span class="receipt-row__label">Extra time (${receipt.extraBlocks} × ${Config.PRICING.extraBlockMinutes}-min block${receipt.extraBlocks === 1 ? '' : 's'})</span>
              <span class="receipt-row__val tabular">${Pricing.formatCurrency(receipt.extraAmount)}</span>
            </div>
          </div>

          <div class="receipt-total">
            <span class="receipt-total__label">Final bill due</span>
            <span class="receipt-total__val tabular">${Pricing.formatCurrency(receipt.finalBill)}</span>
          </div>

          <div class="stack-actions no-print">
            <button type="button" class="btn btn--primary btn--lg btn--block" id="btn-new-session">
              ${icon('play')}<span>Start a new session</span>
            </button>
            <button type="button" class="btn btn--secondary btn--block" id="btn-print-receipt">
              ${icon('print')}<span>Print receipt</span>
            </button>
            <button type="button" class="btn btn--ghost btn--block" data-nav="/">
              <span>Back to staff dashboard</span>
            </button>
          </div>
        </section>
      </div>
    `;

    main.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        viewState.lastReceipt = null;
        viewState.receiptTableId = null;
        Router.navigate(el.getAttribute('data-nav'));
      });
    });

    main.querySelector('#btn-new-session').addEventListener('click', () => {
      viewState.lastReceipt = null;
      viewState.receiptTableId = null;
      renderCustomerView(main, Router.getCurrentRoute());
    });

    main.querySelector('#btn-print-receipt').addEventListener('click', () => window.print());
  }

  /* ----------------------------------------------------------------------
     Actions & Modals
     ---------------------------------------------------------------------- */
  function openStartSessionModal(tableId) {
    const table = Store.getTable(tableId);
    if (!table) {
      showToast(`Table ${tableId} could not be found.`, 'error');
      return;
    }

    const existing = Store.getActiveSession(tableId);
    if (existing) {
      showToast(`${table.label} is already occupied by ${existing.playerName}.`, 'error');
      renderCurrentRoute();
      return;
    }

    openModal({
      title: `Start session — ${table.label}`,
      subtitle: `${table.type} · ${table.size}`,
      bodyHtml: `
        ${renderPricingBoxHtml()}
        <form id="staff-start-form" novalidate>
          <div class="field" style="margin-bottom:4px;">
            <label class="field__label" for="staff-player-name">Player name</label>
            <input
              type="text"
              id="staff-player-name"
              class="field__input"
              placeholder="e.g. Rohan Kapoor"
              maxlength="45"
              autocomplete="off"
              required
            />
            <div class="field__error" id="staff-name-error" role="alert" style="display:none;"></div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn--secondary" data-modal-close>Cancel</button>
        <button type="submit" form="staff-start-form" class="btn btn--primary">${icon('play')}<span>Start session</span></button>
      `,
      onMount: (modal) => {
        const input = modal.querySelector('#staff-player-name');
        const form = modal.querySelector('#staff-start-form');
        const errEl = modal.querySelector('#staff-name-error');
        setTimeout(() => input.focus(), 50);

        input.addEventListener('input', () => {
          input.classList.remove('is-invalid');
          errEl.style.display = 'none';
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const submitBtn = modal.querySelector('button[type="submit"]');
          if (submitBtn) submitBtn.disabled = true;
          const result = await Store.startSession(tableId, input.value, 'staff');
          if (submitBtn) submitBtn.disabled = false;
          if (!result.ok) {
            input.classList.add('is-invalid');
            errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(result.error)}</span>`;
            errEl.style.display = 'flex';
            if (result.code === 'TABLE_OCCUPIED') {
              showToast(result.error, 'error');
            }
            return;
          }
          closeModal();
          if (result.storageWarning) showToast(result.storageWarning, 'error');
          showToast(`Started ${table.label} for ${result.session.playerName}.`, 'success');
        });
      },
    });
  }

  async function handleExtendSession(tableId, byRole) {
    const table = Store.getTable(tableId);
    const result = await Store.extendSession(tableId, byRole);
    if (!result.ok) {
      showToast(result.error, 'error');
      return;
    }
    const bookedEnd = result.session.startedAt + result.session.bookedMinutes * 60 * 1000;
    const label = table ? table.label : `Table ${tableId}`;
    if (result.storageWarning) showToast(result.storageWarning, 'error');
    showToast(
      `${label} extended by 1 hour — booked until ${formatTime(bookedEnd)}.`,
      'success',
      4200
    );
  }

  function openEndSessionModal(tableId, endedBy) {
    const table = Store.getTable(tableId);
    const session = Store.getActiveSession(tableId);
    if (!table || !session) {
      showToast(`No active session found on Table ${tableId}.`, 'error');
      renderCurrentRoute();
      return;
    }

    const bill = Pricing.calculateBill(session.startedAt, Date.now(), session.bookedMinutes);

    openModal({
      title: `End session — ${table.label}`,
      subtitle: `${session.playerName} · Started ${formatTime(session.startedAt)}`,
      size: 'sm',
      bodyHtml: `
        <div class="receipt-rows" style="margin-bottom:14px;">
          <div class="receipt-row">
            <span class="receipt-row__label">Elapsed time</span>
            <span class="receipt-row__val tabular" data-modal-live-clock="${table.id}">${Pricing.formatClock(bill.elapsedMs)}</span>
          </div>
          <div class="receipt-row">
            <span class="receipt-row__label">First hour</span>
            <span class="receipt-row__val tabular">${Pricing.formatCurrency(bill.baseAmount)}</span>
          </div>
          <div class="receipt-row">
            <span class="receipt-row__label">Extra 5-min blocks</span>
            <span class="receipt-row__val tabular" data-modal-live-extra="${table.id}">${bill.extraBlocks} × ${Pricing.formatCurrency(Config.PRICING.extraBlockPrice)} (${Pricing.formatCurrency(bill.extraAmount)})</span>
          </div>
        </div>
        <div class="receipt-total" style="margin-bottom:0;">
          <span class="receipt-total__label">Final bill due</span>
          <span class="receipt-total__val tabular" data-modal-live-bill="${table.id}">${Pricing.formatCurrency(bill.total)}</span>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn--secondary" data-modal-close>Keep playing</button>
        <button type="button" class="btn btn--danger-solid" id="confirm-end-session">End session</button>
      `,
      onMount: (modal) => {
        const confirmBtn = modal.querySelector('#confirm-end-session');
        confirmBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          const res = await Store.endSession(tableId, endedBy);
          confirmBtn.disabled = false;
          closeModal();
          if (!res.ok) {
            showToast(res.error, 'error');
            return;
          }
          if (res.storageWarning) showToast(res.storageWarning, 'error');
          showToast(
            `${table.label} ended — Final bill: ${Pricing.formatCurrency(res.receipt.finalBill)}.`,
            'success'
          );

          const route = Router.getCurrentRoute();
          if (route.name === 'table' && Number(route.tableId) === Number(tableId)) {
            viewState.lastReceipt = res.receipt;
            viewState.receiptTableId = tableId;
            renderCurrentRoute();
          } else {
            openReceiptModal(res.receipt);
          }
        });
      },
    });
  }

  function openReceiptModal(receipt) {
    const table = Store.getTable(receipt.tableId);
    const tableLabel = table ? table.label : `Table ${receipt.tableId}`;
    const durMs = receipt.durationMs != null ? receipt.durationMs : Math.max(0, receipt.endedAt - receipt.startedAt);
    const extCount = Array.isArray(receipt.extensions) ? receipt.extensions.length : 0;

    openModal({
      title: `Receipt — ${tableLabel}`,
      subtitle: `${receipt.playerName} · Completed session`,
      size: 'sm',
      bodyHtml: `
        <div class="receipt-rows" style="margin-bottom:14px;">
          <div class="receipt-row">
            <span class="receipt-row__label">Started</span>
            <span class="receipt-row__val tabular">${escapeHtml(formatDateTime(receipt.startedAt))}</span>
          </div>
          <div class="receipt-row">
            <span class="receipt-row__label">Ended</span>
            <span class="receipt-row__val tabular">${escapeHtml(formatDateTime(receipt.endedAt))}</span>
          </div>
          <div class="receipt-row">
            <span class="receipt-row__label">Duration</span>
            <span class="receipt-row__val tabular">${escapeHtml(Pricing.formatClock(durMs))} (${escapeHtml(Pricing.formatDurationShort(durMs))})</span>
          </div>
          ${
            extCount > 0
              ? `<div class="receipt-row">
                  <span class="receipt-row__label">Extensions</span>
                  <span class="receipt-row__val">+${extCount}h reserved</span>
                </div>`
              : ''
          }
          <div class="receipt-row">
            <span class="receipt-row__label">First hour</span>
            <span class="receipt-row__val tabular">${Pricing.formatCurrency(receipt.baseAmount)}</span>
          </div>
          <div class="receipt-row">
            <span class="receipt-row__label">Extra (${receipt.extraBlocks || 0} × ${Config.PRICING.extraBlockMinutes}-min)</span>
            <span class="receipt-row__val tabular">${Pricing.formatCurrency(receipt.extraAmount || 0)}</span>
          </div>
        </div>
        <div class="receipt-total" style="margin-bottom:0;">
          <span class="receipt-total__label">Total billed</span>
          <span class="receipt-total__val tabular">${Pricing.formatCurrency(receipt.finalBill)}</span>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn--secondary" data-modal-close>Close</button>
      `,
    });
  }

  function openTableQrModal(tableId) {
    const table = Store.getTable(tableId);
    if (!table) return;
    const clubSlug = Store.getClubDisplayInfo(false).slug;
    const fullUrl = Router.getTableFullUrl(table.id, clubSlug);
    const shortPath = Router.getTableShortPath(table.id, clubSlug);
    const svg = QRCode.toSVG(fullUrl, { size: 220, label: `QR code for ${table.label}` });

    openModal({
      title: `${table.label} QR Code`,
      subtitle: `${table.type} · ${table.size}`,
      size: 'sm',
      bodyHtml: `
        <div style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;">
          <div class="qr-frame">${svg}</div>
          <div class="qr-url" title="${escapeHtml(fullUrl)}">${escapeHtml(fullUrl)}</div>
          <p style="margin:0;font-size:12.5px;color:var(--text-secondary);">
            Customers scan this code to open <code>${escapeHtml(shortPath)}</code>, enter their name, and start their timer.
          </p>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn--secondary btn--sm" id="modal-copy-url">${icon('copy')}<span>Copy URL</span></button>
        <button type="button" class="btn btn--secondary btn--sm" id="modal-save-qr">${icon('download')}<span>Save PNG</span></button>
        <button type="button" class="btn btn--primary btn--sm" id="modal-open-table">${icon('external')}<span>Open page</span></button>
      `,
      onMount: (modal) => {
        modal.querySelector('#modal-copy-url').addEventListener('click', async () => {
          const ok = await copyText(fullUrl);
          showToast(ok ? 'Table URL copied.' : 'Could not copy URL.', ok ? 'success' : 'error');
        });
        modal.querySelector('#modal-save-qr').addEventListener('click', () => downloadTableQrPng(table));
        modal.querySelector('#modal-open-table').addEventListener('click', () => {
          closeModal();
          Router.navigate(shortPath);
        });
      },
    });
  }

  function downloadTableQrPng(table) {
    try {
      const clubInfo = Store.getClubDisplayInfo(false);
      const fullUrl = Router.getTableFullUrl(table.id, clubInfo.slug);
      const dataUrl = QRCode.toCardPNG(
        fullUrl,
        `${clubInfo.name} — ${table.label}`,
        `${table.type} · ${Pricing.formatCurrency(Config.PRICING.basePrice)}/hr then +${Pricing.formatCurrency(Config.PRICING.extraBlockPrice)}/5m`
      );
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `table-${table.id}-qr.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(`Saved QR card for ${table.label}.`, 'success');
    } catch (err) {
      showToast('Could not generate PNG image in this browser.', 'error');
    }
  }

  function openAddTableModal() {
    const state = Store.getState();
    const nextNum = state.tables.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;

    openModal({
      title: 'Add new table',
      subtitle: 'Choose Snooker or Pool and select or type any table size',
      size: 'sm',
      bodyHtml: `
        <form id="add-table-form" novalidate>
          <div class="field">
            <label class="field__label" for="add-table-label">Table name</label>
            <input type="text" id="add-table-label" class="field__input" value="Table ${nextNum}" maxlength="40" required />
          </div>
          <div class="field">
            <label class="field__label" for="add-table-type">Table type</label>
            <select id="add-table-type" class="field__input">
              <option value="Snooker">Snooker</option>
              <option value="Pool" selected>Pool</option>
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="add-table-size-preset">Table size</label>
            <select id="add-table-size-preset" class="field__input">
              <option value="9 ft American" selected>9 ft American</option>
              <option value="8 ft Classic">8 ft Classic</option>
              <option value="7 ft Bar Box">7 ft Bar Box</option>
              <option value="12 ft Full-Size">12 ft Full-Size (Snooker)</option>
              <option value="12 ft Match Grade">12 ft Match Grade (Snooker)</option>
              <option value="10 ft">10 ft</option>
              <option value="__custom__">Custom size…</option>
            </select>
          </div>
          <div class="field" id="custom-size-wrap" style="display:none;">
            <label class="field__label" for="add-table-custom-size">Custom size</label>
            <input type="text" id="add-table-custom-size" class="field__input" placeholder="e.g. 9 ft Tournament or 6 ft" maxlength="40" />
          </div>
          <div class="field__error" id="add-table-error" role="alert" style="display:none;"></div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn--secondary" data-modal-close>Cancel</button>
        <button type="submit" form="add-table-form" class="btn btn--primary" id="btn-confirm-add-table">${icon('plus')}<span>Add table</span></button>
      `,
      onMount: (modal) => {
        const form = modal.querySelector('#add-table-form');
        const labelInput = modal.querySelector('#add-table-label');
        const typeSelect = modal.querySelector('#add-table-type');
        const sizePreset = modal.querySelector('#add-table-size-preset');
        const customWrap = modal.querySelector('#custom-size-wrap');
        const customInput = modal.querySelector('#add-table-custom-size');
        const errEl = modal.querySelector('#add-table-error');
        const submitBtn = modal.querySelector('#btn-confirm-add-table');

        typeSelect.addEventListener('change', () => {
          if (sizePreset.value === '__custom__') return;
          sizePreset.value = typeSelect.value === 'Snooker' ? '12 ft Full-Size' : '9 ft American';
        });

        sizePreset.addEventListener('change', () => {
          const isCustom = sizePreset.value === '__custom__';
          customWrap.style.display = isCustom ? 'block' : 'none';
          if (isCustom) setTimeout(() => customInput.focus(), 30);
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errEl.style.display = 'none';
          const chosenSize = sizePreset.value === '__custom__' ? customInput.value : sizePreset.value;
          submitBtn.disabled = true;
          const res = await Store.addTable({
            label: labelInput.value,
            type: typeSelect.value,
            size: chosenSize,
          });
          submitBtn.disabled = false;
          if (!res.ok) {
            errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(res.error)}</span>`;
            errEl.style.display = 'flex';
            return;
          }
          closeModal();
          showToast(`${res.table.label} (${res.table.type} · ${res.table.size}) added.`, 'success');
        });
      },
    });
  }

  function openManageTablesModal() {
    const state = Store.getState();
    const activeMap = state.activeSessions || {};

    openModal({
      title: 'Manage tables',
      subtitle: `${state.tables.length} active table${state.tables.length === 1 ? '' : 's'} in this room`,
      bodyHtml: `
        <div class="manage-tables-list">
          ${state.tables
            .map((t) => {
              const inUse = Boolean(activeMap[String(t.id)]);
              return `
                <div class="manage-table-row">
                  <div class="manage-table-row__info">
                    <div class="manage-table-row__title">${escapeHtml(t.label)}</div>
                    <div class="manage-table-row__sub">${escapeHtml(t.type)} · ${escapeHtml(t.size)} · #${t.id}</div>
                  </div>
                  ${
                    inUse
                      ? `<span class="badge badge--inuse">In Use</span>`
                      : `<button type="button" class="btn btn--danger btn--sm" data-remove-table="${t.id}" aria-label="Remove ${escapeHtml(t.label)}">
                          ${icon('trash')}<span>Remove</span>
                        </button>`
                  }
                </div>
              `;
            })
            .join('')}
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn--secondary" data-modal-close>Done</button>
        <button type="button" class="btn btn--primary" id="btn-modal-add-table">${icon('plus')}<span>Add table</span></button>
      `,
      onMount: (modal) => {
        modal.querySelector('#btn-modal-add-table').addEventListener('click', () => {
          closeModal();
          openAddTableModal();
        });

        modal.querySelectorAll('[data-remove-table]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = parseInt(btn.getAttribute('data-remove-table'), 10);
            const tbl = Store.getTable(id);
            btn.disabled = true;
            const res = await Store.removeTable(id);
            if (!res.ok) {
              btn.disabled = false;
              showToast(res.error, 'error');
              return;
            }
            showToast(`${tbl ? tbl.label : 'Table ' + id} removed.`, 'info');
            openManageTablesModal();
          });
        });
      },
    });
  }

  function openResetDemoModal() {
    openModal({
      title: 'Reset demo data?',
      subtitle: 'Restore the 6 sample tables, 2 active sessions, and sample history.',
      size: 'sm',
      bodyHtml: `<p style="margin:0;color:var(--text-secondary);font-size:14px;">This replaces any sessions you created in this browser's local storage with fresh sample data.</p>`,
      footerHtml: `
        <button type="button" class="btn btn--secondary" data-modal-close>Cancel</button>
        <button type="button" class="btn btn--primary" id="confirm-reset-demo">Reset data</button>
      `,
      onMount: (modal) => {
        modal.querySelector('#confirm-reset-demo').addEventListener('click', async () => {
          viewState.lastReceipt = null;
          viewState.receiptTableId = null;
          viewState.unlockedOccupiedTables.clear();
          await Store.resetDemoData();
          closeModal();
          showToast('Sample tables and demo sessions restored.', 'success');
        });
      },
    });
  }

  /* ----------------------------------------------------------------------
     Live 1-second Timestamp Ticker (No Counter Drift!)
     ---------------------------------------------------------------------- */
  function updateLiveMetrics() {
    const state = Store.getState();
    const now = Date.now();
    const active = state.activeSessions || {};

    // Update KPI revenue figures if visible
    const runningRev = getRunningRevenue(active, now);
    const todayCollected = getTodayCompletedRevenue(state.history);
    document.querySelectorAll('[data-live-running-rev]').forEach((el) => {
      el.textContent = `${Pricing.formatCurrency(runningRev)} running`;
    });
    document.querySelectorAll('[data-live-today-total]').forEach((el) => {
      el.textContent = Pricing.formatCurrency(todayCollected + runningRev);
    });

    // Update each active session's live elements
    Object.values(active).forEach((sess) => {
      const id = sess.tableId;
      const bill = Pricing.calculateBill(sess.startedAt, now, sess.bookedMinutes);

      document.querySelectorAll(`[data-live-clock="${id}"]`).forEach((el) => {
        el.textContent = Pricing.formatClock(bill.elapsedMs);
      });
      document.querySelectorAll(`[data-live-bill="${id}"]`).forEach((el) => {
        el.textContent = Pricing.formatCurrency(bill.total);
      });
      document.querySelectorAll(`[data-live-breakdown="${id}"]`).forEach((el) => {
        el.textContent = formatBreakdownText(bill);
      });
      document.querySelectorAll(`[data-live-remaining="${id}"]`).forEach((el) => {
        el.textContent = formatRemainingText(bill);
      });
      document.querySelectorAll(`[data-live-progress="${id}"]`).forEach((el) => {
        el.style.width = `${bill.progressPct.toFixed(1)}%`;
        el.classList.toggle('progress__bar--overtime', bill.isOvertime);
      });
      document.querySelectorAll(`[data-live-status="${id}"]`).forEach((el) => {
        if (bill.isOvertime && !el.classList.contains('badge--overtime')) {
          el.className = 'badge badge--overtime';
          el.innerHTML = `<span class="badge__dot"></span>Overtime`;
          const card = document.querySelector(`[data-table-card="${id}"]`);
          if (card) {
            card.classList.remove('table-card--active');
            card.classList.add('table-card--overtime');
          }
        }
      });

      // Also update end-session modal if open for this table
      document.querySelectorAll(`[data-modal-live-clock="${id}"]`).forEach((el) => {
        el.textContent = Pricing.formatClock(bill.elapsedMs);
      });
      document.querySelectorAll(`[data-modal-live-bill="${id}"]`).forEach((el) => {
        el.textContent = Pricing.formatCurrency(bill.total);
      });
      document.querySelectorAll(`[data-modal-live-extra="${id}"]`).forEach((el) => {
        el.textContent = `${bill.extraBlocks} × ${Pricing.formatCurrency(Config.PRICING.extraBlockPrice)} (${Pricing.formatCurrency(bill.extraAmount)})`;
      });
    });
  }

  /* ----------------------------------------------------------------------
     Manager Sign-In Gate (Supabase Mode Only)
     ---------------------------------------------------------------------- */
  function renderManagerAuthGate(main) {
    const auth = Store.getAuthState();

    if (auth.loading) {
      main.innerHTML = `
        <div class="customer-wrap">
          <section class="customer-card" style="text-align:center;padding:42px 24px;">
            <p class="customer-table-sub">Checking manager session…</p>
          </section>
        </div>
      `;
      return;
    }

    if (auth.user && !auth.isStaff) {
      main.innerHTML = `
        <div class="customer-wrap">
          <section class="customer-card" style="text-align:center;">
            <div class="receipt-check" style="background:var(--danger-soft);border-color:var(--danger-border);color:var(--danger);">
              ${icon('lock')}
            </div>
            <h1 class="customer-table-num" style="font-size:24px;">Access restricted</h1>
            <p class="customer-table-sub" style="margin-bottom:18px;">
              Signed in as <strong>${escapeHtml(auth.user.email || 'user')}</strong>.
              ${escapeHtml(auth.error || 'Your account is not listed in club_staff for this club.')}
            </p>
            <button type="button" class="btn btn--secondary btn--block" id="btn-auth-signout">
              ${icon('logOut')}<span>Sign out</span>
            </button>
          </section>
        </div>
      `;
      main.querySelector('#btn-auth-signout').addEventListener('click', () => Store.signOut());
      return;
    }

    const isRegister = viewState.authMode === 'register';

    main.innerHTML = `
      <div class="customer-wrap">
        <section class="customer-card">
          <div class="customer-hero" style="margin-bottom:18px;">
            <div class="receipt-check" style="background:var(--accent-soft);border-color:var(--accent-border);color:var(--accent);">
              ${icon('lock')}
            </div>
            <h1 class="customer-table-num" style="font-size:26px;">${isRegister ? 'Register New Club' : 'Manager &amp; Staff Sign In'}</h1>
            <p class="customer-table-sub">${isRegister ? 'Create your owner login &amp; tables in Supabase' : 'Protected by Supabase Auth &amp; Row Level Security'}</p>
          </div>

          <div class="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button type="button" class="nav-tab ${!isRegister ? 'is-active' : ''}" id="tab-auth-signin" role="tab" aria-selected="${!isRegister}">Sign In</button>
            <button type="button" class="nav-tab ${isRegister ? 'is-active' : ''}" id="tab-auth-register" role="tab" aria-selected="${isRegister}">Register</button>
          </div>

          ${
            isRegister
              ? `
                <form id="manager-register-form" novalidate>
                  <div class="field">
                    <label class="field__label" for="reg-club-name">Club / Room Name</label>
                    <input type="text" id="reg-club-name" class="field__input" placeholder="e.g. Slate &amp; Brass — Room 2" maxlength="60" required />
                  </div>
                  <div class="auth-grid-2">
                    <div class="field">
                      <label class="field__label" for="reg-snooker">Snooker tables</label>
                      <input type="number" id="reg-snooker" class="field__input tabular" min="0" max="30" value="3" required />
                    </div>
                    <div class="field">
                      <label class="field__label" for="reg-pool">Pool tables</label>
                      <input type="number" id="reg-pool" class="field__input tabular" min="0" max="30" value="3" required />
                    </div>
                  </div>
                  <div class="field">
                    <label class="field__label" for="reg-email">Owner Email</label>
                    <input type="email" id="reg-email" class="field__input" placeholder="owner@yourclub.com" autocomplete="email" required />
                  </div>
                  <div class="field">
                    <label class="field__label" for="reg-password">Password (min 6 chars)</label>
                    <input type="password" id="reg-password" class="field__input" placeholder="••••••••" autocomplete="new-password" required />
                    <div class="field__error" id="auth-error" role="alert" style="display:none;"></div>
                    <div class="field__hint" id="auth-info" style="display:none;color:var(--ok);"></div>
                  </div>
                  <button type="submit" class="btn btn--primary btn--lg btn--block" id="auth-submit-btn">
                    <span>Register &amp; create club</span>
                  </button>
                </form>
              `
              : `
                <form id="manager-signin-form" novalidate>
                  <div class="field">
                    <label class="field__label" for="auth-email">Email</label>
                    <input type="email" id="auth-email" class="field__input" placeholder="manager@yourclub.com" autocomplete="email" required />
                  </div>
                  <div class="field">
                    <label class="field__label" for="auth-password">Password</label>
                    <input type="password" id="auth-password" class="field__input" placeholder="••••••••" autocomplete="current-password" required />
                    <div class="field__error" id="auth-error" role="alert" style="display:none;"></div>
                  </div>
                  <button type="submit" class="btn btn--primary btn--lg btn--block" id="auth-submit-btn">
                    <span>Sign in to dashboard</span>
                  </button>
                </form>
              `
          }

          <p style="margin:16px 0 0;font-size:12px;color:var(--text-muted);text-align:center;">
            Players scanning a table QR code (e.g. <code>/table/1</code>) do not need to sign in.
          </p>
        </section>
      </div>
    `;

    main.querySelector('#tab-auth-signin').addEventListener('click', () => {
      if (viewState.authMode !== 'signin') {
        viewState.authMode = 'signin';
        renderManagerAuthGate(main);
      }
    });
    main.querySelector('#tab-auth-register').addEventListener('click', () => {
      if (viewState.authMode !== 'register') {
        viewState.authMode = 'register';
        renderManagerAuthGate(main);
      }
    });

    const errEl = main.querySelector('#auth-error');
    const submitBtn = main.querySelector('#auth-submit-btn');

    if (isRegister) {
      const regForm = main.querySelector('#manager-register-form');
      const clubInput = main.querySelector('#reg-club-name');
      const snookerInput = main.querySelector('#reg-snooker');
      const poolInput = main.querySelector('#reg-pool');
      const emailInput = main.querySelector('#reg-email');
      const passInput = main.querySelector('#reg-password');
      const infoEl = main.querySelector('#auth-info');

      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        infoEl.style.display = 'none';
        submitBtn.disabled = true;
        try {
          const res = await Store.registerClubOwner({
            email: emailInput.value,
            password: passInput.value,
            clubName: clubInput.value,
            snookerCount: snookerInput.value,
            poolCount: poolInput.value,
          });
          if (!res.ok) {
            errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(res.error)}</span>`;
            errEl.style.display = 'flex';
            return;
          }
          if (res.needsEmailConfirmation) {
            infoEl.textContent = `Confirmation email sent to ${res.email}. Click the link in your inbox, then sign in to finish opening your club.`;
            infoEl.style.display = 'block';
            showToast('Check your email to confirm your account.', 'info', 6000);
            return;
          }
          showToast(`Club "${res.club ? res.club.name : 'New Club'}" created!`, 'success');
        } catch (err) {
          errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(err && err.message ? err.message : 'Registration failed.')}</span>`;
          errEl.style.display = 'flex';
        } finally {
          submitBtn.disabled = false;
        }
      });
      return;
    }

    const form = main.querySelector('#manager-signin-form');
    const emailInput = main.querySelector('#auth-email');
    const passInput = main.querySelector('#auth-password');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      submitBtn.disabled = true;
      try {
        const res = await Store.signIn(emailInput.value, passInput.value);
        if (!res.ok) {
          errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(res.error)}</span>`;
          errEl.style.display = 'flex';
          return;
        }
        showToast('Signed in to Slate & Brass.', 'success');
      } catch (err) {
        errEl.innerHTML = `${icon('alert')}<span>${escapeHtml(err && err.message ? err.message : 'Sign in failed.')}</span>`;
        errEl.style.display = 'flex';
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  /* ----------------------------------------------------------------------
     Main Render & Boot
     ---------------------------------------------------------------------- */
  function syncRouteData() {
    if (!Store.isSupabaseMode()) return;
    const route = Router.getCurrentRoute();
    if (route.name === 'table' && route.validId) {
      Store.loadCustomerTable(route.tableId, route.clubSlug);
    } else if (Store.getAuthState().isStaff) {
      Store.loadStaffDashboard({ silent: true });
    }
  }

  function renderCurrentRoute() {
    renderHeader();
    renderFooter();
    const main = document.getElementById('app-main');
    if (!main) return;

    const route = Router.getCurrentRoute();
    const isStaffRoute = route.name === 'dashboard' || route.name === 'history' || route.name === 'qr';

    if (isStaffRoute && Store.isSupabaseMode()) {
      const auth = Store.getAuthState();
      if (auth.loading || !auth.user || !auth.isStaff) {
        renderManagerAuthGate(main);
        return;
      }
      if (Store.isLoading() && Store.getState().tables.length === 0) {
        main.innerHTML = `
          <div class="customer-wrap">
            <section class="customer-card" style="text-align:center;padding:42px 24px;">
              <p class="customer-table-sub">Loading club tables &amp; live sessions…</p>
            </section>
          </div>
        `;
        return;
      }
    }

    if (route.name === 'dashboard') {
      renderDashboard(main);
    } else if (route.name === 'history') {
      renderHistory(main);
    } else if (route.name === 'qr') {
      renderQrView(main);
    } else if (route.name === 'table') {
      renderCustomerView(main, route);
    } else {
      main.innerHTML = `
        <div class="customer-wrap">
          <div class="customer-card" style="text-align:center;">
            <h1 class="customer-table-num" style="font-size:28px;">Page not found</h1>
            <p class="customer-table-sub">The route <code>${escapeHtml(route.path)}</code> doesn't exist.</p>
            <div style="margin-top:20px;">
              <button type="button" class="btn btn--primary" id="btn-go-home">Go to Tables Dashboard</button>
            </div>
          </div>
        </div>
      `;
      main.querySelector('#btn-go-home').addEventListener('click', () => Router.navigate('/'));
    }
  }

  function init() {
    // Re-render when route changes or data updates (including cross-tab / Realtime sync)
    Router.onChange(() => {
      closeModal();
      syncRouteData();
      renderCurrentRoute();
    });

    Store.subscribe(() => {
      // Preserve focus when typing inside a form input (e.g. player name modal or start form)
      const activeEl = document.activeElement;
      const isTyping = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
      if (!isTyping) {
        renderCurrentRoute();
      } else {
        updateLiveMetrics();
      }
    });

    syncRouteData();
    renderCurrentRoute();

    if (viewState.tickIntervalId) clearInterval(viewState.tickIntervalId);
    viewState.tickIntervalId = setInterval(updateLiveMetrics, 1000);

    // Lightweight background refresh on /table/:id in Supabase mode so staff-ended sessions reflect
    if (Store.isSupabaseMode()) {
      setInterval(() => {
        const route = Router.getCurrentRoute();
        if (route.name === 'table' && route.validId) {
          Store.loadCustomerTable(route.tableId, route.clubSlug);
        }
      }, 10000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
