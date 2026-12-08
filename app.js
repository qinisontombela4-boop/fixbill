/* FixBill app logic. Data lives in localStorage on the phone. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'fixbill.v1';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  var DEFAULTS = {
    biz: '', notes: '', vat: false, invPrefix: 'INV-', nextNo: 1, numbering: 'month', counters: {}, logo: null,
    bank: { holder: '', bank: '', type: '', acc: '', branch: '', other: '', useRef: true },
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
        } else if (k === 'bank') {
          if (s.bank && typeof s.bank === 'object') Object.keys(DEFAULTS.bank).forEach(function (f) { if (s.bank[f] !== undefined) state.settings.bank[f] = s.bank[f]; });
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
  // Three ways to number invoices (Rates tab):
  //   month: INV-2026-12-001, a fresh sequence each month (by the invoice date)
  //   year:  INV-2026-0001, a fresh sequence each year
  //   all:   INV-0001, one running number
  // The sequence moves on every time an invoice is saved, and a number is never handed out twice.
  var noTouched = false; // true once the user types their own number into the form
  function padN(n, width) { var s = String(n); while (s.length < width) s = '0' + s; return s; }
  function numberHead(mode, dateISO) {
    var prefix = state.settings.invPrefix || '';
    if (mode === 'month') return { key: dateISO.slice(0, 7), head: prefix + dateISO.slice(0, 7) + '-', width: 3 };
    if (mode === 'year') return { key: dateISO.slice(0, 4), head: prefix + dateISO.slice(0, 4) + '-', width: 4 };
    return null;
  }
  function maxSeq(head) {
    var max = 0;
    state.invoices.forEach(function (i) {
      if (i.no && String(i.no).indexOf(head) === 0) { var rest = String(i.no).slice(head.length); if (/^\d+$/.test(rest)) max = Math.max(max, parseInt(rest, 10)); }
    });
    return max;
  }
  function nextNumber(dateISO) {
    var st = state.settings, prefix = st.invPrefix || '';
    var d = dateISO || ($('j-date') && $('j-date').value) || todayISO();
    var used = {}; state.invoices.forEach(function (i) { used[i.no] = 1; });
    var h = numberHead(st.numbering, d), n;
    if (h) {
      n = Math.max(+(st.counters || {})[h.key] || 0, maxSeq(h.head)) + 1;
      while (used[h.head + padN(n, h.width)]) n++;
      return h.head + padN(n, h.width);
    }
    n = Math.max(1, Math.floor(+st.nextNo || 1));
    while (used[prefix + padN(n, 4)]) n++;
    return prefix + padN(n, 4);
  }
  function bumpCounter(no, dateISO) {
    var st = state.settings, prefix = st.invPrefix || '';
    var m = /(\d+)$/.exec(no || '');
    if (!m) return;
    var seq = parseInt(m[1], 10), h = numberHead(st.numbering, dateISO || todayISO());
    if (h) {
      if (String(no).indexOf(h.head) !== 0) return;
      if (!st.counters) st.counters = {};
      if (seq > (+st.counters[h.key] || 0)) st.counters[h.key] = seq;
    } else {
      if (String(no).indexOf(prefix) !== 0) return;
      if (seq + 1 > (+st.nextNo || 1)) st.nextNo = seq + 1;
    }
  }
  function refreshNumber() { if (!noTouched) $('j-no').value = nextNumber(); }
  function updateNumberingUI() {
    $('f-nextno').hidden = state.settings.numbering !== 'all';
    $('num-hint').textContent = 'Next invoice number: ' + nextNumber();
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
  // Banking details as label/value rows. A saved invoice keeps the details it was made with.
  function bankRows(inv) {
    var b = inv.bank != null ? inv.bank : state.settings.bank, r = [];
    if (!b) return r;
    [['Account holder', b.holder], ['Bank', b.bank], ['Account type', b.type], ['Account number', b.acc], ['Branch code', b.branch]].forEach(function (x) {
      if (String(x[1] || '').trim()) r.push([x[0], String(x[1]).trim()]);
    });
    if (r.length && b.useRef !== false && inv.no) r.push(['Payment reference', inv.no]);
    if (String(b.other || '').trim()) r.push(['Other payment option', String(b.other).trim()]);
    return r;
  }

  function sheetHTML(inv) {
    var biz = inv.biz || state.settings.biz;
    var notes = inv.notes != null ? inv.notes : state.settings.notes;
    var logo = state.settings.logo;
    var h = '<div class="sheet">' + (logo && logo.data ? '<div class="sheet-logo"><img alt="" src="' + logo.data + '"></div>' : '') +
      '<div class="sheet-head"><div><h3>INVOICE</h3><div class="biz">' + esc(biz || 'Your Business Name') +
      '</div></div><div class="meta">' + esc(inv.no) + '<br>' + esc(fmtDate(inv.date)) + '</div></div>' +
      '<div class="billto"><span class="k">Billed to</span>' + esc(inv.client || 'Client name') + '</div>' +
      '<div class="tbl-wrap"><table><thead><tr><th>Description</th><th class="n">Amount</th></tr></thead><tbody>';
    inv.lines.forEach(function (l) {
      h += '<tr><td>' + esc(l.d) + (l.sub ? '<span class="d">' + esc(l.sub) + '</span>' : '') + '</td><td class="n">' + FB.money(l.amt) + '</td></tr>';
    });
    h += '</tbody></table></div><div class="totals"><div><span>Subtotal</span><span>' + FB.money(inv.sub) + '</span></div>';
    if (inv.vat) h += '<div><span>VAT 15%</span><span>' + FB.money(inv.vat) + '</span></div>';
    h += '<div class="grand"><span>Total due</span><span>' + FB.money(inv.total) + '</span></div></div>';
    var bank = bankRows(inv);
    if (bank.length) {
      h += '<div class="bank"><span class="k">Banking details</span><dl>' +
        bank.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl></div>';
    }
    h += '<div class="notes">' + esc(notes) + '</div></div>';
    return h;
  }

  function currentInvoice() {
    var job = readJob();
    var c = FB.compute(job, state.settings);
    return {
      id: null, no: job.no || nextNumber(job.date), date: job.date, client: job.client, task: job.task,
      sev: job.sev, actualMin: c.actualMin, billedMin: c.billedMin, lines: c.lines,
      sub: c.sub, vat: c.vat, total: c.total, paid: false,
      biz: state.settings.biz, notes: state.settings.notes, bank: clone(state.settings.bank)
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
    var bank = bankRows(inv);
    if (bank.length) { o.push(''); o.push('Banking details:'); bank.forEach(function (r) { o.push(r[0] + ': ' + r[1]); }); }
    var n = (inv.notes != null ? inv.notes : state.settings.notes) || '';
    if (n.trim()) { o.push(''); o.push(n.trim()); }
    return o.join('\n');
  }

  /* ---------- actions on an invoice ---------- */
  function copyText(inv) {
    var text = plainText(inv);
    function manual() { toast('Copy blocked by the browser. Use Share PDF instead.'); }
    try { navigator.clipboard.writeText(text).then(function () { toast('Copied. Paste it into WhatsApp or email.'); }, manual); }
    catch (e) { manual(); }
  }

  /* ---------- PDF: build a real file, then share it or download it ---------- */
  function pdfFile(inv) {
    var totals = [['Subtotal', FB.money(inv.sub)]];
    if (inv.vat) totals.push(['VAT 15%', FB.money(inv.vat)]);
    var bytes = FBPDF.build({
      title: inv.no, biz: inv.biz || state.settings.biz, no: inv.no, dateText: fmtDate(inv.date), client: inv.client,
      lines: inv.lines.map(function (l) { return { d: l.d, sub: l.sub, amt: FB.money(l.amt) }; }),
      totals: totals, grand: ['Total due', FB.money(inv.total)], bank: bankRows(inv), logo: logoForPdf(),
      notes: inv.notes != null ? inv.notes : state.settings.notes
    });
    var name = (inv.no + (inv.client ? ' ' + inv.client : '')).replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'invoice';
    return { blob: new Blob([bytes], { type: 'application/pdf' }), name: name + '.pdf' };
  }
  function downloadInvoice(inv) {
    try { var f = pdfFile(inv); downloadBlob(f.name, f.blob); toast('PDF saved: ' + f.name); }
    catch (e) { toast('Could not make the PDF.'); }
  }
  function shareInvoice(inv) {
    var f;
    try { f = pdfFile(inv); } catch (e) { toast('Could not make the PDF.'); return; }
    var file = null;
    try { file = new File([f.blob], f.name, { type: 'application/pdf' }); } catch (e) { /* old browser */ }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'Invoice ' + inv.no }).catch(function (err) {
        if (!err || err.name !== 'AbortError') { downloadBlob(f.name, f.blob); toast('Sharing failed, so the PDF was saved to your phone instead.'); }
      });
    } else {
      downloadBlob(f.name, f.blob);
      toast('This browser cannot share files, so the PDF was saved instead.');
    }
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
    if (name === 'rates') { renderBackupNote(); updateNumberingUI(); }
    window.scrollTo(0, 0);
  }

  /* ---------- new invoice form ---------- */
  function resetForm() {
    $('j-client').value = ''; $('j-task').value = ''; $('j-min').value = '';
    $('j-sev').value = 'med'; $('j-rate').value = ''; $('j-after').checked = false; $('j-callout').checked = false;
    $('j-parts').value = ''; $('j-partsdesc').value = '';
    $('j-date').value = todayISO(); noTouched = false; $('j-no').value = nextNumber();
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
    if (!inv.client) { toast('Add the client name first.'); $('j-client').focus(); return null; }
    if (!(inv.actualMin > 0)) { toast('Enter the time taken.'); $('j-min').focus(); return null; }
    if (state.invoices.some(function (i) { return i.no === inv.no; })) { inv.no = nextNumber(inv.date); }
    inv.id = 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    state.invoices.push(inv);
    bumpCounter(inv.no, inv.date);
    $('r-nextno').value = state.settings.nextNo;
    var ok = save();
    toast(ok ? 'Saved ' + inv.no : 'Saved for now, but this browser is blocking storage.');
    fillClients(); resetForm();
    return inv;
  }

  /* ---------- rates form ---------- */
  /* ---------- company logo: shrunk, flattened onto white and stored as a JPEG ---------- */
  function renderLogoBox() {
    var L = state.settings.logo, box = $('logo-box');
    if (L && L.data) { box.innerHTML = '<img alt="Company logo" src="' + L.data + '">'; $('b-logo-rm').hidden = false; $('b-logo').textContent = 'Change logo'; }
    else { box.textContent = 'No logo'; $('b-logo-rm').hidden = true; $('b-logo').textContent = 'Choose logo'; }
  }
  function processLogo(file) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!img.width || !img.height) { toast('That image has no size. Try a PNG or JPG.'); return; }
      var sc = Math.min(1, 480 / img.width, 240 / img.height);
      var w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var x = c.getContext('2d'); x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
      state.settings.logo = { data: c.toDataURL('image/jpeg', 0.9), w: w, h: h };
      var ok = save(); renderLogoBox(); renderPreview();
      toast(ok ? 'Logo saved.' : 'Logo added, but this browser is blocking storage.');
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('That file could not be read as an image. Try a PNG or JPG.'); };
    img.src = url;
  }
  function logoForPdf() {
    var L = state.settings.logo;
    if (!L || !L.data) return null;
    try {
      var bin = atob(L.data.split(',')[1]), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { bytes: bytes, w: L.w, h: L.h };
    } catch (e) { return null; }
  }

  var BANK_FIELDS = { 'b-holder': 'holder', 'b-bank': 'bank', 'b-type': 'type', 'b-acc': 'acc', 'b-branch': 'branch', 'b-other': 'other' };
  var RATE_FIELDS = { 'r-callout': 'callout', 'r-min': 'minMin', 'r-step': 'step', 'r-markup': 'markup', 'r-after': 'afterPct' };
  function fillRates() {
    var s = state.settings;
    $('r-biz').value = s.biz; $('r-notes').value = s.notes; $('r-vat').checked = !!s.vat;
    Object.keys(BANK_FIELDS).forEach(function (id) { $(id).value = s.bank[BANK_FIELDS[id]] || ''; });
    $('b-useref').checked = s.bank.useRef !== false;
    renderLogoBox();
    $('r-prefix').value = s.invPrefix; $('r-nextno').value = s.nextNo; $('r-numbering').value = s.numbering;
    updateNumberingUI();
    Object.keys(RATE_FIELDS).forEach(function (id) { $(id).value = s[RATE_FIELDS[id]]; });
    ['low', 'med', 'high', 'crit'].forEach(function (m) { $('r-' + m).value = s.sevRate[m]; });
    $('j-biz').value = s.biz;
  }
  function readRates() {
    var s = state.settings;
    s.biz = $('r-biz').value.trim(); s.notes = $('r-notes').value; s.vat = $('r-vat').checked;
    Object.keys(BANK_FIELDS).forEach(function (id) { s.bank[BANK_FIELDS[id]] = $(id).value.trim(); });
    s.bank.useRef = $('b-useref').checked;
    s.invPrefix = $('r-prefix').value.trim();
    s.numbering = $('r-numbering').value;
    var nn = parseInt($('r-nextno').value, 10); if (isFinite(nn) && nn >= 1) s.nextNo = nn;
    Object.keys(RATE_FIELDS).forEach(function (id) {
      var v = parseFloat($(id).value); if (isFinite(v) && v >= 0) s[RATE_FIELDS[id]] = v;
    });
    ['low', 'med', 'high', 'crit'].forEach(function (m) {
      var v = parseFloat($('r-' + m).value); if (isFinite(v) && v >= 0) s.sevRate[m] = v;
    });
    $('j-biz').value = s.biz;
    save(); refreshNumber(); updateNumberingUI(); renderPreview();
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

    // List grouped under a heading for each month, newest first, with that month's count and total.
    var groups = {};
    shown.forEach(function (i) { var k = (i.date || '').slice(0, 7); (groups[k] = groups[k] || []).push(i); });
    var html = '', lastKey = null;
    shown.forEach(function (i) {
      var k = (i.date || '').slice(0, 7);
      if (k !== lastKey) {
        lastKey = k;
        var g = groups[k], tot = 0; g.forEach(function (x) { tot += x.total; });
        var label = /^\d{4}-\d{2}$/.test(k) ? MONTHS_FULL[parseInt(k.slice(5), 10) - 1] + ' ' + k.slice(0, 4) : 'No date';
        html += '<div class="grp"><span>' + esc(label) + '</span><span>' + g.length + (g.length === 1 ? ' invoice' : ' invoices') + ' · ' + FB.money(tot) + '</span></div>';
      }
      html += '<button type="button" class="inv-row" data-id="' + esc(i.id) + '"><div class="r1"><b>' + esc(i.client) + '</b><span class="amt">' + FB.money(i.total) + '</span></div>' +
        '<div class="r2"><span>' + esc(i.no) + ' · ' + esc(fmtDate(i.date)) + ' · ' + esc(i.task || 'Service') + '</span><span class="pill ' + (i.paid ? 'paid' : 'unpaid') + '">' + (i.paid ? 'Paid' : 'Unpaid') + '</span></div></button>';
    });
    $('h-list').innerHTML = html;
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
  function downloadBlob(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  }
  function download(name, mime, text) { downloadBlob(name, new Blob([text], { type: mime })); }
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
    $('j-date').value = todayISO(); $('j-no').value = nextNumber();
    $('h-month').value = todayISO().slice(0, 7);

    $('j-biz').addEventListener('input', readBizFromInvoiceTab);

    ['j-client', 'j-task', 'j-min', 'j-sev', 'j-rate', 'j-after', 'j-callout', 'j-parts', 'j-partsdesc', 'j-date', 'j-no'].forEach(function (id) {
      $(id).addEventListener('input', renderPreview);
      $(id).addEventListener('change', renderPreview);
    });
    $('j-no').addEventListener('input', function () { noTouched = true; });
    // The invoice date decides which month or year the number belongs to.
    ['input', 'change'].forEach(function (ev) { $('j-date').addEventListener(ev, function () { refreshNumber(); renderPreview(); }); });

    Object.keys(RATE_FIELDS).concat(Object.keys(BANK_FIELDS), ['b-useref', 'r-biz', 'r-notes', 'r-vat', 'r-prefix', 'r-nextno', 'r-numbering', 'r-low', 'r-med', 'r-high', 'r-crit']).forEach(function (id) {
      $(id).addEventListener('input', readRates); $(id).addEventListener('change', readRates);
    });

    $('b-save').addEventListener('click', saveInvoice);
    // Sharing or downloading saves the invoice first, so its number is never used twice.
    $('b-share').addEventListener('click', function () { var i = saveInvoice(); if (i) shareInvoice(i); });
    $('b-pdf').addEventListener('click', function () { var i = saveInvoice(); if (i) downloadInvoice(i); });
    $('b-copy').addEventListener('click', function () { copyText(currentInvoice()); });

    document.querySelectorAll('.seg button').forEach(function (b) { b.addEventListener('click', function () { period = b.dataset.period; renderHistory(); }); });
    ['h-month', 'h-year'].forEach(function (id) { $(id).addEventListener('input', renderHistory); $(id).addEventListener('change', renderHistory); });
    // Search redraws only while typing. A redraw on blur would swallow the first tap on a result.
    $('h-search').addEventListener('input', renderHistory);
    $('h-list').addEventListener('click', function (e) { var b = e.target.closest('.inv-row'); if (b) openDetail(b.dataset.id); });
    $('b-csv').addEventListener('click', exportCSV);

    $('d-close').addEventListener('click', closeDetail);
    $('d-sharepdf').addEventListener('click', function () { var i = findInv(openId); if (i) shareInvoice(i); });
    $('d-dlpdf').addEventListener('click', function () { var i = findInv(openId); if (i) downloadInvoice(i); });
    $('d-copy').addEventListener('click', function () { var i = findInv(openId); if (i) copyText(i); });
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
    $('b-logo').addEventListener('click', function () { $('f-logo').click(); });
    $('f-logo').addEventListener('change', function (e) { if (e.target.files[0]) processLogo(e.target.files[0]); e.target.value = ''; });
    $('b-logo-rm').addEventListener('click', function () { state.settings.logo = null; save(); renderLogoBox(); renderPreview(); toast('Logo removed.'); });
    $('b-restore').addEventListener('click', function () { $('f-restore').click(); });
    $('f-restore').addEventListener('change', function (e) { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ''; });

    renderPreview();

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }
  init();
})();
