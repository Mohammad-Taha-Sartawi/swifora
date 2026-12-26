// A rep's own page (views/admin/rep-page.ejs): its copy button, and his
// figures asked for again while it is open. Written for any phone: an old
// browser stops at the first word it does not know, and then nothing works.
(function () {
  var button = document.getElementById('repCopy');
  if (!button) return;
  var code = document.getElementById('repCode');
  var words = document.getElementById('repCopyText');
  var said = document.getElementById('repSaid');
  var back = null;

  /** Marks the code; copies it by the old way. Returns whether it was copied. */
  function copyMarked() {
    var range = document.createRange();
    range.selectNodeContents(code);
    var selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      if (!document.execCommand('copy')) return false;
    } catch (error) {
      return false;
    }
    selection.removeAllRanges();
    return true;
  }

  function show(copied) {
    // Not copied: it stays marked, to copy by hand.
    words.textContent = copied ? 'انتسخ الكود' : 'انسخ الكود';
    said.textContent = copied ? '' : 'الكود معلّم. اضغط عليه مطوّل وانسخه.';
    clearTimeout(back);
    back = setTimeout(function () { words.textContent = 'انسخ الكود'; }, 2500);
  }

  button.addEventListener('click', function () {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code.textContent.trim()).then(
        function () { show(true); },
        function () { show(copyMarked()); }
      );
    } else {
      show(copyMarked());
    }
  });
}());

// His figures, live: the page itself is asked for again twice a minute while
// he looks at it, and at once when he comes back to it.
(function () {
  var now = document.getElementById('repNow');
  if (!now) return;
  var EVERY = 30000;
  var asking = false;
  var timer = null;

  function codeOf(page) {
    var code = page.getElementById('repCode');
    return code ? code.textContent : '';
  }

  function off() {
    var live = document.getElementById('repLive');
    if (!live || now.className === 'is-off') return;
    now.className = 'is-off';
    live.textContent = 'ما في اتصال هلأ. الرقم من آخر تحديث، وبيرجع يتحدّث لحاله.';
  }

  function later() {
    clearTimeout(timer);
    timer = setTimeout(ask, EVERY);
  }

  function ask() {
    if (asking) return;
    if (document.hidden) { later(); return; }
    asking = true;
    var request = new XMLHttpRequest();
    request.onloadend = function () {
      asking = false;
      var page = request.status === 200 ? request.response : null;
      var fresh = page && page.getElementById('repNow');
      // His address was renewed, or his code stopped or started: the whole page again.
      if (request.status === 404 || (fresh && codeOf(page) !== codeOf(document))) { window.location.reload(); return; }
      if (fresh) {
        now.innerHTML = fresh.innerHTML;
        now.className = '';
      } else {
        off();
      }
      later();
    };
    request.open('GET', window.location.pathname);
    request.responseType = 'document';
    request.timeout = 20000;
    request.send();
  }

  document.addEventListener('visibilitychange', function () { if (!document.hidden) ask(); });
  later();
}());
