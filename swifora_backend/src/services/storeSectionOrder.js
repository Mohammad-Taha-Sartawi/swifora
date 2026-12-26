// The order of the sections on the «تسوّق» page (the owner, 2026-12-24):
// the team moves a section one place up or down in the dashboard. Customers
// get the sections in this order from the server, so every app version shows
// it (the ones without stores yet still come after those with stores:
// routes/stores.js). Until someone moves one, the order is as it always was:
// the order they were added in.
const mongoose = require('mongoose');
const StoreSection = require('../models/StoreSection');
const { executeTransaction } = require('./transaction');

const SECTION_ORDER = Object.freeze({ sortOrder: 1, createdAt: 1, _id: 1 });

class SectionOrderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const CHANGED = 'ترتيب الأقسام تغيّر قبل شوي. شوف الترتيب الجديد وحاول مرة ثانية.';

/**
 * Moves one section one place: from [from] to [to] (1 = first), past the
 * section [past]. All three are what the person saw on the screen: when the
 * list is not like that any more (someone else moved one), nothing moves and
 * they are told, so two people pressing together never undo each other.
 */
async function moveSection(sectionId, { from, to, past }) {
  if (![from, to].every((place) => Number.isInteger(place) && place >= 1) || Math.abs(from - to) !== 1) {
    throw new SectionOrderError(400, 'حرّك القسم خطوة وحدة لفوق أو لتحت.');
  }
  return executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const sections = await StoreSection.find().sort(SECTION_ORDER).select('name sortOrder').session(session).lean();
      const section = sections.find((item) => String(item._id) === String(sectionId));
      if (!section) throw new SectionOrderError(404, 'نوع المتجر مش موجود');
      const neighbour = sections[to - 1];
      if (sections[from - 1] !== section || !neighbour || neighbour.name !== past) throw new SectionOrderError(409, CHANGED);
      const numbered = sections.every((item, index) => item.sortOrder === index);
      const ordered = [...sections];
      ordered[from - 1] = neighbour;
      ordered[to - 1] = section;
      // Sections numbered with gaps or twice (from before this, or one was
      // deleted): all of them are written, so two people doing it at the same
      // time touch the same documents and the second one starts over.
      const writes = ordered
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !numbered || item === section || item === neighbour)
        .map(({ item, index }) => ({
          updateOne: { filter: { _id: item._id }, update: { $set: { sortOrder: index, updatedAt: new Date() } } },
        }));
      await StoreSection.bulkWrite(writes, { session });
      return { name: section.name, from, to, count: sections.length };
    },
  });
}

module.exports = { SECTION_ORDER, SectionOrderError, moveSection };
