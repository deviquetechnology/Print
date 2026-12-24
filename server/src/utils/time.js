// India Standard Time helpers (tokens reset daily at IST midnight)
const IST_OFFSET_MIN = 330;

function istDateString(d = new Date()) {
  const ist = new Date(d.getTime() + IST_OFFSET_MIN * 60000);
  return ist.toISOString().slice(0, 10);
}

function addDays(date, days) {
  return new Date(new Date(date).getTime() + days * 86400000);
}

function addHours(date, hours) {
  return new Date(new Date(date).getTime() + hours * 3600000);
}

module.exports = { istDateString, addDays, addHours };
