// Calendar months written "2026-11", and the days of them ("2026-11-30"):
// arithmetic on the text itself, away from any clock. The names are the
// dashboard's (public/js/main.js ARABIC_MONTHS).
const NAMES = Object.freeze([
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
]);

const isMonth = (value) => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const monthOf = (day) => day.slice(0, 7);
const firstDay = (month) => `${month}-01`;

function nextMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
}

function daysIn(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
}

const lastDay = (month) => `${month}-${daysIn(month)}`;

/** The [day]th of [month], or its last day when it is shorter. */
const dayIn = (month, day) => `${month}-${String(Math.min(day, daysIn(month))).padStart(2, '0')}`;

/** Every month from [from] to [to], both included. */
function monthsBetween(from, to) {
  const months = [];
  for (let month = from; month <= to; month = nextMonth(month)) months.push(month);
  return months;
}

/** «تشرين الثاني 2026» */
function monthName(month) {
  const [year, number] = month.split('-').map(Number);
  return `${NAMES[number - 1]} ${year}`;
}

module.exports = {
  dayIn, firstDay, isMonth, lastDay, monthName, monthOf, monthsBetween, nextMonth,
};
