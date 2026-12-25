// The copy button of a rep's own page (views/admin/rep-page.ejs).
const copyButton = document.querySelector('[data-copy]');
copyButton?.addEventListener('click', async () => {
  const shown = document.querySelector('[data-code]');
  let copied = true;
  try {
    await navigator.clipboard.writeText(shown.textContent.trim());
  } catch {
    // No clipboard in this browser: marked, to copy by hand.
    window.getSelection().selectAllChildren(shown);
    copied = false;
  }
  copyButton.textContent = copied ? 'انتسخ الكود' : 'الكود معلّم، انسخه بإيدك';
  setTimeout(() => { copyButton.textContent = 'انسخ الكود'; }, 2500);
});
