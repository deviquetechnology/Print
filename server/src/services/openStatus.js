// Shop open / closed / busy + estimated wait, worked out in IST from the shop's weekly timing.
const IST = 330 * 60000;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const toMin = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const fmt = (min) => {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60); const mm = m % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};
const istParts = (d) => { const x = new Date(d.getTime() + IST); return { day: x.getUTCDay(), min: x.getUTCHours() * 60 + x.getUTCMinutes() }; };

/** Is the shop open by its weekly timing at this IST moment? Also handles open-past-midnight. */
function openByHours(hours, day, min) {
  const today = hours[day];
  if (today && !today.closed) {
    const o = toMin(today.open); const c = toMin(today.close);
    if (o === c) return true; // 24 hours
    if (c > o ? min >= o && min < c : min >= o) return true;
  }
  const y = hours[(day + 6) % 7]; // yesterday's slot running past midnight
  if (y && !y.closed) {
    const o = toMin(y.open); const c = toMin(y.close);
    if (c < o && min < c) return true;
  }
  return false;
}

/** Next opening / closing moment (minutes from now), scanning one week minute-steps by slot edges. */
function nextChange(hours, now, wantOpen) {
  // check each 5-minute step for 8 days (2300 checks, cheap)
  for (let step = 5; step <= 8 * 1440; step += 5) {
    const t = new Date(now.getTime() + step * 60000);
    const { day, min } = istParts(t);
    if (openByHours(hours, day, min) === wantOpen) return t;
  }
  return null;
}

function whenLabel(t, now) {
  if (!t) return '';
  const b = istParts(t);
  const days = Math.round((Date.UTC(1970, 0, 1 + Math.floor((t.getTime() + IST) / 86400000)) - Date.UTC(1970, 0, 1 + Math.floor((now.getTime() + IST) / 86400000))) / 86400000);
  const time = fmt(b.min - (b.min % 5));
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  return `${DAYS[b.day]} ${time}`;
}

function hoursLabel(h) {
  if (!h || h.closed) return 'Closed';
  if (toMin(h.open) === toMin(h.close)) return 'Open 24 Hours';
  return `${fmt(toMin(h.open))} – ${fmt(toMin(h.close))}`;
}

/**
 * Status for one shop. pendingJobs = jobs waiting to be printed right now.
 * Returns what the shop dashboard and (filtered by `show`) the customer page need.
 */
function computeStatus(shop, pendingJobs = 0, now = new Date()) {
  const a = shop.availability?.toObject ? shop.availability.toObject() : (shop.availability || {});
  const hours = Array.isArray(a.hours) && a.hours.length === 7 ? a.hours : Array.from({ length: 7 }, () => ({ closed: false, open: '00:00', close: '00:00' }));
  const manualLive = a.manual && a.manual !== 'auto' && (!a.manualUntil || new Date(a.manualUntil) > now);
  const { day, min } = istParts(now);
  let open; let reason;
  if (manualLive) { open = a.manual === 'open'; reason = 'manual'; }
  else if (a.useHours) { open = openByHours(hours, day, min); reason = 'hours'; }
  else { open = true; reason = 'always'; }

  let opensAt = null; let closesAt = null;
  if (!open) {
    if (reason === 'hours') opensAt = nextChange(hours, now, true);
    else if (reason === 'manual' && a.manualUntil) {
      // closed by hand till a time: opens then, or at the next timing slot after it
      const until = new Date(a.manualUntil);
      const u = istParts(until);
      opensAt = !a.useHours || openByHours(hours, u.day, u.min) ? until : nextChange(hours, until, true);
    }
    // closed by hand with no end time: no opening time is promised
  } else if (a.useHours && reason === 'hours') {
    closesAt = nextChange(hours, now, false);
  }

  const threshold = a.busyAtJobs || 5;
  const busy = open && (a.busy === 'on' || (a.busy !== 'off' && pendingJobs >= threshold));
  let waitMinutes = null;
  if (open && a.waitMode === 'manual') waitMinutes = Math.round(a.waitMinutes || 0);
  else if (open && a.waitMode !== 'off') waitMinutes = Math.round(pendingJobs * (a.minutesPerJob || 2));

  const show = { status: a.show?.status !== false, busy: a.show?.busy !== false, wait: a.show?.wait !== false, hours: !!a.show?.hours };
  return {
    open,
    reason,
    busy,
    pendingJobs,
    waitMinutes,
    waitLabel: waitMinutes === null ? '' : waitMinutes <= 2 ? 'No Wait' : `~${waitMinutes >= 60 ? `${Math.floor(waitMinutes / 60)} Hr ${waitMinutes % 60 ? `${waitMinutes % 60} Min` : ''}`.trim() : `${waitMinutes} Min`} Wait`,
    opensAt, opensLabel: whenLabel(opensAt, now),
    closesAt, closesLabel: whenLabel(closesAt, now),
    manualUntil: manualLive ? a.manualUntil || null : null,
    acceptsUploads: open || !!a.acceptWhenClosed,
    note: a.note || '',
    today: a.useHours ? hoursLabel(hours[day]) : 'Open All Day',
    week: a.useHours ? DAYS.map((d, i) => ({ day: d, label: hoursLabel(hours[i]), today: i === day })) : null,
    show,
  };
}

/** What the customer QR page may see (shop chose what to show). */
function publicStatus(st) {
  const out = { open: st.open, acceptsUploads: st.acceptsUploads, show: st.show, note: st.note };
  if (st.show.status) Object.assign(out, { opensLabel: st.opensLabel, closesLabel: st.closesLabel, today: st.today });
  if (st.show.busy && st.open) out.busy = st.busy;
  if (st.show.wait && st.open) Object.assign(out, { waitMinutes: st.waitMinutes, waitLabel: st.waitLabel });
  if (st.show.hours) out.week = st.week;
  if (!st.open) out.opensLabel = st.opensLabel; // always tell a customer when it opens again
  return out;
}

module.exports = { computeStatus, publicStatus, openByHours, hoursLabel, toMin, fmt };
