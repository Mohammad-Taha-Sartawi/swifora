const { governorateKey } = require('./registrationLocation');
const { townRooms } = require('./samePlace');

/**
 * The rooms a driver's open connection listens on for new orders: their own
 * town, and their governorate when "كل المحافظة" is on. Used when the app
 * connects (src/index.js) and when the place changes.
 */
function driverOrderRooms(user = {}) {
  // «حساب عرض» (services/demoKits.js): only its kit's orders, sent to the
  // driver's own room.
  if (user.demoKitId) return [];
  const rooms = townRooms(user);
  const governorate = governorateKey(user);
  if (governorate && user.governorateLevel === true) rooms.push(`governorate:${governorate}`);
  return rooms;
}

/**
 * After a driver changes their own area or governorate setting, moves every
 * open connection of theirs to the matching rooms, so new orders follow the
 * change even when the app does not reconnect (another device, an older
 * build). A failure here is logged; the change itself is already saved.
 */
async function moveDriverRooms(io, user) {
  if (!io || !user?._id || user.role !== 'provider') return;
  try {
    const rooms = driverOrderRooms(user);
    const sockets = await io.in(`user:${user._id}`).fetchSockets();
    for (const socket of sockets) {
      for (const room of [...socket.rooms]) {
        if ((room.startsWith('area:') || room.startsWith('governorate:')) && !rooms.includes(room)) {
          socket.leave(room);
        }
      }
      for (const room of rooms) socket.join(room);
    }
  } catch (err) {
    console.error('Could not move the driver to their new order rooms:', err.message);
  }
}

module.exports = { driverOrderRooms, moveDriverRooms };
