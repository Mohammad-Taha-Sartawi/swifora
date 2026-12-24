'use strict';

// public/js/ready-texts.js as a page has it, with the lists the server
// sends when the owner's settings are [saved] (none: the usual ones).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { offeredFrom } = require('../src/services/readyTexts');

function readyTextsPage(saved = {}) {
  const context = vm.createContext({
    JSON, Date, document: { body: { dataset: { readyTexts: JSON.stringify(offeredFrom(saved)) } } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/public/js/ready-texts.js'), 'utf8'), context);
  return { readyTexts: context.readyTexts, fillReadyText: context.fillReadyText };
}

module.exports = { readyTextsPage };
