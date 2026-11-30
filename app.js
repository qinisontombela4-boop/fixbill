/* FixBill app logic. Data lives in localStorage on the phone. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'fixbill.v1';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var DEFAULTS = {
    biz: '', notes: '', vat: false,
    callout: 150, minMin: 30, step: 15, markup: 20, afterPct: 25,
    sevRate: { low: 450, med: 550, high: 700, crit: 900 }
  };

  var state = { settings: clone(DEFAULTS), invoices: [], lastBackup: null };
  var period = 'month';
  var openId = null;
  var memStore = null; // fallback if localStorage is blocked

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayISO() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); }
  function fmtDate(v) {
    if (!v) return '';
    var p = v.split('-'); if (p.length !== 3) return v;
    return parseInt(p[2], 10) + ' ' + MONTHS[parseInt(p[1], 10) - 1] + ' ' + p[0];
  }

  /* ---------- storage ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) merge(JSON.parse(raw));
    } catch (e) { if (memStore) merge(memStore); }
  }
  function merge(d) {
    if (!d || typeof d !== 'object') return;
    if (d.settings) {
      var s = d.settings;
      Object.keys(DEFAULTS).forEach(function (k) {
        if (k === 'sevRate') {
          if (s.sevRate) Object.keys(DEFAULTS.sevRate).forEach(function (m) { if (isFinite(+s.sevRate[m]) && +s.sevRate[m] >= 0) state.settings.sevRate[m] = +s.sevRate[m]; });
          else if (s.mult && +s.rate > 0) { // older saved settings: base rate x multiplier
            Object.keys(DEFAULTS.sevRate).forEach(function (m) { if (isFinite(+s.mult[m])) state.settings.sevRate[m] = Math.round(+s.rate * +s.mult[m]); });
          }
        } else if (s[k] !== undefined) state.settings[k] = s[k];
      });
    }
    if (Array.isArray(d.invoices)) state.invoices = d.invoices;
    if (d.lastBackup) state.lastBackup = d.lastBackup;
  }
  function save() {
    memStore = clone(state);
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch (e) { return false; }
  }

  /* ---------- toast ---------- */
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------- invoice numbering ---------- */
  function nextNumber(dateISO) {
    var ymd = (dateISO || todayISO()).replace(/-/g, '');
    var prefix = 'INV-' + ymd + '-';
    var n = 1;
    state.invoices.forEach(function (i) { if (i.no && i.no.indexOf(prefix) === 0) { var k = parseInt(i.no.slice(prefix.length), 10); if (k >= n) n = k + 1; } });
    return prefix + (n < 100 ? pad(n) : n);
  }

  /* ---------- reading the form ---------- */
  function readJob() {
    return {
      client: $('j-client').value.trim(),
      task: $('j-task').value.trim(),
      actualMin: parseFloat($('j-min').value) || 0,
      sev: $('j-sev').value,
      rateOverride: parseFloat($('j-rate').value) || 0,
      afterHours: $('j-after').checked,
      callout: $('j-callout').checked,
      partsCost: parseFloat($('j-parts').value) || 0,
      partsDesc: $('j-partsdesc').value.trim(),
      date: $('j-date').value || todayISO(),
      no: $('j-no').value.trim()
    };
  }

  /* ---------- invoice rendering ---------- */
  function sheetHTML(inv) {
    var biz = inv.biz || state.settings.biz;
    var notes = inv.notes != null ? inv.notes : state.settings.notes;
    var h = '<div class="sheet"><div class="sheet-head"><div><h3>INVOICE</h3><div class="biz">' + esc(biz || 'Your Business Name') +
      '</div></div><div class="meta">' + esc(inv.no) + '<br>' + esc(fmtDate(inv.date)) + '</div></div>' +
      '<div class="billto"><span class="k">Billed to</span>' + esc(inv.client || 'Client name') + '</div>' +
      '<div class="tbl-wrap"><table><thead><tr><th>Description</th><th class="n">Amount</th></tr></thead><tbody>';
    inv.lines.forEach(function (l) {
      h += '<tr><td>' + esc(l.d) + (l.sub ? '<span class="d">' + esc(l.sub) + '</span>' : '') + '</td><td class="n">' + FB.money(l.amt) + '</td></tr>';
    });
    h += '</tbody></table></div><div class="totals"><div><span>Subtotal</span><span>' + FB.money(inv.sub) + '</span></div>';
    if (inv.vat) h += '<div><span>VAT 15%</span><span>' + FB.money(inv.vat) + '</span></div>';
    h += '<div class="grand"><span>Total due</span><span>' + FB.money(inv.total) + '</span></div></div>' +
         '<div class="notes">' + esc(notes) + '</div></div>';
    return h;
  }

  function currentInvoice() {
    var job = readJob();
    var c = FB.compute(job, state.settings);
    return {
      id: null, no: job.no || nextNumber(job.date), date: job.date, client: job.client, task: job.task,
      sev: job.sev, actualMin: c.actualMin, billedMin: c.billedMin, lines: c.lines,
      sub: c.sub, vat: c.vat, total: c.total, paid: false,
      biz: state.settings.biz, notes: state.settings.notes
    };
  }

  function renderPreview() {
    var inv = currentInvoice();
    $('preview').innerHTML = sheetHTML(inv);
    $('t-amount').textContent = FB.money(inv.total);
    var rate = FB.rateFor(readJob(), state.settings);
    $('t-cap').textContent = inv.actualMin > 0
      ? FB.dur(inv.billedMin) + ' billed' + (inv.billedMin !== inv.actualMin ? ' (' + FB.dur(inv.actualMin) + ' actual)' : '') + ' at ' + FB.money(rate) + '/hour'
      : 'Enter the time taken';
    $('rate-hint').textContent = $('j-rate').value
      ? 'Using your custom rate of ' + FB.money(rate) + '/hour.'
      : FB.SEV_NAMES[inv.sev] + ' severity rate: ' + FB.money(rate) + '/hour. Change it in the Rates tab.';
  }

  function plainText(inv) {
    var o = ['INVOICE ' + inv.no, inv.biz || state.settings.biz || 'Your Business Name', 'Date: ' + fmtDate(inv.date), 'Billed to: ' + (inv.client || 'Client name'), ''];
    inv.lines.forEach(function (l) { o.push(l.d + ' ... ' + FB.money(l.amt)); if (l.sub) o.push('   ' + l.sub); });
    o.push(''); o.push('Subtotal: ' + FB.money(inv.sub));
    if (inv.vat) o.push('VAT 15%: ' + FB.money(inv.vat));
    o.push('TOTAL DUE: ' + FB.money(inv.total));
    var n = (inv.notes != null ? inv.notes : state.settings.notes) || '';
    if (n.trim()) { o.push(''); o.push(n.trim()); }
    return o.join('\n');
  }

  /* ---------- actions on an invoice ---------- */
  function copyText(inv) {
    var text = plainText(inv);
    function manual() { toast('Copy blocked by the browser. Use Share or Save as PDF instead.'); }
    try { navigator.clipboard.writeText(text).then(function () { toast('Copied. Paste it into WhatsApp or email.'); }, manual); }
    catch (e) { manual(); }
  }
  function shareText(inv) {
    if (navigator.share) navigator.share({ title: 'Invoice ' + inv.no, text: plainText(inv) }).catch(function () {});
  }
  function printInvoice(inv) {
    $('print-root').innerHTML = sheetHTML(inv);
    var old = document.title;
    document.title = inv.no + (inv.client ? ' ' + inv.client : '');
    var done = function () { document.title = old; $('print-root').innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(function () { window.print(); }, 50);
  }

  /* ---------- tabs ---------- */
  function showTab(name) {
    ['new', 'history', 'rates'].forEach(function (t) {
      $('v-' + t).hidden = t !== name;
    });
    document.querySelectorAll('.tabs button').forEach(function (b) {
      if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (name === 'history') renderHistory();
    if (name === 'rates') renderBackupNote();
    window.scrollTo(0, 0);
  }

  /* ---------- new invoice form ---------- */
  function resetForm() {
    $('j-client').value = ''; $('j-task').value = ''; $('j-min').value = '';
    $('j-sev').value = 'med'; $('j-rate').value = ''; $('j-after').checked = false; $('j-callout').checked = false;
    $('j-parts').value = ''; $('j-partsdesc').value = '';
    $('j-date').value = todayISO(); $('j-no').value = nextNumber(todayISO());
    renderPreview();
  }
  function fillClients() {
    var seen = {}, html = '';
    state.invoices.slice().reverse().forEach(function (i) {
      if (i.client && !seen[i.client.toLowerCase()]) { seen[i.client.toLowerCase()] = 1; html += '<option value="' + esc(i.client) + '">'; }
    });
    $('clients').innerHTML = html;
  }
  function saveInvoice() {
    var inv = currentInvoice();
    if (!inv.client) { toast('Add the client name first.'); $('j-client').focus(); return; }
    if (!(inv.actualMin > 0)) { toast('Enter the time taken.'); $('j-min').focus(); return; }
    if (state.invoices.some(function (i) { return i.no === inv.no; })) { inv.no = nextNumber(inv.date); $('j-no').value = inv.no; }
    inv.id = 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    state.invoices.push(inv);
    var ok = save();
    toast(ok ? 'Saved ' + inv.no : 'Saved for now, but this browser is blocking storage.');
    fillClients(); resetForm();
  }

  /* ---------- rates form ---------- */
  var RATE_FIELDS = { 'r-callout': 'callout', 'r-min': 'minMin', 'r-step': 'step', 'r-markup': 'markup', 'r-after': 'afterPct' };
  function fillRates() {
    var s = state.settings;
    $('r-biz').value = s.biz; $('r-notes').value = s.notes; $('r-vat').checked = !!s.vat;
    Object.keys(RATE_FIELDS).forEach(function (id) { $(id).value = s[RATE_FIELDS[id]]; });
    ['low', 'med', 'high', 'crit'].forEach(function (m) { $('r-' + m).value = s.sevRate[m]; });
    $('j-biz').value = s.biz;
  }
  function readRates() {
    var s = state.settings;
    s.biz = $('r-biz').value.trim(); s.notes = $('r-notes').value; s.vat = $('r-vat').checked;
    Object.keys(RATE_FIELDS).forEach(function (id) {
      var v = parseFloat($(id).value); if (isFinite(v) && v >= 0) s[RATE_FIELDS[id]] = v;
    });
    ['low', 'med', 'high', 'crit'].forEach(function (m) {
      var v = parseFloat($('r-' + m).value); if (isFinite(v) && v >= 0) s.sevRate[m] = v;
    });
    $('j-biz').value = s.biz;
    save(); renderPreview();
  }
  function readBizFromInvoiceTab() {
    state.settings.biz = $('j-biz').value.trim();
    $('r-biz').value = state.settings.biz;
    save(); renderPreview();
  }

  /* ---------- history ---------- */
  function setupPeriodPickers() {
    var years = {}, nowY = new Date().getFullYear();
    years[nowY] = 1;
    state.invoices.forEach(function (i) { years[(i.date || '').slice(0, 4)] = 1; });
    var ys = Object.keys(years).filter(Boolean).sort().reverse();
    var cur = $('h-year').value || String(nowY);
    $('h-year').innerHTML = ys.map(function (y) { return '<option>' + y + '</option>'; }).join('');
    $('h-year').value = ys.indexOf(cur) > -1 ? cur : String(nowY);
    if (!$('h-month').value) $('h-month').value = todayISO().slice(0, 7);
  }
  function inPeriod(i) {
    var d = i.date || '';
    if (period === 'month') return d.slice(0, 7) === $('h-month').value;
    if (period === 'year') return d.slice(0, 4) === $('h-year').value;
    return true;
  }
  function renderHistory() {
    setupPeriodPickers();
    $('h-month').hidden = period !== 'month';
    $('h-year').hidden = period !== 'year';
    document.querySelectorAll('.seg button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.period === period)); });

    var list = state.invoices.filter(inPeriod);
    var q = $('h-search').value.trim().toLowerCase();
    var shown = q ? list.filter(function (i) { return (i.client + ' ' + i.task + ' ' + i.no).toLowerCase().indexOf(q) > -1; }) : list;
    shown = shown.slice().sort(function (a, b) { return (b.date + b.no).localeCompare(a.date + a.no); });

    var sm = FB.summarize(list);
    $('sum-total').textContent = FB.money(sm.total);
    $('sum-paid').textContent = FB.money(sm.paid);
    $('sum-out').textContent = FB.money(sm.outstanding);
    $('sum-count').textContent = sm.count;
    $('sum-hours').textContent = sm.count ? FB.dur(sm.minutes) + ' billed' : '';

    // breakdown for Year (by month) and All time (by year)
    var bc = $('breakdown-card');
    if (period === 'month' || !list.length) { bc.hidden = true; }
    else {
      var buckets = {}, order = [];
      list.forEach(function (i) {
        var k = period === 'year' ? (i.date || '').slice(0, 7) : (i.date || '').slice(0, 4);
        if (!buckets[k]) { buckets[k] = 0; order.push(k); }
        buckets[k] += i.total;
      });
      order.sort();
      var max = Math.max.apply(null, order.map(function (k) { return buckets[k]; })) || 1;
      $('breakdown-title').textContent = period === 'year' ? 'By month' : 'By year';
      $('breakdown').innerHTML = order.map(function (k) {
        var label = period === 'year' ? MONTHS[parseInt(k.slice(5), 10) - 1] : k;
        return '<div class="bd-row"><span>' + label + '</span><span class="bd-bar"><i style="width:' + Math.max(2, buckets[k] / max * 100) + '%"></i></span><span class="bd-amt">' + FB.money(buckets[k]) + '</span></div>';
      }).join('');
      bc.hidden = false;
    }

    $('h-list').innerHTML = shown.map(function (i) {
      return '<button type="button" class="inv-row" data-id="' + esc(i.id) + '"><div class="r1"><b>' + esc(i.client) + '</b><span class="amt">' + FB.money(i.total) + '</span></div>' +
        '<div class="r2"><span>' + esc(fmtDate(i.date)) + ' · ' + esc(i.task || 'Service') + '</span><span class="pill ' + (i.paid ? 'paid' : 'unpaid') + '">' + (i.paid ? 'Paid' : 'Unpaid') + '</span></div></button>';
    }).join('');
    $('h-empty').hidden = shown.length > 0;
  }

  function findInv(id) { for (var i = 0; i < state.invoices.length; i++) if (state.invoices[i].id === id) return state.invoices[i]; return null; }

  function openDetail(id) {
    var inv = findInv(id); if (!inv) return;
    openId = id;
    $('d-sheet').innerHTML = sheetHTML(inv);
    $('d-meta').textContent = inv.paid ? 'Marked as paid.' : 'Not yet paid.';
    $('d-paid').textContent = inv.paid ? 'Mark as unpaid' : 'Mark as paid';
    var del = $('d-del'); del.textContent = 'Delete'; del.classList.remove('armed');
    $('detail').hidden = false;
    $('detail').scrollTop = 0;
  }
  function closeDetail() { $('detail').hidden = true; openId = null; renderHistory(); }

  /* ---------- CSV and backup ---------- */
  function csvCell(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function download(name, mime, text) {
    var url = URL.createObjectURL(new Blob([text], { type: mime }));
    var a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function exportCSV() {
    var list = state.invoices.filter(inPeriod).sort(function (a, b) { return a.date.localeCompare(b.date); });
    if (!list.length) { toast('Nothing to export for this period.'); return; }
    var rows = [['Invoice', 'Date', 'Client', 'Task', 'Severity', 'Minutes actual', 'Minutes billed', 'Subtotal', 'VAT', 'Total', 'Paid']];
    list.forEach(function (i) { rows.push([i.no, i.date, i.client, i.task, FB.SEV_NAMES[i.sev] || i.sev, i.actualMin, i.billedMin, i.sub, i.vat, i.total, i.paid ? 'Yes' : 'No']); });
    download('fixbill-' + period + '.csv', 'text/csv', rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n'));
  }
  function backup() {
    state.lastBackup = new Date().toISOString(); save();
    download('fixbill-backup-' + todayISO() + '.json', 'application/json', JSON.stringify({ app: 'fixbill', version: 1, settings: state.settings, invoices: state.invoices }, null, 2));
    renderBackupNote(); toast('Backup downloaded.');
  }
  function restore(file) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        if (!d || d.app !== 'fixbill' || !Array.isArray(d.invoices)) throw new Error('bad');
        var have = {}; state.invoices.forEach(function (i) { have[i.id] = 1; });
        var added = 0;
        d.invoices.forEach(function (i) { if (i && i.id && !have[i.id]) { state.invoices.push(i); added++; } });
        if (d.settings) merge({ settings: d.settings });
        save(); fillRates(); fillClients(); renderPreview();
        toast('Restored. ' + added + ' invoice' + (added === 1 ? '' : 's') + ' added.');
      } catch (e) { toast('That file is not a FixBill backup.'); }
    };
    r.readAsText(file);
  }
  function renderBackupNote() {
    $('backup-note').textContent = state.lastBackup
      ? 'Last backup: ' + fmtDate(state.lastBackup.slice(0, 10)) + '. ' + state.invoices.length + ' invoices saved.'
      : 'No backup yet. ' + state.invoices.length + ' invoices saved.';
  }

  /* ---------- wire up ---------- */
  function init() {
    // Tab buttons first, so navigation still works even if something later fails.
    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        try { showTab(b.dataset.tab); } catch (e) { toast('Something went wrong opening that page.'); }
      });
    });
    load();
    fillRates(); fillClients();
    $('j-date').value = todayISO(); $('j-no').value = nextNumber(todayISO());
    $('h-month').value = todayISO().slice(0, 7);
    if (navigator.share) { $('b-share').hidden = false; $('d-share').hidden = false; }

    $('j-biz').addEventListener('input', readBizFromInvoiceTab);

    ['j-client', 'j-task', 'j-min', 'j-sev', 'j-rate', 'j-after', 'j-callout', 'j-parts', 'j-partsdesc', 'j-date', 'j-no'].forEach(function (id) {
      $(id).addEventListener('input', renderPreview);
      $(id).addEventListener('change', renderPreview);
    });
    $('j-date').addEventListener('change', function () { $('j-no').value = nextNumber($('j-date').value); renderPreview(); });

    Object.keys(RATE_FIELDS).concat(['r-biz', 'r-notes', 'r-vat', 'r-low', 'r-med', 'r-high', 'r-crit']).forEach(function (id) {
      $(id).addEventListener('input', readRates); $(id).addEventListener('change', readRates);
    });

    $('b-save').addEventListener('click', saveInvoice);
    $('b-pdf').addEventListener('click', function () { var i = currentInvoice(); if (!(i.actualMin > 0)) { toast('Enter the time taken first.'); return; } printInvoice(i); });
    $('b-copy').addEventListener('click', function () { copyText(currentInvoice()); });
    $('b-share').addEventListener('click', function () { shareText(currentInvoice()); });

    document.querySelectorAll('.seg button').forEach(function (b) { b.addEventListener('click', function () { period = b.dataset.period; renderHistory(); }); });
    ['h-month', 'h-year', 'h-search'].forEach(function (id) { $(id).addEventListener('input', renderHistory); $(id).addEventListener('change', renderHistory); });
    $('h-list').addEventListener('click', function (e) { var b = e.target.closest('.inv-row'); if (b) openDetail(b.dataset.id); });
    $('b-csv').addEventListener('click', exportCSV);

    $('d-close').addEventListener('click', closeDetail);
    $('d-print').addEventListener('click', function () { var i = findInv(openId); if (i) printInvoice(i); });
    $('d-copy').addEventListener('click', function () { var i = findInv(openId); if (i) copyText(i); });
    $('d-share').addEventListener('click', function () { var i = findInv(openId); if (i) shareText(i); });
    $('d-paid').addEventListener('click', function () {
      var i = findInv(openId); if (!i) return; i.paid = !i.paid; save(); openDetail(openId);
      toast(i.paid ? 'Marked as paid.' : 'Marked as unpaid.');
    });
    $('d-del').addEventListener('click', function () {
      var btn = $('d-del');
      if (!btn.classList.contains('armed')) { btn.classList.add('armed'); btn.textContent = 'Tap again to delete'; setTimeout(function () { btn.classList.remove('armed'); btn.textContent = 'Delete'; }, 3500); return; }
      state.invoices = state.invoices.filter(function (i) { return i.id !== openId; });
      save(); fillClients(); closeDetail(); toast('Invoice deleted.');
    });

    $('b-backup').addEventListener('click', backup);
    $('b-restore').addEventListener('click', function () { $('f-restore').click(); });
    $('f-restore').addEventListener('change', function (e) { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ''; });

    renderPreview();

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }
  init();
})();
