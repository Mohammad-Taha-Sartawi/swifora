// Dashboard theme (dark / day), the same two modes as the Android app.
// Loaded in <head> before the stylesheet paints, so the page never flashes
// the wrong colours. The admin's choice is kept on this device; without one
// the system setting decides.
(function swiforaTheme() {
  'use strict';
  var KEY = 'swifora-admin-theme';
  var BAR = { dark: '#061624', day: '#f8f8f5' };
  var root = document.documentElement;
  var systemDay = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function saved() {
    try {
      var value = window.localStorage.getItem(KEY);
      return value === 'day' || value === 'dark' ? value : null;
    } catch (_) {
      return null;
    }
  }

  function current() {
    return saved() || (systemDay && systemDay.matches ? 'day' : 'dark');
  }

  function apply(theme) {
    if (theme === 'day') root.setAttribute('data-theme', 'day');
    else root.removeAttribute('data-theme');
    var bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.setAttribute('content', BAR[theme]);
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', theme === 'day' ? 'light' : 'dark');
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i += 1) {
      var day = theme === 'day';
      buttons[i].setAttribute('aria-pressed', String(day));
      buttons[i].setAttribute('aria-label', day ? 'التبديل إلى الوضع الليلي' : 'التبديل إلى الوضع النهاري');
      buttons[i].setAttribute('title', day ? 'الوضع الليلي' : 'الوضع النهاري');
      var icon = buttons[i].querySelector('i');
      if (icon) icon.className = day ? 'fas fa-moon' : 'fas fa-sun';
    }
  }

  apply(current());

  if (systemDay && systemDay.addEventListener) {
    systemDay.addEventListener('change', function () {
      if (!saved()) apply(current());
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    apply(current());
    document.addEventListener('click', function (event) {
      var target = event.target instanceof Element ? event.target.closest('[data-theme-toggle]') : null;
      if (!target) return;
      var next = current() === 'day' ? 'dark' : 'day';
      try { window.localStorage.setItem(KEY, next); } catch (_) { /* private mode */ }
      apply(next);
    });
  });
}());
