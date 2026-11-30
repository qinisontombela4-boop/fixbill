
/* FixBill: pricing and summary logic. No DOM access, so it can be tested on its own. */
(function (root) {
  var SEV_NAMES = { low: 'Low', med: 'Medium', high: 'High', crit: 'Critical' };

  function r2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

  function money(n) {
    var neg = n < 0;
    var parts = Math.abs(r2(n)).toFixed(2).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (neg ? '-' : '') + 'R ' + parts[0] + '.' + parts[1];
  }

  function dur(m) {
    m = Math.round(m);
    var h = Math.floor(m / 60), r = m % 60;
    if (!h) return r + ' min';
    return h + ' h' + (r ? ' ' + r + ' min' : '');
  }

  function billedMinutes(actual, minMin, step) {
    if (!(actual > 0)) return 0;
    step = Math.max(1, step || 1);
    return Math.max(minMin || 0, Math.ceil(actual / step) * step);
  }

  /* job: {task, actualMin, sev, afterHours, callout, partsCost, partsDesc}
     s:   {rate, minMin, step, callout, markup, afterPct, vat, mult:{low,med,high,crit}} */
  function compute(job, s) {
    var actual = Math.max(0, +job.actualMin || 0);
    var billed = billedMinutes(actual, +s.minMin || 0, +s.step || 1);
    var mult = Math.max(1, +(s.mult && s.mult[job.sev]) || 1);
    var rate = +s.rate || 0;
    var base = r2(billed / 60 * rate);
    var sevAmt = r2(base * (mult - 1));
    var afterAmt = job.afterHours ? r2((base + sevAmt) * (+s.afterPct || 0) / 100) : 0;
    var callout = job.callout ? r2(+s.callout || 0) : 0;
    var partsCost = Math.max(0, +job.partsCost || 0);
    var partsPrice = r2(partsCost * (1 + (+s.markup || 0) / 100));
    var sub = r2(base + sevAmt + afterAmt + callout + partsPrice);
    var vat = s.vat ? r2(sub * 0.15) : 0;

    var lines = [];
    lines.push({
      d: job.task || 'Service',
      sub: 'Labour: ' + dur(billed) + ' billed (' + dur(actual) + ' actual) at ' + money(rate) + '/hour',
      amt: base
    });
    if (mult > 1) lines.push({ d: 'Severity: ' + SEV_NAMES[job.sev], sub: 'Multiplier x' + mult + ' on labour', amt: sevAmt });
    if (afterAmt) lines.push({ d: 'After-hours surcharge', sub: (+s.afterPct || 0) + '% of labour', amt: afterAmt });
    if (callout) lines.push({ d: 'Call-out fee', sub: '', amt: callout });
    if (partsPrice) lines.push({ d: job.partsDesc || 'Parts and software', sub: 'Includes ' + (+s.markup || 0) + '% handling', amt: partsPrice });

    return { actualMin: actual, billedMin: billed, mult: mult, base: base, sevAmt: sevAmt, afterAmt: afterAmt,
             callout: callout, partsPrice: partsPrice, sub: sub, vat: vat, total: r2(sub + vat), lines: lines };
  }

  function summarize(list) {
    var o = { count: list.length, total: 0, paid: 0, outstanding: 0, minutes: 0 };
    list.forEach(function (i) {
      o.total += i.total;
      if (i.paid) o.paid += i.total; else o.outstanding += i.total;
      o.minutes += i.billedMin || 0;
    });
    o.total = r2(o.total); o.paid = r2(o.paid); o.outstanding = r2(o.outstanding);
    return o;
  }

  var api = { compute: compute, summarize: summarize, money: money, dur: dur, r2: r2, billedMinutes: billedMinutes, SEV_NAMES: SEV_NAMES };
  root.FB = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
