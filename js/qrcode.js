/**
 * Self-contained QR Code generator (ISO/IEC 18004, Byte mode, ECC Level M, v1-v10).
 *
 * Works 100% offline with zero external CDN dependencies.
 * Outputs crisp scalable SVG markup or draws onto a Canvas for PNG download.
 *
 * In production, QR codes printed on table tents can point to your deployed
 * HTTPS domain (e.g., https://yourclub.com/table/1).
 */
(function (global) {
  'use strict';

  const CueClub = (global.CueClub = global.CueClub || {});

  // GF(256) exp/log tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      EXP[i] = EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEC(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const buf = new Uint8Array(data.length + ecCount);
    buf.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = buf[i];
      if (coef !== 0) {
        for (let j = 1; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return buf.slice(data.length);
  }

  // ISO/IEC 18004 ECC Level M parameters for versions 1..10:
  // [ecPerBlock, group1Blocks, group1DataCW, group2Blocks, group2DataCW]
  const VERSION_M = [
    null,
    [10, 1, 16, 0, 0],   // v1: 16 data, 10 ec = 26
    [16, 1, 28, 0, 0],   // v2: 28 data, 16 ec = 44
    [26, 1, 44, 0, 0],   // v3: 44 data, 26 ec = 70
    [18, 2, 32, 0, 0],   // v4: 64 data, 36 ec = 100
    [24, 2, 43, 0, 0],   // v5: 86 data, 48 ec = 134
    [16, 4, 27, 0, 0],   // v6: 108 data, 64 ec = 172
    [18, 4, 31, 0, 0],   // v7: 124 data, 72 ec = 196
    [22, 2, 38, 2, 39],  // v8: 154 data, 88 ec = 242
    [22, 3, 36, 2, 37],  // v9: 182 data, 110 ec = 292
    [26, 4, 43, 1, 44],  // v10: 216 data, 130 ec = 346
  ];

  // Alignment pattern center coordinates (ISO/IEC 18004 Table E.1)
  const ALIGN_POS = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
  ];

  // ECC Level M format indicator bits = 00
  const ECC_M_BITS = 0;

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) {
        bytes.push(c);
      } else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(bytes);
  }

  function chooseVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const [, g1b, g1d, g2b, g2d] = VERSION_M[v];
      const totalDataBytes = g1b * g1d + g2b * g2d;
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + byteLen * 8;
      if (neededBits <= totalDataBytes * 8) {
        return v;
      }
    }
    throw new Error('QR payload is too long for supported versions (max ~213 bytes).');
  }

  function buildCodewords(bytes, version) {
    const [ecPerBlock, g1b, g1d, g2b, g2d] = VERSION_M[version];
    const totalDataCW = g1b * g1d + g2b * g2d;

    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // Byte mode indicator (0100)
    pushBits(0b0100, 4);
    // Character count indicator
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    // Data bytes
    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }

    const totalDataBits = totalDataCW * 8;
    // Terminator (up to 4 zero bits)
    const termLen = Math.min(4, totalDataBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCW = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataCW.push(byte);
    }

    // Pad codewords alternating 0xEC, 0x11
    let padToggle = true;
    while (dataCW.length < totalDataCW) {
      dataCW.push(padToggle ? 0xec : 0x11);
      padToggle = !padToggle;
    }

    // Split into blocks and compute EC codewords
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1b; i++) {
      const blk = new Uint8Array(dataCW.slice(offset, offset + g1d));
      offset += g1d;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeEC(blk, ecPerBlock));
    }
    for (let i = 0; i < g2b; i++) {
      const blk = new Uint8Array(dataCW.slice(offset, offset + g2d));
      offset += g2d;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeEC(blk, ecPerBlock));
    }

    // Interleave data codewords
    const result = [];
    const maxDataLen = Math.max(g1d, g2d);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) result.push(blk[i]);
      }
    }
    // Interleave EC codewords
    for (let i = 0; i < ecPerBlock; i++) {
      for (const blk of ecBlocks) {
        result.push(blk[i]);
      }
    }
    return result;
  }

  function bchFormatBits(eccBits, maskPattern) {
    const data = (eccBits << 3) | maskPattern;
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) {
        rem ^= poly << (i - 10);
      }
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function bchVersionBits(version) {
    let rem = version << 12;
    const poly = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) {
        rem ^= poly << (i - 12);
      }
    }
    return (version << 12) | rem;
  }

  function createMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, val) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      modules[r][c] = val ? 1 : 0;
      reserved[r][c] = 1;
    }

    function placeFinder(top, left) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = top + r;
          const cc = left + c;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
          const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setFunc(rr, cc, inOuter && (onBorder || inCenter));
        }
      }
    }

    // Finder patterns + separators
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Alignment patterns
    const centers = ALIGN_POS[version];
    for (let i = 0; i < centers.length; i++) {
      for (let j = 0; j < centers.length; j++) {
        const cr = centers[i];
        const cc = centers[j];
        // Skip overlaps with the three finder patterns
        const isTopLeft = i === 0 && j === 0;
        const isTopRight = i === 0 && j === centers.length - 1;
        const isBottomLeft = i === centers.length - 1 && j === 0;
        if (isTopLeft || isTopRight || isBottomLeft) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const val = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(cr + dr, cc + dc, val);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const dark = i % 2 === 0;
      if (!reserved[6][i]) setFunc(6, i, dark);
      if (!reserved[i][6]) setFunc(i, 6, dark);
    }

    // Dark module
    setFunc(4 * version + 9, 8, true);

    // Reserve format information areas
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        if (!reserved[8][i]) setFunc(8, i, false);
        if (!reserved[i][8]) setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      if (!reserved[8][i]) setFunc(8, i, false);
    }
    for (let i = size - 7; i < size; i++) {
      if (!reserved[i][8]) setFunc(i, 8, false);
    }

    // Version info for versions >= 7
    if (version >= 7) {
      const vBits = bchVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setFunc(r, c, bit);
        setFunc(c, r, bit);
      }
    }

    return { size, modules, reserved };
  }

  function applyFormatBits(modules, size, maskPattern) {
    const bits = bchFormatBits(ECC_M_BITS, maskPattern);
    // First copy (around top-left finder)
    for (let i = 0; i <= 5; i++) modules[8][i] = (bits >>> (14 - i)) & 1;
    modules[8][7] = (bits >>> 8) & 1;
    modules[8][8] = (bits >>> 7) & 1;
    modules[7][8] = (bits >>> 6) & 1;
    for (let i = 0; i <= 5; i++) modules[5 - i][8] = (bits >>> (5 - i)) & 1;

    // Second copy (top-right and bottom-left)
    for (let i = 0; i <= 6; i++) modules[size - 1 - i][8] = (bits >>> (14 - i)) & 1;
    for (let i = 0; i <= 7; i++) modules[8][size - 8 + i] = (bits >>> (7 - i)) & 1;
  }

  function placeDataBits(modules, reserved, size, codewords) {
    const bits = [];
    for (const cw of codewords) {
      for (let b = 7; b >= 0; b--) bits.push((cw >>> b) & 1);
    }
    let idx = 0;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--; // Skip vertical timing pattern column
      for (let step = 0; step < size; step++) {
        const row = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!reserved[row][c]) {
            modules[row][c] = idx < bits.length ? bits[idx++] : 0;
          }
        }
      }
      upward = !upward;
    }
  }

  function maskFn(pattern, r, c) {
    switch (pattern) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function penaltyScore(modules, size) {
    let score = 0;

    // Rule 1: Runs of 5+ same-color modules
    for (let r = 0; r < size; r++) {
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === modules[r][c - 1]) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (modules[r][c] === modules[r - 1][c]) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }

    // Rule 2: 2x2 blocks of same color
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (
          modules[r][c + 1] === v &&
          modules[r + 1][c] === v &&
          modules[r + 1][c + 1] === v
        ) {
          score += 3;
        }
      }
    }

    // Rule 3: Finder-like patterns
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true;
        let m2 = true;
        for (let k = 0; k < 11; k++) {
          if (modules[r][c + k] !== p1[k]) m1 = false;
          if (modules[r][c + k] !== p2[k]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) score += 40;
      }
    }
    for (let c = 0; c < size; c++) {
      for (let r = 0; r <= size - 11; r++) {
        let m1 = true;
        let m2 = true;
        for (let k = 0; k < 11; k++) {
          if (modules[r + k][c] !== p1[k]) m1 = false;
          if (modules[r + k][c] !== p2[k]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) score += 40;
      }
    }

    // Rule 4: Dark/light balance
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) darkCount += modules[r][c];
    }
    const pct = (darkCount * 100) / (size * size);
    const prev5 = Math.floor(Math.abs(pct - 50) / 5);
    score += prev5 * 10;

    return score;
  }

  /**
   * Generates a QR matrix for the given text string.
   */
  function encode(text) {
    const bytes = utf8Bytes(String(text || ''));
    const version = chooseVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const base = createMatrix(version);
    placeDataBits(base.modules, base.reserved, base.size, codewords);

    let bestScore = Infinity;
    let bestModules = null;
    let bestMask = 0;

    for (let m = 0; m < 8; m++) {
      const candidate = base.modules.map((row) => new Uint8Array(row));
      for (let r = 0; r < base.size; r++) {
        for (let c = 0; c < base.size; c++) {
          if (!base.reserved[r][c] && maskFn(m, r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      applyFormatBits(candidate, base.size, m);
      const sc = penaltyScore(candidate, base.size);
      if (sc < bestScore) {
        bestScore = sc;
        bestModules = candidate;
        bestMask = m;
      }
    }

    return {
      version,
      size: base.size,
      mask: bestMask,
      modules: bestModules,
    };
  }

  /**
   * Returns a crisp inline SVG string with a 4-module quiet zone.
   */
  function toSVG(text, options) {
    const opts = options || {};
    const quiet = typeof opts.margin === 'number' ? opts.margin : 4;
    const fg = opts.darkColor || '#111214';
    const bg = opts.lightColor || '#ffffff';
    const sizePx = opts.size || 200;
    const label = opts.label || 'QR Code';

    const qr = encode(text);
    const total = qr.size + quiet * 2;
    let pathD = '';

    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          pathD += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
      `width="${sizePx}" height="${sizePx}" role="img" aria-label="${label.replace(/"/g, '&quot;')}" ` +
      `shape-rendering="crispEdges">` +
      `<rect width="${total}" height="${total}" fill="${bg}" />` +
      `<path d="${pathD}" fill="${fg}" />` +
      `</svg>`
    );
  }

  /**
   * Renders a downloadable PNG data URL with table label styling via Canvas.
   */
  function toCardPNG(text, title, subtitle) {
    const qr = encode(text);
    const scale = 10;
    const quiet = 4;
    const qrPx = (qr.size + quiet * 2) * scale;
    const pad = 40;
    const headerH = 74;
    const footerH = 56;
    const width = qrPx + pad * 2;
    const height = qrPx + headerH + footerH + pad;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#111214';
    ctx.textAlign = 'center';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(title, width / 2, 46);

    ctx.fillStyle = '#6b7280';
    ctx.font = '500 16px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(subtitle, width / 2, 72);

    const startX = pad + quiet * scale;
    const startY = headerH + 12 + quiet * scale;
    ctx.fillStyle = '#111214';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect(startX + c * scale, startY + r * scale, scale, scale);
        }
      }
    }

    ctx.fillStyle = '#374151';
    ctx.font = '500 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(text, width / 2, height - 24);

    return canvas.toDataURL('image/png');
  }

  CueClub.QRCode = {
    encode,
    toSVG,
    toCardPNG,
  };
})(window);
