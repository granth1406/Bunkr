/* ------------------------------------------------------------------
   Bunkr - client logic
   Everything is stored in localStorage on this device.
   Keys: "attendance" (subjects), "classSchedule" (timetable),
         "bunkrHistory" (one attendance snapshot per day).
   ------------------------------------------------------------------ */

const DATA_KEY = 'attendance';
const SCHEDULE_KEY = 'classSchedule';
const HISTORY_KEY = 'bunkrHistory';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

let attendanceData = [];
let weeklyChart = null;

/* ---------- small helpers ---------- */

function cssVar(name, fallback) {
  const value = getComputedStyle(document.body).getPropertyValue(name).trim();
  return value || fallback;
}

/* Chart defaults: mono axes, matching the rest of the type */
if (window.Chart) {
  Chart.defaults.font.family = "'JetBrains Mono', ui-monospace, monospace";
  Chart.defaults.font.size = 10;
  Chart.defaults.color = cssVar('--muted', '#71808c');
}

function todayKey() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function overallStats() {
  const totals = attendanceData.reduce((acc, item) => {
    acc.attended += item.attended;
    acc.total += item.total;
    return acc;
  }, { attended: 0, total: 0 });
  const percentage = totals.total > 0 ? Math.round((totals.attended / totals.total) * 100) : 0;
  return { ...totals, percentage };
}

function safeBunks(total, attended, required = 0.75) {
  const value = Math.floor((attended - required * total) / (1 - required));
  return value > 0 ? value : 0;
}

/* ---------- charts ---------- */

const chartCtx = document.getElementById('attendanceChart').getContext('2d');
let attendanceChart = new Chart(chartCtx, {
  type: 'bar',
  data: {
    labels: [],
    datasets: [{
      label: 'Attendance %',
      backgroundColor: cssVar('--accent', '#22d9ff'),
      hoverBackgroundColor: cssVar('--accent-2', '#b48cff'),
      borderRadius: 0,
      maxBarThickness: 46,
      data: []
    }]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 500 },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: { label: (ctx) => ` ${ctx.parsed.y}% attended` }
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        max: 100,
        ticks: { color: cssVar('--muted', '#71808c'), padding: 8, stepSize: 25, callback: (v) => v + '%' },
        grid: { color: seventyFiveRule() },
        border: { display: false }
      },
      x: {
        ticks: { color: cssVar('--muted', '#71808c'), padding: 6 },
        grid: { display: false },
        border: { display: false }
      }
    }
  }
});

/* the 75 percent line is the only gridline that matters, so it is the
   only one drawn in the accent */
function seventyFiveRule() {
  return (ctx) => (ctx.tick && ctx.tick.value === 75 ? cssVar('--accent', '#22d9ff') : cssVar('--line', '#e2e8f2'));
}

function initWeeklyProgress() {
  const canvas = document.getElementById('weeklyProgressChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (weeklyChart) weeklyChart.destroy();
  weeklyChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      datasets: [{
        label: 'Attendance',
        data: getWeeklyData(),
        borderColor: cssVar('--accent', '#22d9ff'),
        backgroundColor: cssVar('--accent', '#22d9ff'),
        borderRadius: 0,
        maxBarThickness: 42,
        barPercentage: 0.62,
        categoryPercentage: 0.72,
        spanGaps: true
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 420 },
      plugins: { legend: { display: false } },
      scales: {
        y: {
          beginAtZero: true,
          max: 100,
          ticks: { color: cssVar('--muted', '#71808c'), padding: 8, stepSize: 25, callback: (v) => v + '%' },
          grid: { color: seventyFiveRule() },
          border: { display: false }
        },
        x: {
          ticks: { color: cssVar('--muted', '#71808c'), padding: 6 },
          grid: { display: false },
          border: { display: false }
        }
      }
    }
  });
}

function restyleCharts() {
  const muted = cssVar('--muted', '#6b7a90');
  const line = cssVar('--line', '#e2e8f2');
  const accent = cssVar('--accent', '#2563eb');
  const accent2 = cssVar('--accent-2', '#06b6d4');

  [attendanceChart, weeklyChart].forEach(chart => {
    if (!chart) return;
    chart.data.datasets.forEach(dataset => {
      if (dataset.borderColor) dataset.borderColor = accent;
      if (dataset.backgroundColor && chart.config.type === 'bar') dataset.backgroundColor = accent;
      if (dataset.hoverBackgroundColor) dataset.hoverBackgroundColor = accent2;
      if (dataset.pointBackgroundColor) dataset.pointBackgroundColor = accent;
      if (dataset.pointBorderColor) dataset.pointBorderColor = cssVar('--surface', '#fff');
    });
    Object.values(chart.options.scales || {}).forEach(scale => {
      if (scale.ticks) scale.ticks.color = muted;
      if (scale.grid && scale.grid.color) scale.grid.color = seventyFiveRule();
    });
    chart.update('none');
  });
}

