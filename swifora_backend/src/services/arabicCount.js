// A number with its word in Arabic: «دقيقة», «دقيقتين», «3 دقائق», «15 دقيقة».
const WORDS = Object.freeze({
  minute: ['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة'],
  hour: ['ساعة', 'ساعتين', 'ساعات', 'ساعة'],
  day: ['يوم', 'يومين', 'أيام', 'يوم'],
  time: ['مرة', 'مرتين', 'مرات', 'مرة'],
  second: ['ثانية', 'ثانيتين', 'ثواني', 'ثانية'],
  ad: ['إعلان واحد', 'إعلانين', 'إعلانات', 'إعلان'],
});

function counted(number, word) {
  const [one, two, few, many] = WORDS[word];
  if (number === 1) return one;
  if (number === 2) return two;
  return `${number} ${number >= 3 && number <= 10 ? few : many}`;
}

module.exports = { counted };
