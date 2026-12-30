/* ------------------------------------------------------------------
   Bunkr - Chalkpad import (app side)  v2

   Two ways in, one reader:

   1. Automatic. On app open, and every few hours after that, Bunkr opens
      the college portal in a hidden in-app browser, reads the attendance
      grid and closes it. Nothing is shown unless something changed.
   2. Manual. The "Import from Chalkpad" button opens the portal where he
      can see it. That is also the fallback the moment the portal asks him
      to sign in again, because the session lives in the in-app browser
      and only he can renew it.

   Nothing is stored: no password, no session of ours, no server. The
   portal keeps its own login in the in-app browser, the way a phone
   browser keeps you signed in.

   Rows land in the same localStorage key the rest of Bunkr uses
   ("attendance"), matched by subject (and semester when the portal says
   which one), so a second import updates numbers instead of duplicating
   subjects. Every row of every import, all semesters included, is also
   kept in "bunkrAttendanceAll".
   ------------------------------------------------------------------ */
(function () {
  'use strict';

  var PORTAL = 'https://cuiet.codebrigade.in/';
  var SYNC_KEY = 'bunkrChalkpad';
  var HISTORY_KEY = 'bunkrAttendanceAll';
  var ALLOWED_HOSTS = ['codebrigade.in', 'chitkara.edu.in', 'chitkara.in'];

  var AUTO_GAP_MS = 6 * 60 * 60 * 1000;      // normal cadence
  var AUTO_RETRY_MS = 30 * 60 * 1000;        // first retry after a failed run
  var AUTO_MAX_RETRY_MS = 6 * 60 * 60 * 1000;
  var AUTO_TICK_MS = 10 * 60 * 1000;         // how often the app checks whether it is due
  var AUTO_WATCHDOG_MS = 45000;              // a hidden run gives up after this
  var STALE_MS = 3 * 60 * 60 * 1000;         // a fresh import means the app can skip a run

  var pluginRef = null;
  var injectCode = null;
  var webviewId = null;
  var listenersReady = false;
  var busy = false;
  var runMode = null;
  var runToken = '';
  var watchdog = null;
  var ticker = null;

  /* ---------- the native plugin ---------- */

  function plugin() {
    if (pluginRef) return pluginRef;
    var capacitor = window.Capacitor;
    var candidate = capacitor && capacitor.Plugins && capacitor.Plugins.InAppBrowser;
    if (candidate && typeof candidate.openWebView === 'function') {
      pluginRef = candidate;
      return pluginRef;
    }
    return null;
  }

  /* ---------- the card under the log form ---------- */

  var bar = document.createElement('div');
  bar.className = 'cp-bar';
  bar.innerHTML = [
    '<div class="cp-auto">',
    '  <label class="cp-switch">',
    '    <input type="checkbox" id="cpAutoToggle" checked>',
    '    <span>Auto import</span>',
    '  </label>',
    '  <span class="cp-status" id="cpAutoStatus">-</span>',
    '  <button type="button" class="cp-link" id="cpSyncNow">Sync now</button>',
    '</div>',
    '<button type="button" class="btn cp-btn" id="cpImportBtn">',
    '<i class="bi bi-box-arrow-in-down"></i> Import from Chalkpad',
    '</button>',
    '<p class="cp-note" id="cpImportNote">Opens the college portal inside Bunkr. You sign in there, Bunkr reads the attendance table. No password is saved.</p>'
  ].join('');

  function mount() {
    var form = document.querySelector('#entry .form-card');
    if (!form) return;
    var anchor = form.querySelector('.progress-row');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(bar, anchor.nextSibling);
    else form.appendChild(bar);

    document.getElementById('cpImportBtn').addEventListener('click', openPortal);
    document.getElementById('cpSyncNow').addEventListener('click', function () { syncNow(); });

    var toggle = document.getElementById('cpAutoToggle');
    toggle.checked = autoEnabled();
    toggle.addEventListener('change', function () {
      var stamp = readStamp() || {};
      stamp.auto = toggle.checked;
      if (toggle.checked) {
        stamp.lastAutoAt = null;      // turning it back on should try once
        stamp.autoFails = 0;
        stamp.hiddenBlocked = false;
      }
      writeStamp(stamp);
      paintStatus();
      if (toggle.checked) startAuto('toggle');
    });

    document.body.insertAdjacentHTML('beforeend', [
      '<div class="cp-backdrop" id="cpBackdrop" hidden>',
      '  <div class="cp-sheet" role="dialog" aria-modal="true" aria-labelledby="cpSheetTitle">',
      '    <div class="cp-sheet-head">',
      '      <p class="cp-eyebrow" id="cpSheetEyebrow">Chalkpad</p>',
      '      <h2 class="cp-sheet-title" id="cpSheetTitle">Imported</h2>',
      '      <button type="button" class="cp-x" id="cpSheetClose" aria-label="Close">&times;</button>',
      '    </div>',
      '    <p class="cp-summary" id="cpSummary"></p>',
      '    <ul class="cp-rows" id="cpRows"></ul>',
      '    <p class="cp-warn" id="cpWarn" hidden></p>',
      '    <div class="cp-actions"><button type="button" class="btn btn-primary" id="cpSheetDone">Done</button></div>',
      '  </div>',
      '</div>'
    ].join(''));

    document.getElementById('cpSheetClose').addEventListener('click', hideSheet);
    document.getElementById('cpSheetDone').addEventListener('click', hideSheet);
    document.getElementById('cpBackdrop').addEventListener('click', function (event) {
      if (event.target && event.target.id === 'cpBackdrop') hideSheet();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') hideSheet();
    });

    paintStatus();
    startTicker();
    scheduleAuto('boot');
  }

  /* ---------- what Bunkr remembers about the last import ---------- */

  function readStamp() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_KEY)) || null;
    } catch (e) {
      return null;
    }
  }

  function writeStamp(stamp) {
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(stamp || {}));
    } catch (e) { /* storage full, nothing to do */ }
  }

  function autoEnabled() {
    var stamp = readStamp();
    return !stamp || stamp.auto !== false;
  }

  function relTime(value) {
    if (!value) return 'never';
    var then = Date.parse(value);
    if (!isFinite(then)) return 'never';
    var diff = Date.now() - then;
    if (diff < 0) {
      var ahead = -diff;
      if (ahead < 60 * 60 * 1000) return 'in ' + Math.max(1, Math.round(ahead / 60000)) + ' min';
      return 'in ' + Math.round(ahead / 3600000) + ' h';
    }
    if (diff < 45000) return 'just now';
    if (diff < 60 * 60 * 1000) return Math.round(diff / 60000) + ' min ago';
    if (diff < 26 * 60 * 60 * 1000) return Math.round(diff / 3600000) + ' h ago';
    return Math.round(diff / (24 * 3600000)) + ' days ago';
  }

  function autoGap(stamp) {
    var fails = (stamp && stamp.autoFails) || 0;
    if (!fails) return AUTO_GAP_MS;
    var gap = AUTO_RETRY_MS * Math.pow(2, fails - 1);
    return Math.min(gap, AUTO_MAX_RETRY_MS);
  }

  function nextAutoAt(stamp) {
    if (!stamp || !stamp.at || stamp.auto === false) return null;
    if (stamp.needsSignIn || stamp.hiddenBlocked) return null;
    var last = Date.parse(stamp.lastAutoAt || stamp.at);
    if (!isFinite(last)) return null;
    return new Date(last + autoGap(stamp)).toISOString();
  }

  function autoDue(stamp) {
    if (!stamp || !stamp.at) return false;        // never imported: no session to reuse
    if (stamp.auto === false) return false;
    if (stamp.needsSignIn || stamp.hiddenBlocked) return false;
    var last = Date.parse(stamp.lastAutoAt || stamp.at);
    if (!isFinite(last)) return true;
    return Date.now() - last >= autoGap(stamp);
  }

  function paintStatus() {
    var status = document.getElementById('cpAutoStatus');
    var toggle = document.getElementById('cpAutoToggle');
    var button = document.getElementById('cpImportBtn');
    var note = document.getElementById('cpImportNote');
    if (!status) return;

    var stamp = readStamp();
    if (toggle) toggle.checked = autoEnabled();

    var text;
    if (!stamp || !stamp.at) {
      text = 'First import is manual. After that it keeps itself up to date.';
    } else if (stamp.auto === false) {
      text = 'Off. Last import ' + relTime(stamp.at) + '.';
    } else if (stamp.needsSignIn) {
      text = 'Chalkpad wants a sign-in again. Tap Import.';
    } else if (stamp.hiddenBlocked) {
      text = 'The portal will not read in the background. Tap Import.';
    } else {
      text = 'Checked ' + relTime(stamp.lastAutoAt || stamp.at);
      if (stamp.count) text += ' - ' + stamp.count + ' subjects';
      var next = nextAutoAt(stamp);
      if (next && Date.parse(next) > Date.now()) text += ' - next ' + relTime(next);
    }
    status.textContent = text;

    if (button) {
      button.classList.toggle('cp-btn--alert', !!(stamp && stamp.needsSignIn));
    }
    if (note) {
      if (stamp && stamp.needsSignIn) {
        note.textContent = 'The portal wants a fresh sign-in. Tap Import, sign in there once, and auto import picks up again. No password is saved.';
      } else if (stamp && stamp.at) {
        note.textContent = 'Runs on its own in a hidden window, every few hours and whenever you open the app. No password is saved.';
      } else {
        note.textContent = 'Opens the college portal inside Bunkr. You sign in there, Bunkr reads the attendance table. No password is saved.';
      }
    }
  }

  /* ---------- starting a run ---------- */

  function startTicker() {
    if (ticker) return;
    ticker = setInterval(function () {
      paintStatus();
      if (autoDue(readStamp())) scheduleAuto('tick');
    }, AUTO_TICK_MS);

    // Coming back to the app is the other moment a sync is worth doing.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      paintStatus();
      if (autoDue(readStamp())) scheduleAuto('visible');
    });
  }

  function scheduleAuto(reason) {
    // A short delay keeps the first paint cheap and lets the page settle.
    setTimeout(function () { startAuto(reason); }, 1200);
  }

  function startAuto(reason) {
    if (busy) return;
    if (!plugin()) return;
    var stamp = readStamp();
    if (!stamp || !stamp.at) return;
    if (stamp.auto === false || stamp.needsSignIn || stamp.hiddenBlocked) return;
    var last = Date.parse(stamp.lastAutoAt || stamp.at);
    if (isFinite(last) && Date.now() - last < STALE_MS && reason !== 'toggle' && reason !== 'now') return;

    var target = safeUrl(stamp.url) || PORTAL;
    openRun('auto', target);
  }

  function syncNow() {
    if (busy) return;
    if (!plugin()) {
      showNotice(
        'Needs the Android app',
        'The Chalkpad import only works inside the Bunkr app, because it opens the college portal in an in-app browser. This browser tab can still log subjects by hand.'
      );
      return;
    }
    var stamp = readStamp();
    if (!stamp || !stamp.at) {
      openPortal();
      return;
    }
    var target = safeUrl(stamp.url) || PORTAL;
    openRun('auto', target);
  }

  function openPortal() {
    if (busy) return;
    if (!plugin()) {
      showNotice(
        'Needs the Android app',
        'The Chalkpad import only works inside the Bunkr app, because it opens the college portal in an in-app browser. This browser tab can still log subjects by hand.'
      );
      return;
    }
    var stamp = readStamp();
    openRun('manual', safeUrl(stamp && stamp.url) || PORTAL);
  }

  function safeUrl(value) {
    if (!value) return null;
    try {
      var url = new URL(value);
      if (!/^https?:$/.test(url.protocol)) return null;
      var host = url.hostname.toLowerCase();
      var allowed = ALLOWED_HOSTS.some(function (suffix) {
        return host === suffix || host.slice(-(suffix.length + 1)) === '.' + suffix;
      });
      return allowed ? url.href : null;
    } catch (e) {
      return null;
    }
  }

  function setBusy(value, mode) {
    busy = value;
    var button = document.getElementById('cpImportBtn');
    if (button) {
      button.disabled = value;
      button.classList.toggle('is-busy', value);
      button.innerHTML = value
        ? '<i class="bi bi-arrow-repeat"></i> ' + (mode === 'auto' ? 'Checking Chalkpad...' : 'Opening Chalkpad...')
        : '<i class="bi bi-box-arrow-in-down"></i> Import from Chalkpad';
    }
    var now = document.getElementById('cpSyncNow');
    if (now) now.disabled = value;
    var status = document.getElementById('cpAutoStatus');
    if (value && status && mode === 'auto') status.textContent = 'Checking Chalkpad...';
  }

  function openRun(mode, target) {
    var browser = plugin();
    if (!browser || busy) return;
    runMode = mode;
    runToken = 'r' + Date.now().toString(36);
    setBusy(true, mode);

    loadInjectCode()
      .then(function () { return ensureListeners(browser); })
      .then(function () {
        var options = {
          url: target,
          title: 'Chalkpad',
          toolbarType: 'navigation',
          toolbarColor: '#07090b',
          toolbarTextColor: '#e9f1f5',
          persistWebViewData: true
        };
        if (mode === 'auto') {
          // Invisible but full size: the page still renders its grid, the
          // student never sees a window, and the session cookies are the
          // same ones the visible run uses.
          options.hidden = true;
          options.invisibilityMode = 'FAKE_VISIBLE';
          options.preventDeeplink = true;
          options.openBlankTargetInWebView = true;
        }
        return browser.openWebView(options);
      })
      .then(function (opened) {
        webviewId = opened && opened.id ? opened.id : null;
        if (mode === 'auto') armWatchdog(AUTO_WATCHDOG_MS);
      })
      .catch(function (error) {
        failRun(describe(error));
      });
  }

  function armWatchdog(ms) {
    clearTimeout(watchdog);
    watchdog = setTimeout(function () {
      if (!busy) return;
      failRun('The portal did not answer in time.');
    }, ms);
  }

  function clearWatchdog() {
    clearTimeout(watchdog);
    watchdog = null;
  }

  function loadInjectCode() {
    if (injectCode) return Promise.resolve(injectCode);
    return fetch('chalkpad-inject.js', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('chalkpad-inject.js is missing from the build (HTTP ' + response.status + ')');
        return response.text();
      })
      .then(function (text) {
        injectCode = text;
        return text;
      });
  }

  function ensureListeners(browser) {
    if (listenersReady) return Promise.resolve();
    listenersReady = true;
    return Promise.all([
      browser.addListener('messageFromWebview', onMessage),
      browser.addListener('browserPageLoaded', runInject),
      browser.addListener('closeEvent', function () {
        clearWatchdog();
        if (busy) setBusy(false);
      })
    ]).catch(function () {
      listenersReady = false;
    });
  }

  function runInject() {
    var browser = plugin();
    if (!browser || !injectCode || typeof browser.executeScript !== 'function') return;
    var prelude = 'window.__bunkrAutoSync=' + (runMode === 'auto' ? 'true' : 'false') +
      ';window.__bunkrRun=' + JSON.stringify(runToken) + ';\n';
    var args = { code: prelude + injectCode };
    if (webviewId) args.id = webviewId;
    browser.executeScript(args).catch(function () { /* the next page load tries again */ });
  }

  function onMessage(event) {
    var detail = event && event.detail;
    if (!detail || detail.type !== 'bunkr-chalkpad') return;
    if (detail.run && runToken && detail.run !== runToken) return;

    if (detail.status === 'page') {
      // A page is up: give the reader its full time.
      if (runMode === 'auto') armWatchdog(AUTO_WATCHDOG_MS);
      return;
    }

    if (detail.status === 'login-required') {
      if (runMode === 'auto') {
        finishRun({
          status: 'login-required',
          message: 'Chalkpad signed you out.'
        });
      }
      return; // on screen he is looking at the login form; leave it alone
    }

    if (detail.status === 'no-table') {
      finishRun({ status: 'no-table', message: 'The attendance table was not on the page.' });
      return;
    }

    if (detail.status !== 'ok') return;
    var rows = Array.isArray(detail.rows) ? detail.rows : [];
    if (!rows.length) return;

    var changes = applyRows(rows, detail);
    finishRun({ status: 'ok', detail: detail, changes: changes, count: rows.length });
  }

  function finishRun(result) {
    clearWatchdog();
    var mode = runMode;
    var browser = plugin();
    var openId = webviewId;
    webviewId = null;
    runMode = null;
    setBusy(false);

    // The hidden window always goes away. On screen it only closes once the
    // read is done, or when the page had no table: a login form stays put.
    var closeIt = !!openId && (mode === 'auto' || result.status === 'ok' || result.status === 'no-table');
    if (browser && typeof browser.close === 'function' && closeIt) {
      browser.close({ id: openId }).catch(function () {});
    }

    if (result.status === 'ok') {
      rememberSuccess(result);
      paintStatus(); // the resting line first, so the flash can speak over it
      if (mode === 'manual') showResult(result.detail, result.changes);
      else flashStatus(result.changes, result.count);
    } else {
      rememberFailure(result, mode);
      paintStatus();
    }
  }

  function failRun(message) {
    finishRun({ status: 'error', message: message || 'Unknown error.' });
  }

  function rememberSuccess(result) {
    var stamp = readStamp() || {};
    var detail = result.detail || {};
    stamp.at = detail.at || new Date().toISOString();
    stamp.lastAutoAt = new Date().toISOString();
    stamp.count = result.count;
    stamp.source = detail.source || 'table';
    stamp.url = safeUrl(detail.url) || stamp.url || null;
    stamp.semester = detail.semester || '';
    stamp.semesters = Array.isArray(detail.semesters) ? detail.semesters : [];
    stamp.added = result.changes.added;
    stamp.updated = result.changes.updated;
    stamp.history = result.changes.history;
    stamp.status = 'ok';
    stamp.error = null;
    stamp.needsSignIn = false;
    stamp.hiddenBlocked = false;
    stamp.autoFails = 0;
    writeStamp(stamp);
  }

  function rememberFailure(result, mode) {
    var stamp = readStamp() || {};
    stamp.lastAutoAt = new Date().toISOString();
    stamp.status = result.status;
    stamp.error = result.message || result.status;

    if (result.status === 'login-required') {
      stamp.needsSignIn = true;
      stamp.url = null; // start from the portal root next time
    } else if (result.status === 'no-table') {
      stamp.url = null;
      stamp.autoFails = (stamp.autoFails || 0) + 1;
      if (stamp.autoFails >= 3) stamp.hiddenBlocked = true;
    } else {
      stamp.autoFails = (stamp.autoFails || 0) + 1;
      if (stamp.autoFails >= 3) stamp.hiddenBlocked = true;
    }
    writeStamp(stamp);

    if (mode === 'manual') {
      flashFailure(stamp, result);
      return;
    }
    // In the background, only the two states he can act on get a sheet.
    if (result.status === 'login-required' || stamp.hiddenBlocked) flashFailure(stamp, result);
  }

  function flashStatus(changes, count) {
    var status = document.getElementById('cpAutoStatus');
    if (!status) return;
    var moved = (changes.added || 0) + (changes.updated || 0);
    status.textContent = moved
      ? 'Updated just now - ' + count + ' subjects, ' + moved + ' changed'
      : 'Checked just now - ' + count + ' subjects, nothing changed';
    status.classList.add('is-fresh');
    setTimeout(function () {
      status.classList.remove('is-fresh');
      paintStatus();
    }, 6000);
  }

  function flashFailure(stamp, result) {
    if (result.status === 'login-required') {
      showNotice(
        'Chalkpad signed you out',
        'Tap Import from Chalkpad, sign in once in the window that opens, and auto import carries on from there. Bunkr never sees the password.'
      );
      return;
    }
    if (stamp.hiddenBlocked) {
      showNotice(
        'Auto import stopped',
        'The portal did not give up its attendance table in the background (' + (result.message || result.status) + '). Use Import from Chalkpad; it opens the portal where you can see it.'
      );
      return;
    }
    showNotice('Import did not finish', (result.message || result.status) + ' Bunkr will try again later.');
  }

  function describe(error) {
    if (!error) return 'Unknown error.';
    if (typeof error === 'string') return error;
    return error.message || String(error);
  }

  /* ---------- writing the rows into Bunkr ---------- */

  function readHistory() {
    try {
      var raw = JSON.parse(localStorage.getItem(HISTORY_KEY));
      return Array.isArray(raw) ? raw : [];
    } catch (e) {
      return [];
    }
  }

  function writeHistory(rows) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(rows));
    } catch (e) { /* storage full, the dashboard copy still landed */ }
  }

  function cleanSemester(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text) return '';
    var match = text.match(/(\d{1,2})/);
    return match ? String(parseInt(match[1], 10)) : text.slice(0, 24);
  }

  function currentSemesterOf(rows, detail) {
    var stated = cleanSemester(detail && detail.semester);
    if (stated) return stated;
    var best = '';
    var bestNumber = -1;
    rows.forEach(function (row) {
      var value = cleanSemester(row && row.semester);
      if (!value) return;
      var number = parseInt(value, 10);
      if (!isFinite(number)) number = -1;
      if (number > bestNumber) {
        bestNumber = number;
        best = value;
      }
    });
    return best;
  }

  function applyRows(rows, detail) {
    var changes = { added: 0, updated: 0, history: 0, skipped: 0 };
    if (typeof attendanceData === 'undefined' || !Array.isArray(attendanceData)) return changes;

    var current = currentSemesterOf(rows, detail);
    var history = readHistory();
    var historyIndex = {};
    history.forEach(function (item, index) {
      historyIndex[(String(item.subject).toLowerCase() + '|' + (item.semester || ''))] = index;
    });

    rows.forEach(function (row) {
      var held = Math.round(Number(row && row.held));
      var attended = Math.round(Number(row && row.attended));
      var subject = String((row && row.subject) || '').trim();
      var semester = cleanSemester(row && row.semester);
      if (!subject || !isFinite(held) || !isFinite(attended) || held <= 0 || attended < 0 || attended > held) {
        changes.skipped++;
        return;
      }
      var percentage = Math.min(Math.round((attended / held) * 100), 100);

      // Every row of every semester is kept, forever, in the history key.
      var historyKey = subject.toLowerCase() + '|' + semester;
      var stored = {
        subject: subject,
        code: String((row && row.code) || '').trim(),
        semester: semester,
        total: held,
        attended: attended,
        percentage: percentage,
        at: new Date().toISOString()
      };
      if (historyIndex[historyKey] != null) history[historyIndex[historyKey]] = stored;
      else {
        historyIndex[historyKey] = history.length;
        history.push(stored);
      }

      // The dashboard list only takes the current semester, so last year's
      // subjects cannot move the bunk numbers.
      var isCurrent = !semester || !current || semester === current;
      if (!isCurrent) {
        changes.history++;
        return;
      }

      var key = subject.toLowerCase();
      var index = -1;
      for (var i = 0; i < attendanceData.length; i++) {
        if (String(attendanceData[i].subject).trim().toLowerCase() !== key) continue;
        var existingSemester = cleanSemester(attendanceData[i].semester);
        if (existingSemester && semester && existingSemester !== semester) continue;
        index = i;
        break;
      }

      var entry = {
        subject: subject,
        total: held,
        attended: attended,
        percentage: percentage,
        semester: semester || undefined,
        code: String((row && row.code) || '').trim() || undefined
      };

      if (index >= 0) {
        if (attendanceData[index].total !== held || attendanceData[index].attended !== attended) changes.updated++;
        attendanceData[index] = entry;
      } else {
        attendanceData.push(entry);
        changes.added++;
      }
    });

    writeHistory(history);
    redraw();
    return changes;
  }

  function redraw() {
    if (typeof attendanceChart !== 'undefined' && attendanceChart) {
      attendanceChart.data.labels = attendanceData.map(function (item) { return item.subject; });
      attendanceChart.data.datasets[0].data = attendanceData.map(function (item) { return item.percentage; });
      attendanceChart.update();
    }
    if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
    if (typeof renderOverview === 'function') renderOverview();
    if (typeof recordToday === 'function') recordToday();
    if (typeof updateStreak === 'function') updateStreak();
    if (typeof updateRemoveDropdown === 'function') updateRemoveDropdown();
    if (typeof showAlerts === 'function') showAlerts();
    if (typeof weeklyChart !== 'undefined' && weeklyChart && typeof getWeeklyData === 'function') {
      weeklyChart.data.datasets[0].data = getWeeklyData();
      weeklyChart.update();
    }
  }

  /* ---------- the sheet ---------- */

  function showResult(detail, changes) {
    var rows = Array.isArray(detail.rows) ? detail.rows : [];
    var current = currentSemesterOf(rows, detail);

    document.getElementById('cpSheetEyebrow').textContent = detail.source === 'masterGridTable'
      ? 'cuiet.codebrigade.in'
      : 'Chalkpad attendance';
    document.getElementById('cpSheetTitle').textContent = rows.length + ' subjects imported';

    var parts = [];
    if (changes.added) parts.push(changes.added + ' new');
    if (changes.updated) parts.push(changes.updated + ' updated');
    if (changes.history) parts.push(changes.history + ' from earlier semesters kept in history');
    if (changes.skipped) parts.push(changes.skipped + ' skipped');
    var summary = parts.length
      ? 'Bunkr kept ' + parts.join(', ') + '.'
      : 'Bunkr already had these numbers.';
    if (current) summary += ' Dashboard uses semester ' + current + '.';
    document.getElementById('cpSummary').textContent = summary;

    var list = document.getElementById('cpRows');
    list.innerHTML = rows.map(function (row) {
      var held = Number(row.held) || 0;
      var attended = Number(row.attended) || 0;
      var percent = held > 0 ? Math.min(Math.round((attended / held) * 100), 100) : 0;
      var tone = percent >= 75 ? 'good' : (percent >= 65 ? 'warn' : 'bad');
      var semester = cleanSemester(row.semester);
      var past = semester && current && semester !== current;
      return [
        '<li class="cp-row' + (past ? ' is-history' : '') + '">',
        '  <div class="cp-row-main">',
        '    <span class="cp-subject">' + escapeHtml(row.subject) + '</span>',
        (semester ? '    <span class="cp-chip">Sem ' + escapeHtml(semester) + '</span>' : ''),
        '    <span class="cp-counts">' + attended + '/' + held + '</span>',
        '  </div>',
        '  <div class="cp-row-bar"><span class="cp-fill ' + tone + '" style="width:' + percent + '%"></span></div>',
        '  <span class="cp-percent ' + tone + '">' + percent + '%</span>',
        '</li>'
      ].join('');
    }).join('');

    var warn = document.getElementById('cpWarn');
    var warnings = Array.isArray(detail.warnings) ? detail.warnings : [];
    if (warnings.length) {
      warn.hidden = false;
      warn.textContent = warnings.join(' ');
    } else {
      warn.hidden = true;
      warn.textContent = '';
    }

    showSheet();
  }

  function showNotice(title, text) {
    document.getElementById('cpSheetEyebrow').textContent = 'Chalkpad';
    document.getElementById('cpSheetTitle').textContent = title;
    document.getElementById('cpSummary').textContent = text;
    document.getElementById('cpRows').innerHTML = '';
    document.getElementById('cpWarn').hidden = true;
    showSheet();
  }

  function showSheet() {
    var backdrop = document.getElementById('cpBackdrop');
    if (!backdrop) return;
    backdrop.hidden = false;
    requestAnimationFrame(function () { backdrop.classList.add('open'); });
  }

  function hideSheet() {
    var backdrop = document.getElementById('cpBackdrop');
    if (!backdrop) return;
    backdrop.classList.remove('open');
    setTimeout(function () { backdrop.hidden = true; }, 180);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  /* ---------- boot ---------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }

  // Kept small and explicit so the flow can be exercised from a browser
  // console or a test page without the native shell.
  window.bunkrChalkpadImport = {
    openPortal: openPortal,
    syncNow: syncNow,
    autoSync: startAuto,
    applyRows: applyRows,
    showResult: showResult,
    readStamp: readStamp,
    hasPlugin: function () { return !!plugin(); }
  };
})();
