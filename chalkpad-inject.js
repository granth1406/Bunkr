/* ------------------------------------------------------------------
   Chalkpad reader for Bunkr.  v2

   This file is never loaded by Bunkr itself. The app reads it as text
   and runs it inside the in-app browser, on the college portal, after
   each page load. It looks for the attendance grid, turns every row
   into { subject, code, semester, held, attended }, and hands them
   back to the app through the in-app browser bridge
   (window.mobileApp.postMessage).

   Nothing is typed, clicked or submitted. It only reads tables that
   are already on the page, and it may follow an "Attendance" link the
   portal itself renders, so the app lands on the grid on its own.

   Two layouts:
     cuiet.codebrigade.in   the current portal, grid id #masterGridTable
     the older Interface    #attendanceResultDiv table (punjab.chitkara)

   Columns are matched by their header text, never by a fixed index,
   with the old Chalkpad positions as the last resort.

   v2 also:
     - reads every attendance-looking table on the page and merges them,
       so a grid split across tables still comes back whole
     - keeps the semester of each row (a semester column, else the
       semester the page itself states)
     - says "login required" the moment it sees a password box, so a
       silent run can stop instead of waiting out its timeout
     - follows an attendance link when the grid is not on this page
     - stays quiet (no toasts) when the app opened it hidden
   ------------------------------------------------------------------ */
