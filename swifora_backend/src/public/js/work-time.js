// A staff member's hours in the dashboard (services/staffWorkTime.js): the
// line that says they end in a few minutes, and the way out when they do.
// Uses main.js: signOutForIdle, formatDisplayTime.
(function workTime() {
  const warning = document.getElementById('workTimeWarning');
  if (!warning) return;
  let endsAt = null;

  function draw() {
    const left = endsAt ? endsAt.getTime() - Date.now() : 0;
    warning.hidden = !endsAt || left <= 0;
    if (warning.hidden) return;
    const minutes = Math.ceil(left / 60000);
    warning.textContent = `وقتك باللوحة بيخلص الساعة ${formatDisplayTime(endsAt)} (${minutes === 1 ? 'بعد دقيقة' : `بعد ${minutes} دقايق`}). احفظ اللي بإيدك: اللوحة بتسكّر لحالها.`;
  }

  document.addEventListener('admin:work-time', (event) => {
    const { over, endsAt: end } = event.detail || {};
    if (over) {
      signOutForIdle(over);
      return;
    }
    endsAt = end ? new Date(end) : null;
    draw();
  });
  setInterval(draw, 10 * 1000);
}());
