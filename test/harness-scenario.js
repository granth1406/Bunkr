// Drives the fake in-app browser so each state of the Chalkpad import can
// be looked at in a browser: ?cp=auto, ?cp=sheet, ?cp=signin, ?cp=expired,
// ?cp=dashboard.
(function () {
  'use strict';

  var scenario = new URLSearchParams(location.search).get('cp') || 'auto';
  var now = Date.now();
  var hoursAgo = function (n) { return new Date(now - n * 3600000).toISOString(); };

  var rows = [
    { subject: 'Operating Systems', code: 'CS301', semester: '5', held: 42, attended: 35 },
    { subject: 'Database Management Systems', code: 'CS302', semester: '5', held: 40, attended: 29 },
    { subject: 'Computer Networks', code: 'CS303', semester: '5', held: 38, attended: 38 },
    { subject: 'Algorithm Design and Implementation', code: 'CS304', semester: '5', held: 36, attended: 24 },
    { subject: 'Full Stack Engineering', code: 'CS305', semester: '5', held: 44, attended: 41 },
    { subject: 'Software Engineering', code: 'CS306', semester: '5', held: 34, attended: 21 },
    { subject: 'Operating Systems Lab', code: 'CS307', semester: '5', held: 14, attended: 13 },
    { subject: 'Networks Lab', code: 'CS308', semester: '5', held: 12, attended: 7 },
    { subject: 'Data Structures', code: 'CS201', semester: '4', held: 46, attended: 31 },
    { subject: 'Discrete Mathematics', code: 'CS202', semester: '4', held: 44, attended: 40 },
    { subject: 'Digital Electronics', code: 'CS203', semester: '4', held: 40, attended: 25 }
  ];

  window.__cpPayload = {
    type: 'bunkr-chalkpad',
    version: 2,
    status: 'ok',
    source: 'masterGridTable',
    sources: ['masterGridTable'],
    mapped: true,
    semester: '5',
    semesters: ['5', '4'],
    rows: rows,
    warnings: [],
    url: 'https://cuiet.codebrigade.in/attendance',
    at: new Date().toISOString()
  };

  function seed(stamp) {
    try { localStorage.setItem('bunkrChalkpad', JSON.stringify(stamp)); } catch (e) {}
  }

  if (scenario === 'auto' || scenario === 'log' || scenario === 'signin' || scenario === 'dashboard' || scenario === 'sync') {
    seed({
      at: hoursAgo(7),
      lastAutoAt: hoursAgo(7),
      count: 8,
      source: 'masterGridTable',
      url: 'https://cuiet.codebrigade.in/attendance',
      semester: '5',
      auto: true,
      autoFails: 0
    });
  }

  if (scenario === 'expired') {
    seed({
      at: hoursAgo(2),
      lastAutoAt: hoursAgo(2),
      count: 8,
      url: null,
      semester: '5',
      auto: true,
      needsSignIn: true,
      autoFails: 0
    });
  }

  if (scenario === 'off') {
    seed({
      at: hoursAgo(30),
      lastAutoAt: hoursAgo(30),
      count: 8,
      url: 'https://cuiet.codebrigade.in/attendance',
      semester: '5',
      auto: false,
      autoFails: 0
    });
  }

  if (scenario === 'signin') window.__cpMode = 'login';

  function go(section) {
    var link = document.querySelector('.nav-link[data-target="' + section + '"]');
    if (link) link.click();
  }

  // Harness only: leave the decisions the app took where a DOM dump can see them.
  window.addEventListener('error', function (event) {
    document.documentElement.setAttribute('data-cp-error', String(event.message));
  });
  setInterval(function () {
    if (!document.body) return;
    document.body.setAttribute('data-cp-open', JSON.stringify(window.__cpLastOpen || null));
    document.body.setAttribute('data-cp-opens', String(window.__cpOpenCount || 0));
  }, 400);

  document.addEventListener('DOMContentLoaded', function () {
    if (scenario === 'log' || scenario === 'expired') {
      setTimeout(function () { go('entry'); }, 400);
    }
    if (scenario === 'sheet') {
      setTimeout(function () { go('entry'); }, 300);
      setTimeout(function () { document.getElementById('cpImportBtn').click(); }, 900);
    }
    if (scenario === 'signin') {
      setTimeout(function () { go('entry'); }, 300);
    }
    if (scenario === 'off') {
      setTimeout(function () { go('entry'); }, 300);
    }
    if (scenario === 'sync') {
      setTimeout(function () { go('entry'); }, 300);
      setTimeout(function () { document.getElementById('cpSyncNow').click(); }, 900);
    }
    if (scenario === 'dashboard') {
      setTimeout(function () { go('dashboard'); }, 3000);
    }
  });
})();