(function () {
  'use strict';

  var VERSION = 2;
  var AUTO = window.__bunkrAutoSync === true;
  var RUN = typeof window.__bunkrRun === 'string' ? window.__bunkrRun : '';
  var MAX_TRIES = AUTO ? 50 : 18; // ~30s hidden, ~11s on screen
  var RETRY_MS = 600;

  var tries = 0;
  var finished = false;
  var pageAnnounced = false;

  /* ---------- text helpers ---------- */

  function clean(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function cellText(cell) {
    if (!cell) return '';
    // A cell can hold its label in a nested element (link, span, nobr).
    return clean(cell.innerText || cell.textContent);
  }

  function toNumber(value) {
    var text = String(value == null ? '' : value).replace(/[^0-9.\-]/g, '');
    if (text === '' || text === '-' || text === '.') return null;
    var number = parseFloat(text);
    return isFinite(number) ? number : null;
  }

  function normalizeSemester(value) {
    var text = clean(value);
    if (!text) return '';
    var match = text.match(/(?:sem(?:ester)?|term)?\s*[-:.]?\s*(\d{1,2})\s*(?:st|nd|rd|th)?/i);
    if (match) return String(parseInt(match[1], 10));
    return text.slice(0, 24);
  }

  /* ---------- header matching ----------
     Each field lists its patterns best-first. A label is scored by how
     early a pattern matched and how far left the column sits, so
     "Subject Name" beats "Faculty Name" for the subject column.        */

  var PATTERNS = {
    code: [/^subject\s*code$/, /^paper\s*code$/, /^course\s*code$/, /code/, /^sub\.?\s*code$/],
    name: [
      /^(subject|paper|course)\s*(name|title|description)$/,
      /^(subject|paper|course)\b/,
      /title/,
      /^subject$/,
      /name/
    ],
    attended: [/^present$/, /^attended$/, /^classes\s*attended$/, /^lectures?\s*attended$/, /present/, /attend/, /^atd\.?$/, /^p$/],
    held: [
      /^classes\s*held$/,
      /^lectures?\s*held$/,
      /^total\s*(classes\s*)?held$/,
      /held/,
      /^delivered$/,
      /deliver/,
      /^conducted$/,
      /^total\s*(lectures?|classes?)$/,
      /^lectures?$/,
      /^total$/
    ],
    percent: [/^%$/, /%\s*$/, /percent/, /^attendance$/, /attendance\s*%/],
    semester: [/^sem(ester)?\s*(no|number|name)?$/, /^sem(ester)?\b/, /^term$/, /semester/]
  };

  var BLOCK = {
    // a label that matches these is never used for the field
    name: /code|faculty|teacher|staff|semester|sem\b|term/,
    attended: /%|percent|attendance/,
    held: /attend|present|%|percent|leave/,
    percent: /held|present|attend/,
    code: /name|title|faculty/,
    semester: /subject|paper|code|name|faculty/
  };

  function matchScore(field, label) {
    label = String(label || '').toLowerCase();
    if (!label) return 0;
    if (BLOCK[field] && BLOCK[field].test(label) && field !== 'percent') {
      // a blocked label can still win for the field it clearly belongs to
      // only when no pattern matches at all, so just drop it here
      if (!PATTERNS[field].some(function (re) { return re.test(label); })) return 0;
    }
    for (var i = 0; i < PATTERNS[field].length; i++) {
      if (PATTERNS[field][i].test(label)) return 100 - i * 10;
    }
    return 0;
  }

  function resolveColumns(labels) {
    var map = {};
    var taken = {};
    ['code', 'name', 'attended', 'held', 'percent', 'semester'].forEach(function (field) {
      var best = null;
      labels.forEach(function (label, index) {
        if (taken[index]) return;
        var text = String(label || '').toLowerCase();
        var score = matchScore(field, text);
        if (score <= 0) return;
        if (BLOCK[field] && field !== 'percent' && BLOCK[field].test(text)) return;
        score += Math.max(0, 12 - index); // earlier columns win ties
        if (!best || score > best.score) best = { index: index, score: score };
      });
      if (best) {
        map[field] = best.index;
        taken[best.index] = true;
      }
    });
    return map;
  }

  /* ---------- row reading ---------- */

  function looksLikeHeader(labels) {
    var hits = 0;
    labels.forEach(function (label) {
      if (/subject|paper|course|present|attend|held|deliver|percent|%|code|lecture/i.test(label)) hits++;
    });
    return hits >= 2;
  }

  function parseTable(table) {
    var rows = [];
    var warnings = [];
    if (!table || !table.rows) return { rows: rows, warnings: warnings, mapped: false };

    var headerLabels = null;
    var headerAt = -1;
    for (var r = 0; r < Math.min(table.rows.length, 4); r++) {
      var probe = [];
      for (var c = 0; c < table.rows[r].cells.length; c++) probe.push(cellText(table.rows[r].cells[c]));
      if (probe.length >= 3 && looksLikeHeader(probe)) {
        headerLabels = probe;
        headerAt = r;
        break;
      }
    }

    var map = headerLabels ? resolveColumns(headerLabels) : {};
    var mapped = map.attended != null && map.held != null;

    if (!mapped) {
      // Old Chalkpad positions, read off the live grid: attended is the
      // seventh cell, delivered the tenth. Only used when the header row
      // could not be read.
      map.attended = 6;
      map.held = 9;
      warnings.push('Column headers not recognised, fell back to the old Chalkpad column order.');
    }

    var firstDataRow = headerAt >= 0 ? headerAt + 1 : 0;

    for (var i = firstDataRow; i < table.rows.length; i++) {
      var row = table.rows[i];
      if (!row.cells || row.cells.length < 4) continue;
      var cells = [];
      for (var j = 0; j < row.cells.length; j++) cells.push(cellText(row.cells[j]));

      var subject = clean(map.name != null ? cells[map.name] : cells[2]);
      if (!subject) continue;
      if (/^(total|grand\s*total|overall|summary)\b/i.test(subject)) continue;

      var attended = toNumber(map.attended != null ? cells[map.attended] : null);
      var held = toNumber(map.held != null ? cells[map.held] : null);
      if (held == null || attended == null) continue;
      if (held <= 0 || attended < 0 || attended > held) continue;

      var code = clean(map.code != null ? cells[map.code] : '');
      var shownPercent = map.percent != null ? toNumber(cells[map.percent]) : null;
      var computed = Math.round((attended / held) * 100);

      if (shownPercent != null && Math.abs(shownPercent - computed) > 5) {
        warnings.push('Portal shows ' + shownPercent + '% for ' + subject + ' but the counts give ' + computed + '%.');
      }

      rows.push({
        subject: subject,
        code: code,
        semester: map.semester != null ? normalizeSemester(cells[map.semester]) : '',
        held: held,
        attended: attended,
        percent: shownPercent
      });
    }

    if (rows.length && headerLabels && map.name != null) {
      var nameHeader = headerLabels[map.name] || '';
      if (!/subject|paper|course|title|name/i.test(nameHeader)) {
        warnings.push('Subject column header was "' + nameHeader + '".');
      }
    }

    return { rows: rows, warnings: warnings, mapped: mapped };
  }

  /* ---------- finding the grid ---------- */

  function candidateTables() {
    var list = [];
    var seen = [];

    function add(table, source) {
      if (!table || seen.indexOf(table) !== -1) return;
      seen.push(table);
      list.push({ table: table, source: source });
    }

    var current = document.querySelector('#masterGridTable');
    add(current, 'masterGridTable');

    var legacy = document.querySelector('#attendanceResultDiv table');
    add(legacy, 'interface');

    var all = document.querySelectorAll('table');
    for (var i = 0; i < all.length; i++) add(all[i], 'table');

    return list;
  }

  /* ---------- the semester the page is on ----------
     A grid usually carries the semester in its own header ("5th
     Semester"), in a <select>, or in a cell. Read it so rows from an
     older semester never overwrite the current one.                    */

  function pageSemester() {
    var selects = document.querySelectorAll('select');
    for (var i = 0; i < selects.length; i++) {
      var options = selects[i].options || [];
      var semOptions = 0;
      for (var j = 0; j < options.length; j++) {
        if (/sem|term/i.test(options[j].text || '')) semOptions++;
      }
      if (semOptions >= 2) {
        var chosen = selects[i].options[selects[i].selectedIndex];
        if (chosen && /sem|term|[0-9]/i.test(chosen.text || '')) return normalizeSemester(chosen.text);
      }
    }

    // textContent, not innerText: a hidden webview has no layout, and
    // innerText comes back empty there. Scripts and styles are dropped so
    // this file's own source cannot be mistaken for page text.
    var body = '';
    if (document.body) {
      var copy = document.body.cloneNode(true);
      var junk = copy.querySelectorAll('script,style,noscript,template');
      for (var n = 0; n < junk.length; n++) junk[n].remove();
      body = clean((copy.textContent || '').slice(0, 20000));
    }
    var match = body.match(/\bsemester\s*[-:.]?\s*([0-9]{1,2}|[IVX]{1,4})\b/i);
    if (!match) match = body.match(/\b([0-9]{1,2})\s*(?:st|nd|rd|th)\s+semester\b/i);
    if (match) return normalizeSemester(match[1]);
    return '';
  }

  /* ---------- login page? ---------- */

  function looksLikeLogin() {
    if (document.querySelector('input[type="password"]')) return true;
    return /(login|signin|sign-in|logon)/i.test(location.pathname + location.search);
  }

  /* ---------- follow the portal's own attendance link ---------- */

  function attendanceHref() {
    var links = document.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      var href = link.href || '';
      if (!/^https?:/i.test(href)) continue;
      if (href.indexOf(location.origin) !== 0) continue;
      var label = clean(link.textContent) + ' ' + href;
      if (!/attendance/i.test(label)) continue;
      if (/#$/.test(href)) continue;
      return href;
    }
    return null;
  }

  function maybeNavigate() {
    if (/attendance/i.test(location.href)) return false;
    var href = attendanceHref();
    if (!href) return false;
    try {
      if (sessionStorage.getItem('__bunkrNavigated') === '1') return false;
      sessionStorage.setItem('__bunkrNavigated', '1');
    } catch (e) { /* private mode, just go */ }
    location.assign(href);
    return true;
  }

  /* ---------- collect every row on the page ---------- */

  function collect() {
    var candidates = candidateTables();
    var rows = [];
    var warnings = [];
    var sources = [];
    var byKey = {};
    var mappedAny = false;

    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];
      var parsed = parseTable(candidate.table);
      if (!parsed.rows.length) continue;
      // A random table on the page is only trusted when its headers say
      // what it is. The two known grids keep the positional fallback.
      if (!parsed.mapped && candidate.source === 'table') continue;

      if (sources.indexOf(candidate.source) === -1) sources.push(candidate.source);
      if (parsed.mapped) mappedAny = true;
      parsed.warnings.forEach(function (warning) {
        if (warnings.indexOf(warning) === -1) warnings.push(warning);
      });

      for (var r = 0; r < parsed.rows.length; r++) {
        var row = parsed.rows[r];
        var key = (row.subject + '|' + row.semester).toLowerCase();
        var seen = byKey[key];
        if (seen) {
          // same subject twice (two tables, or two rows): keep the fuller one
          if (row.held > seen.held) {
            for (var k = 0; k < rows.length; k++) {
              if (rows[k] === seen) { rows[k] = row; break; }
            }
            byKey[key] = row;
          }
          continue;
        }
        byKey[key] = row;
        rows.push(row);
      }
    }

    if (!rows.length) return null;

    var semester = pageSemester();
    if (semester) {
      rows.forEach(function (row) { if (!row.semester) row.semester = semester; });
    }

    var semesters = [];
    rows.forEach(function (row) {
      if (row.semester && semesters.indexOf(row.semester) === -1) semesters.push(row.semester);
    });

    return {
      type: 'bunkr-chalkpad',
      version: VERSION,
      status: 'ok',
      run: RUN,
      source: sources[0] || 'table',
      sources: sources,
      mapped: mappedAny,
      semester: semester,
      semesters: semesters,
      rows: rows,
      warnings: warnings,
      url: location.href,
      at: new Date().toISOString()
    };
  }

  /* ---------- talking back to Bunkr ---------- */

  function toast(message, tone) {
    if (AUTO) return; // a hidden webview has nobody to talk to
    try {
      var old = document.getElementById('__bunkrToast');
      if (old) old.remove();
      var box = document.createElement('div');
      box.id = '__bunkrToast';
      box.setAttribute('style', [
        'position:fixed', 'left:12px', 'right:12px', 'bottom:16px', 'z-index:2147483647',
        'padding:12px 14px', 'border-radius:10px',
        'background:rgba(7,9,11,0.96)', 'border:1px solid ' + (tone === 'bad' ? 'rgba(255,93,106,0.5)' : 'rgba(34,217,255,0.45)'),
        'color:#e9f1f5', 'font:500 13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif',
        'box-shadow:0 10px 30px rgba(0,0,0,0.5)', 'text-align:center'
      ].join(';'));
      box.textContent = message;
      (document.body || document.documentElement).appendChild(box);
      setTimeout(function () { if (box.parentNode) box.remove(); }, 4500);
    } catch (e) { /* a toast must never break the read */ }
  }

  function post(payload) {
    var bridge = window.mobileApp;
    if (!bridge || typeof bridge.postMessage !== 'function') {
      toast('Bunkr could not reach the app. Go back to Bunkr and try again.', 'bad');
      return false;
    }
    try {
      bridge.postMessage({ detail: payload });
      return true;
    } catch (e) {
      toast('Bunkr could not pass the table back. Try again.', 'bad');
      return false;
    }
  }

  function announcePage() {
    if (pageAnnounced) return;
    pageAnnounced = true;
    post({
      type: 'bunkr-chalkpad',
      version: VERSION,
      status: 'page',
      run: RUN,
      url: location.href,
      login: looksLikeLogin(),
      tables: document.querySelectorAll('table').length,
      at: new Date().toISOString()
    });
  }

  function run() {
    if (finished) return;
    announcePage();

    var payload = collect();
    if (payload) {
      finished = true;
      window.__bunkrChalkpadPayload = payload;
      if (post(payload)) {
        toast('Bunkr read ' + payload.rows.length + ' subjects. Go back to Bunkr to see them.');
      }
      return;
    }

    if (looksLikeLogin()) {
      finished = true;
      post({
        type: 'bunkr-chalkpad',
        version: VERSION,
        status: 'login-required',
        run: RUN,
        url: location.href,
        at: new Date().toISOString()
      });
      return;
    }

    if (maybeNavigate()) return; // the next page load runs this again

    tries++;
    if (tries < MAX_TRIES) {
      setTimeout(run, RETRY_MS);
      return;
    }

    finished = true;
    window.__bunkrChalkpadPayload = null;
    post({
      type: 'bunkr-chalkpad',
      version: VERSION,
      status: 'no-table',
      run: RUN,
      url: location.href,
      at: new Date().toISOString()
    });
    toast('Bunkr could not find the attendance table on this page.', 'bad');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
