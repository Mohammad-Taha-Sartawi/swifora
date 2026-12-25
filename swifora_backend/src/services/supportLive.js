// What the support page hears live: a new line, who answers, what was seen.
// Whoever has all the governorates is in the room «support»; a staff member
// of some governorates is in the room of those (services/staffPlaces.js),
// which hears only of the conversations of their accounts. A visitor's
// conversation has no governorate: the first room only.
const { limitOf } = require('./staffPlaces');
const { mayOpen } = require('./placeScope');

const EVERYONE = 'support';
const PREFIX = 'support:';

/** The room of a dashboard that may read the chats. */
function supportRoomOf(admin) {
  const limit = limitOf(admin);
  return limit === null ? EVERYONE : `${PREFIX}${limit.join('|')}`;
}

/** The rooms of limited staff that are open now. */
const limitedRooms = (io) => [...(io.sockets?.adapter?.rooms?.keys?.() || [])].filter((room) => String(room).startsWith(PREFIX));

// One after the other, so a line and what follows it arrive in their order.
let last = Promise.resolve();

/** Tells the support pages that may see the conversation [key]. */
function toSupport(io, key, event, payload) {
  if (!io) return Promise.resolve();
  io.to(EVERYONE).emit(event, payload);
  const rooms = limitedRooms(io);
  if (rooms.length === 0) return Promise.resolve();
  last = last.then(async () => {
    for (const room of rooms) {
      const limit = room.slice(PREFIX.length).split('|').filter(Boolean);
      // eslint-disable-next-line no-await-in-loop
      if (await mayOpen(limit, 'conversation', key)) io.to(room).emit(event, payload);
    }
  }).catch((error) => console.error('Support live update not sent:', String(error?.message || error).split('\n')[0]));
  return last;
}

module.exports = { EVERYONE, limitedRooms, supportRoomOf, toSupport };
