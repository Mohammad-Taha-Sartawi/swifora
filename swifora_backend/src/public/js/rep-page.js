// The copy button of a rep's own page (views/admin/rep-page.ejs). Written for
// any phone: an old browser stops at the first word it does not know, and
// then the button does nothing.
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
