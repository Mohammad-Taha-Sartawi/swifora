// Adds the تسوّق sections a store can choose from when it signs up, the ones
// not there yet: `npm run stores:add-sections`. A section with the same
// name (any case) is left as it is, hidden or not, so running it again adds
// nothing. New sections go after the existing ones; staff can rename,
// reorder or hide any of them in the dashboard.
require('dotenv').config();
const mongoose = require('mongoose');
const { requiredValue } = require('../config');
const StoreSection = require('../models/StoreSection');

const SECTIONS = [
  'حلويات',
  'قهوة وكافيهات',
  'عصائر ومشروبات',
  'لحوم ودواجن',
  'أسماك',
  'ألبان وأجبان',
  'بهارات وعطارة',
  'مياه وغاز',
  'إلكترونيات وجوالات',
  'أدوات منزلية ومنظفات',
  'أدوات بناء وعدة',
  'أثاث ومفروشات',
  'عطور وتجميل',
  'ساعات ومجوهرات',
  'بصريات ونظارات',
  'مستلزمات أطفال',
  'رياضة ولياقة',
  'ورود ونباتات',
  'مستلزمات حيوانات أليفة',
  'قطع سيارات',
];

async function main() {
  await mongoose.connect(requiredValue('MONGODB_URI'));
  const existing = await StoreSection.find().select('name sortOrder').lean();
  const names = new Set(existing.map((section) => section.name.trim().toLowerCase()));
  let sortOrder = existing.reduce((max, section) => Math.max(max, section.sortOrder || 0), 0);
  const added = [];
  for (const name of SECTIONS) {
    if (names.has(name.toLowerCase())) continue;
    sortOrder += 1;
    await StoreSection.create({ name, sortOrder });
    names.add(name.toLowerCase());
    added.push(name);
  }
  console.log(`Store sections: ${added.length} added, ${SECTIONS.length - added.length} already there`);
  for (const name of added) console.log(`  + ${name}`);
}

main()
  .catch((err) => {
    console.error(`Adding store sections failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
