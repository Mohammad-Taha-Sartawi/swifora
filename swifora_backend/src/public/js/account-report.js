// Statement and invoice pages: the "print / save as PDF" button.
document.querySelectorAll('[data-print]').forEach((button) => {
  button.addEventListener('click', () => window.print());
});
