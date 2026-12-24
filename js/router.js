/**
 * Dual-mode client-side router.
 *
 * - When served over HTTP (e.g. `python3 server.py`), uses clean History API paths
 *   such as `/`, `/history`, `/qr`, and `/table/1`.
 * - When opened directly from disk (`file://`), uses hash URLs such as
 *   `#/`, `#/history`, `#/qr`, and `#/table/1` so links and reloads always work.
 * - Also accepts `?table=1` or `#/table/1` in either mode.
 */
(function (global) {
  'use strict';

  const CueClub = (global.CueClub = global.CueClub || {});

  const isFileProtocol = global.location.protocol === 'file:';
  const listeners = new Set();

  function parsePath(rawPath) {
    const cleaned = String(rawPath || '/')
      .replace(/^#/, '')
      .split('?')[0]
      .replace(/\/+$/, '') || '/';

    if (cleaned === '/' || cleaned === '/dashboard' || cleaned === '/index.html') {
      return { name: 'dashboard', tableId: null, path: '/' };
    }
    if (cleaned === '/history') {
      return { name: 'history', tableId: null, path: '/history' };
    }
    if (cleaned === '/qr' || cleaned === '/qr-codes') {
      return { name: 'qr', tableId: null, path: '/qr' };
    }

    const tableMatch = cleaned.match(/^\/table\/([^/]+)$/);
    if (tableMatch) {
      const rawId = decodeURIComponent(tableMatch[1]);
      const parsedId = /^\d+$/.test(rawId) ? parseInt(rawId, 10) : NaN;
      return {
        name: 'table',
        tableId: Number.isFinite(parsedId) ? parsedId : rawId,
        validId: Number.isFinite(parsedId) && parsedId > 0,
        path: `/table/${rawId}`,
      };
    }

    return { name: 'notfound', tableId: null, path: cleaned };
  }

  function getCurrentRoute() {
    // Support ?table=1 query shortcut anywhere
    const params = new URLSearchParams(global.location.search);
    const queryTable = params.get('table');
    if (queryTable) {
      return parsePath(`/table/${encodeURIComponent(queryTable)}`);
    }

    // Prefer hash route when present (always used in file:// mode)
    const hash = global.location.hash;
    if (hash && hash.startsWith('#/')) {
      return parsePath(hash.slice(1));
    }

    if (isFileProtocol) {
      return { name: 'dashboard', tableId: null, path: '/' };
    }

    return parsePath(global.location.pathname);
  }

  function navigate(path, options) {
    const targetPath = path.startsWith('/') ? path : '/' + path;
    const replace = options && options.replace;

    if (isFileProtocol) {
      const nextHash = '#' + targetPath;
      if (replace) {
        global.location.replace(nextHash);
      } else if (global.location.hash !== nextHash) {
        global.location.hash = nextHash;
      } else {
        notify();
      }
    } else {
      const currentFull = global.location.pathname + global.location.search + global.location.hash;
      if (replace) {
        global.history.replaceState({}, '', targetPath);
      } else if (currentFull !== targetPath) {
        global.history.pushState({}, '', targetPath);
      }
      notify();
    }
    global.scrollTo({ top: 0, behavior: 'auto' });
  }

  function getHref(path) {
    const normalized = path.startsWith('/') ? path : '/' + path;
    return isFileProtocol ? '#' + normalized : normalized;
  }

  function getTableShortPath(tableId) {
    return `/table/${tableId}`;
  }

  /**
   * Builds the full URL encoded inside each table's QR code.
   * Uses clean `/table/:id` when served via HTTP, or hash fallback on file://.
   */
  function getTableFullUrl(tableId) {
    const shortPath = getTableShortPath(tableId);
    if (isFileProtocol) {
      const base = global.location.href.split('#')[0].split('?')[0];
      return `${base}#${shortPath}`;
    }
    return `${global.location.origin}${shortPath}`;
  }

  function notify() {
    const route = getCurrentRoute();
    listeners.forEach((fn) => fn(route));
  }

  function onChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  global.addEventListener('popstate', notify);
  global.addEventListener('hashchange', notify);

  CueClub.Router = {
    isFileProtocol,
    getCurrentRoute,
    navigate,
    getHref,
    getTableShortPath,
    getTableFullUrl,
    onChange,
  };
})(window);
