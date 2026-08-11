const CONFIG = { dayStartHour: 10, dayEndHour: 22, slotMin: 20, ratePerHour: 3 };
const SLOTS_PER_DAY = ((CONFIG.dayEndHour - CONFIG.dayStartHour) * 60) / CONFIG.slotMin;
const PRICE_PER_SLOT = CONFIG.ratePerHour * (CONFIG.slotMin / 60); // $1

function price(startSlot, endSlot) {
  return Math.round((endSlot - startSlot) * PRICE_PER_SLOT * 100) / 100;
}

// day is 'YYYY-MM-DD', slotIdx is offset from CONFIG.dayStartHour in slotMin steps
function slotToDate(day, slotIdx) {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const totalMin = CONFIG.dayStartHour * 60 + slotIdx * CONFIG.slotMin;
  dt.setMinutes(dt.getMinutes() + totalMin);
  return dt;
}

function isValidSlotRange(startSlot, endSlot) {
  return (
    Number.isInteger(startSlot) &&
    Number.isInteger(endSlot) &&
    startSlot >= 0 &&
    endSlot <= SLOTS_PER_DAY &&
    endSlot > startSlot
  );
}

module.exports = { CONFIG, SLOTS_PER_DAY, PRICE_PER_SLOT, price, slotToDate, isValidSlotRange };