/* ---------- weekly + streak history ---------- */

function readHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || {};
  } catch (e) {
    return {};
  }
}

function recordToday() {
  if (!attendanceData.length) return;
  const history = readHistory();
  history[todayKey()] = overallStats().percentage;
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

function getWeeklyData() {
  const history = readHistory();
  const today = new Date();
  const monday = new Date(today);
  const shift = (today.getDay() + 6) % 7; // 0 = Monday
  monday.setDate(today.getDate() - shift);

  return [0, 1, 2, 3, 4].map(offset => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + offset);
    if (d > today) return null;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return typeof history[key] === 'number' ? history[key] : null;
  });
}

function calculateStreak() {
  const history = readHistory();
  const cursor = new Date();
  let streak = 0;

  // Allow the streak to survive today not being logged yet.
  if (typeof history[todayKey()] !== 'number') cursor.setDate(cursor.getDate() - 1);

  for (let i = 0; i < 365; i++) {
    const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
    const value = history[key];
    if (typeof value !== 'number' || value < 75) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function updateStreak() {
  const streak = calculateStreak();
  const el = document.getElementById('streakCount');
  if (el) el.textContent = streak;
}

/* ---------- dashboard numbers ---------- */

function renderOverview() {
  const stats = overallStats();
  const ring = document.getElementById('attendanceRing');
  const total = document.getElementById('totalPercentage');
  const bunk = document.getElementById('safeBunk');

  if (ring) ring.style.setProperty('--pct', stats.percentage);
  if (total) total.innerText = stats.percentage + '%';
  if (bunk) {
    const left = safeBunks(stats.total, stats.attended);
    bunk.innerText = `${left} ${left === 1 ? 'Class' : 'Classes'}`;
  }
}

function saveToLocalStorage() {
  localStorage.setItem(DATA_KEY, JSON.stringify(attendanceData));
}

/* ---------- entry ---------- */

function syncAttendance() {
  const total = parseInt(document.getElementById('totalClasses').value, 10);
  const attended = parseInt(document.getElementById('attendedClasses').value, 10);
  const subject = document.getElementById('subject').value.trim();

  if (isNaN(total) || isNaN(attended) || subject === '' || total <= 0) {
    alert('Add a subject, the classes held and the classes attended.');
    return;
  }
  if (attended > total) {
    alert('You cannot attend more classes than were held.');
    return;
  }

  const percentage = Math.min(Math.round((attended / total) * 100), 100);
  const entryIndex = attendanceData.findIndex(item => item.subject === subject);
  if (entryIndex >= 0) attendanceData[entryIndex] = { subject, total, attended, percentage };
  else attendanceData.push({ subject, total, attended, percentage });

  const bar = document.getElementById('progressBar');
  bar.style.width = percentage + '%';

  const labelIndex = attendanceChart.data.labels.indexOf(subject);
  if (labelIndex >= 0) {
    attendanceChart.data.datasets[0].data[labelIndex] = percentage;
  } else {
    attendanceChart.data.labels.push(subject);
    attendanceChart.data.datasets[0].data.push(percentage);
  }
  attendanceChart.update();

  renderOverview();
  recordToday();
  updateStreak();
  updateRemoveDropdown();
  saveToLocalStorage();
  showAlerts();
  if (weeklyChart) {
    weeklyChart.data.datasets[0].data = getWeeklyData();
    weeklyChart.update();
  }
}

function removeSubject() {
  const selected = document.getElementById('removeSubjectDropdown').value;
  if (!selected) return;
  attendanceData = attendanceData.filter(item => item.subject !== selected);
  const idx = attendanceChart.data.labels.indexOf(selected);
  if (idx !== -1) {
    attendanceChart.data.labels.splice(idx, 1);
    attendanceChart.data.datasets[0].data.splice(idx, 1);
    attendanceChart.update();
    updateRemoveDropdown();
    saveToLocalStorage();
    renderOverview();
    recordToday();
    updateStreak();
    showAlerts();
  }
}

function updateRemoveDropdown() {
  const dropdown = document.getElementById('removeSubjectDropdown');
  dropdown.innerHTML = '';
  attendanceData.forEach(item => {
    const opt = document.createElement('option');
    opt.value = opt.innerText = item.subject;
    dropdown.appendChild(opt);
  });
}

/* ---------- alerts ---------- */

function showAlerts() {
  const alertsOn = document.getElementById('toggleAlerts').checked;
  const container = document.getElementById('alertContainer');
  container.innerHTML = '';
  if (!alertsOn) return;

  const low = attendanceData.filter(item => item.percentage < 75);
  if (!low.length) {
    const ok = document.createElement('div');
    ok.className = 'alert-empty';
    ok.innerHTML = attendanceData.length
      ? 'Every subject is above 75 percent.'
      : 'Nothing logged yet. Add a subject on the Log page.';
    container.appendChild(ok);
    return;
  }

  low.forEach(item => {
    const row = document.createElement('div');
    row.className = 'alert-item';
    row.innerHTML = `
      <i class="bi bi-exclamation-triangle-fill"></i>
      <div>
        <h3>${item.subject} is under 75 percent</h3>
        <p>${item.percentage}% right now. A few more classes and it is back above the line.</p>
      </div>`;
    container.appendChild(row);
  });
}

/* ---------- export + analytics ---------- */

function convertToCSV(rows) {
  const header = ['Subject', 'Total Classes', 'Attended', 'Percentage'];
  const body = rows.map(r => [r.subject, r.total, r.attended, r.percentage]);
  return [header, ...body]
    .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

function exportAttendance() {
  if (!attendanceData.length) {
    alert('Nothing to export yet. Log a subject first.');
    return;
  }
  const csv = convertToCSV(attendanceData);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'attendance_report.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function calculateStats() {
  const stats = overallStats();
  const best = attendanceData.reduce((top, item) => {
    if (!top || item.percentage > top.percentage) return item;
    return top;
  }, null);
  return {
    average: stats.percentage,
    bestSubject: best ? `${best.subject} (${best.percentage}%)` : 'Nothing logged',
    subjects: attendanceData.length,
    bunkable: safeBunks(stats.total, stats.attended)
  };
}

function showStats() {
  const stats = calculateStats();
  document.getElementById('statsContent').innerHTML = `
    <div class="stats-grid">
      <div class="stat"><span class="stat-label">Overall attendance</span><span class="stat-value">${stats.average}%</span></div>
      <div class="stat"><span class="stat-label">Best subject</span><span class="stat-value">${stats.bestSubject}</span></div>
      <div class="stat"><span class="stat-label">Subjects</span><span class="stat-value">${stats.subjects}</span></div>
      <div class="stat"><span class="stat-label">Still can miss</span><span class="stat-value">${stats.bunkable}</span></div>
    </div>`;
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('statsModal'));
  modal.show();
}

/* ---------- navigation ---------- */

const sections = document.querySelectorAll('.section');
const links = document.querySelectorAll('.nav-link');

function showSection(target) {
  sections.forEach(section => {
    section.classList.toggle('active', section.id === target);
  });

  const menu = document.getElementById('navMenu');
  if (menu) menu.classList.remove('open');

  links.forEach(link => link.classList.toggle('active', link.getAttribute('data-target') === target));

  if (target === 'schedule' && typeof scheduleManager !== 'undefined') scheduleManager.resizeCanvas();
  if (target === 'graph') attendanceChart.resize();
  if (target === 'dashboard' && weeklyChart) weeklyChart.resize();

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const menuToggle = document.getElementById('menuToggle');
if (menuToggle) {
  menuToggle.addEventListener('click', () => {
    document.getElementById('navMenu').classList.toggle('open');
  });
}

links.forEach(link => {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    showSection(link.getAttribute('data-target'));
  });
});

document.querySelectorAll('.brand').forEach(brand => {
  brand.addEventListener('click', (event) => {
    event.preventDefault();
    showSection('dashboard');
  });
});

/* ---------- bunk calculator ---------- */

document.getElementById('calcBunk').addEventListener('click', () => {
  const requiredPercent = parseFloat(document.getElementById('requiredPercent').value) / 100;
  const totalSemClasses = parseInt(document.getElementById('totalSemClasses').value, 10);
  const classesSoFar = parseInt(document.getElementById('classesSoFar').value, 10);
  const attendedSoFar = parseInt(document.getElementById('attendedSoFar').value, 10);

  if (isNaN(requiredPercent) || requiredPercent <= 0 || requiredPercent > 1) {
    alert('Required attendance has to be between 1 and 100.');
    return;
  }
  if (isNaN(totalSemClasses) || isNaN(classesSoFar) || isNaN(attendedSoFar)) {
    alert('Fill in all four numbers.');
    return;
  }
  if (classesSoFar > totalSemClasses) {
    alert('Classes held so far cannot be more than the semester total.');
    return;
  }
  if (attendedSoFar > classesSoFar) {
    alert('You cannot attend more classes than were held.');
    return;
  }
  if (classesSoFar === 0) {
    alert('Classes held so far cannot be zero.');
    return;
  }

  const currentPercent = (attendedSoFar / classesSoFar) * 100;
  const remainingClasses = totalSemClasses - classesSoFar;
  const totalRequired = Math.ceil(totalSemClasses * requiredPercent);
  const stillNeed = Math.max(0, totalRequired - attendedSoFar);

  let bunkable = 0;
  if (stillNeed <= remainingClasses) bunkable = remainingClasses - stillNeed;

  const finalPercent = ((attendedSoFar + stillNeed) / totalSemClasses) * 100;
  const safeBunkLimit = safeBunks(classesSoFar, attendedSoFar, requiredPercent);

  document.getElementById('currentPercent').textContent = currentPercent.toFixed(1);
  document.getElementById('bunkNum').textContent = bunkable;
  document.getElementById('safeBunkLimit').textContent = safeBunkLimit;
  document.getElementById('finalPercent').textContent = finalPercent.toFixed(1);

  const bar = document.getElementById('bunkProgressBar');
  bar.style.width = Math.min(currentPercent, 100) + '%';
  bar.classList.remove('bg-success', 'bg-warning', 'bg-danger');
  if (currentPercent >= 75) bar.classList.add('bg-success');
  else if (currentPercent >= 50) bar.classList.add('bg-warning');
  else bar.classList.add('bg-danger');

  document.getElementById('bunkResult').style.display = 'block';
});

document.getElementById('toggleAlerts').addEventListener('change', showAlerts);

/* ---------- schedule ---------- */

class ScheduleManager {
  constructor() {
    this.schedule = JSON.parse(localStorage.getItem(SCHEDULE_KEY)) || [];
    this.canvas = document.getElementById('scheduleCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    this.startHour = 9;
    this.endHour = 16;
    this.colors = ['#22d9ff', '#b48cff', '#35e08a', '#ffc24b', '#ff7a59', '#5b8cff'];

    this.initializeEvents();
    this.resizeCanvas();
  }

  initializeEvents() {
    document.getElementById('scheduleForm').addEventListener('submit', (event) => {
      event.preventDefault();
      this.addScheduleEntry();
    });
    window.addEventListener('resize', () => this.resizeCanvas());
  }

  addScheduleEntry() {
    const entry = {
      id: Date.now(),
      day: document.getElementById('daySelect').value,
      subject: document.getElementById('subjectInput').value.trim(),
      startTime: document.getElementById('startTime').value,
      endTime: document.getElementById('endTime').value
    };
    if (!entry.day || !entry.subject || !entry.startTime || !entry.endTime) return;
    if (entry.endTime <= entry.startTime) {
      alert('The class has to end after it starts.');
      return;
    }
    this.schedule.push(entry);
    this.saveSchedule();
    this.render();
    document.getElementById('scheduleForm').reset();
  }

  deleteEntry(id) {
    this.schedule = this.schedule.filter(entry => entry.id !== id);
    this.saveSchedule();
    this.render();
  }

  saveSchedule() {
    localStorage.setItem(SCHEDULE_KEY, JSON.stringify(this.schedule));
  }

  resizeCanvas() {
    const box = this.canvas.parentElement;
    const width = box.clientWidth;
    const height = box.clientHeight || 360;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = width * dpr;
    this.canvas.height = height * dpr;
    this.canvas.style.width = width + 'px';
    this.canvas.style.height = height + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = width;
    this.height = height;
    this.render();
  }

  render() {
    if (!this.width) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.drawGrid();
    this.drawSchedule();
    this.updateTable();
  }

  drawGrid() {
    const ctx = this.ctx;
    const timeWidth = 54;
    const headerHeight = 34;
    const span = this.endHour - this.startHour;
    const cellWidth = (this.width - timeWidth) / this.days.length;
    const cellHeight = (this.height - headerHeight - 14) / span;

    ctx.font = '400 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= span; i++) {
      const hour = this.startHour + i;
      const y = headerHeight + i * cellHeight;
      ctx.fillStyle = cssVar('--muted', '#6b7a90');
      ctx.textAlign = 'right';
      ctx.fillText(`${String(hour).padStart(2, '0')}:00`, timeWidth - 10, y + 2);
      ctx.beginPath();
      ctx.moveTo(timeWidth, y);
      ctx.lineTo(this.width, y);
      ctx.strokeStyle = cssVar('--line', '#e2e8f2');
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.textAlign = 'left';
    const narrow = cellWidth < 96;
    this.days.forEach((day, i) => {
      const x = timeWidth + i * cellWidth;
      ctx.fillStyle = cssVar('--ink', '#0d1526');
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText(narrow ? day.slice(0, 3) : day, x + (narrow ? 6 : 10), headerHeight / 2 + 2);
      ctx.beginPath();
      ctx.moveTo(x, headerHeight);
      ctx.lineTo(x, this.height - 14);
      ctx.strokeStyle = cssVar('--line', '#e2e8f2');
      ctx.stroke();
    });

    ctx.beginPath();
    ctx.moveTo(this.width - 0.5, headerHeight);
    ctx.lineTo(this.width - 0.5, this.height - 14);
    ctx.stroke();
  }

  drawSchedule() {
    const ctx = this.ctx;
    const timeWidth = 54;
    const headerHeight = 34;
    const span = this.endHour - this.startHour;
    const cellWidth = (this.width - timeWidth) / this.days.length;
    const cellHeight = (this.height - headerHeight - 14) / span;

    this.schedule.forEach((entry, index) => {
      const dayIndex = this.days.indexOf(entry.day);
      if (dayIndex < 0) return;

      const [startHour, startMinute] = entry.startTime.split(':').map(Number);
      const [endHour, endMinute] = entry.endTime.split(':').map(Number);
      const start = (startHour - this.startHour) + startMinute / 60;
      const end = (endHour - this.startHour) + endMinute / 60;

      const inset = cellWidth < 90 ? 4 : 6;
      const x = timeWidth + dayIndex * cellWidth + inset;
      const y = headerHeight + start * cellHeight + 2;
      const height = Math.max((end - start) * cellHeight - 4, 20);
      const width = cellWidth - inset * 2;
      const color = this.colors[index % this.colors.length];

      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = color;
      this.roundRect(x, y, width, height, 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 1, y + 6);
      ctx.lineTo(x + 1, y + height - 6);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = cssVar('--ink', '#0d1526');
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      const pad = width > 90 ? 10 : 4;
      const maxText = width - pad * 2;

      if (width < 90 && height >= 30) {
        // narrow column: wrap the subject over two lines instead of eating it
        ctx.font = '500 9px "JetBrains Mono", monospace';
        const words = entry.subject.split(' ');
        const lines = [];
        let line = '';
        words.forEach(word => {
          const next = line ? line + ' ' + word : word;
          if (!line || this.ctx.measureText(next).width <= maxText) line = next;
          else { lines.push(line); line = word; }
        });
        if (line) lines.push(line);
        lines.slice(0, 2).forEach((text, i) => {
          ctx.fillText(this.fitText(text, maxText), x + pad, y + 13 + i * 11);
        });
      } else {
        ctx.fillText(this.fitText(entry.subject, maxText), x + pad, y + 14);
      }

      if (height > 40 && width > 84) {
        ctx.fillStyle = cssVar('--muted', '#6b7a90');
        ctx.font = '400 9px "JetBrains Mono", monospace';
        ctx.fillText(`${entry.startTime}-${entry.endTime}`, x + pad, y + 28, width - pad * 2);
      }
    });
  }

  fitText(text, maxWidth) {
    if (this.ctx.measureText(text).width <= maxWidth) return text;
    let cut = text;
    while (cut.length > 1 && this.ctx.measureText(cut + '\u2026').width > maxWidth) {
      cut = cut.slice(0, -1);
    }
    return cut.trim() + '\u2026';
  }

  roundRect(x, y, w, h, r) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  updateTable() {
    const tbody = document.querySelector('#scheduleTable tbody');
    if (!this.schedule.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="muted">Nothing added yet. Use the form above.</td></tr>`;
      return;
    }
    const order = this.days;
    tbody.innerHTML = [...this.schedule]
      .sort((a, b) => order.indexOf(a.day) - order.indexOf(b.day) || a.startTime.localeCompare(b.startTime))
      .map(entry => `
        <tr>
          <td>${entry.day}</td>
          <td>${entry.subject}</td>
          <td>${entry.startTime}</td>
          <td>${entry.endTime}</td>
          <td class="text-end">
            <button class="btn btn-danger btn-sm" type="button" onclick="scheduleManager.deleteEntry(${entry.id})">Delete</button>
          </td>
        </tr>`).join('');
  }
}

const scheduleManager = new ScheduleManager();

/* ---------- boot ---------- */

window.addEventListener('load', () => {
  requestAnimationFrame(restyleCharts);

  const saved = localStorage.getItem(DATA_KEY);
  if (saved) {
    try {
      attendanceData = JSON.parse(saved) || [];
    } catch (e) {
      attendanceData = [];
    }
    attendanceData.forEach(item => {
      attendanceChart.data.labels.push(item.subject);
      attendanceChart.data.datasets[0].data.push(item.percentage);
    });
    attendanceChart.update();
    updateRemoveDropdown();
  }

  renderOverview();
  showAlerts();
  initWeeklyProgress();
  updateStreak();

  const hash = (location.hash || '').replace('#', '');
  if (hash && document.getElementById(hash)) showSection(hash);
});

window.addEventListener('beforeunload', () => {
  if (window.currentBackground) window.currentBackground.cleanup();
});

/* ------------------------------------------------------------------
   Motion layer.
   Presentation only. It reads the values the functions above already
   wrote and animates the numbers and the gauge. No maths, no storage,
   no renamed functions: the originals still run, unchanged.
   ------------------------------------------------------------------ */

const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const still = () => motionQuery.matches;

function animateNumber(el, from, to, decimals, format) {
  if (!el) return;
  if (still() || from === to) { el.textContent = format(to); return; }
  const duration = 520;
  const start = performance.now();
  function step(now) {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    if (t < 1) {
      el.textContent = format(from + (to - from) * eased);
      requestAnimationFrame(step);
    } else {
      el.textContent = format(to);
    }
  }
  requestAnimationFrame(step);
}

const baseRenderOverview = renderOverview;

renderOverview = function renderOverviewAnimated() {
  const pctEl = document.getElementById('totalPercentage');
  const bunkEl = document.getElementById('safeBunk');
  const fromPct = pctEl ? (parseFloat(pctEl.textContent) || 0) : 0;
  const fromBunk = bunkEl ? (parseInt(bunkEl.textContent, 10) || 0) : 0;

  baseRenderOverview();

  if (pctEl) {
    const to = parseFloat(pctEl.textContent) || 0;
    animateNumber(pctEl, fromPct, to, 0, (v) => Math.round(v) + '%');
  }
  if (bunkEl) {
    const to = parseInt(bunkEl.textContent, 10) || 0;
    animateNumber(bunkEl, fromBunk, to, 0, (v) => `${Math.round(v)} ${Math.round(v) === 1 ? 'Class' : 'Classes'}`);
  }
};

const baseUpdateStreak = updateStreak;

updateStreak = function updateStreakAnimated() {
  const el = document.getElementById('streakCount');
  const from = el ? (parseInt(el.textContent, 10) || 0) : 0;
  baseUpdateStreak();
  if (el) {
    const to = parseInt(el.textContent, 10) || 0;
    animateNumber(el, from, to, 0, (v) => String(Math.round(v)));
  }
};

/* the bunk result is written by the click handler above, so this runs
   after it and animates what it left behind */
const calcButton = document.getElementById('calcBunk');
if (calcButton) {
  calcButton.addEventListener('click', () => {
    const box = document.getElementById('bunkResult');
    if (!box || box.style.display !== 'block') return;
    [['currentPercent', 1], ['bunkNum', 0], ['safeBunkLimit', 0], ['finalPercent', 1]]
      .forEach(([id, decimals]) => {
        const el = document.getElementById(id);
        if (!el) return;
        const to = parseFloat(el.textContent) || 0;
        animateNumber(el, 0, to, decimals, (v) => v.toFixed(decimals));
      });
  });
}
