// The words of every «؟» in the dashboard, collected here from the help-*.js
// files before option-help.js draws the marks. What an entry holds is
// written there.
window.optionHelpEntries = {};
window.addOptionHelp = (entries) => {
  for (const [key, entry] of Object.entries(entries)) window.optionHelpEntries[key] = Object.freeze(entry);
};
