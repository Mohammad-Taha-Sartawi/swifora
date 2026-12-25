// What of the drivers waits for the team's eyes: new names to answer, numbers
// they changed, and licences that ran out or soon will. The home page's
// «بتستناك هلأ» (adminAttention.js) and the two pages' numbers in the menu
// read it here, so they always agree.
const User = require('../models/User');
const { driverPhoneChanges } = require('./accountChanges');
const { dayText } = require('./driverLicence');
const { waitingNames } = require('./driverNameRequests');
const { reviewsWaiting } = require('./paperReviews');

const SHOWN = 5;

async function driverChangesWaiting() {
  const [names, phones] = await Promise.all([waitingNames(), driverPhoneChanges()]);
  const unseen = phones.filter((change) => change.unseen);
  const items = [
    ...names.map((request) => ({
      id: request.id, driverId: request.driverId, title: request.currentName, detail: `بدّه يصير اسمه «${request.name}»`, at: request.createdAt,
    })),
    ...unseen.map((change) => ({
      id: change.id, driverId: change.driverId, title: change.driverName, detail: 'غيّر رقم تلفونه', at: change.at,
    })),
  ];
  return { count: items.length, items: items.slice(0, SHOWN) };
}

async function driverLicencesWaiting() {
  const filter = { role: 'provider', deleted: { $ne: true }, demoKitId: null, licenseNoticeOpen: true };
  const [count, drivers] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter).sort({ licenseExpiresOn: 1 }).limit(SHOWN).select('fullName licenseExpiresOn licenseNoticeStage').lean(),
  ]);
  return {
    count,
    items: drivers.map((driver) => ({
      id: String(driver._id),
      driverId: String(driver._id),
      title: driver.fullName || '',
      detail: `${driver.licenseNoticeStage === 'expired' ? 'خلصت رخصته' : 'بتخلص رخصته'} يوم ${dayText(driver.licenseExpiresOn)}`,
      at: null,
    })),
  };
}

/** How many drivers sent papers nobody of the team looked at yet (services/driverPapers.js). */
function driverPapersWaiting() {
  return User.countDocuments({ role: 'provider', deleted: { $ne: true }, demoKitId: null, papersNewAt: { $gt: new Date(0) } });
}

/** Vehicles with their papers, sent by drivers and waiting to be accepted (services/paperReviews.js). */
const driverReviewsWaiting = () => reviewsWaiting(SHOWN);

module.exports = { driverChangesWaiting, driverLicencesWaiting, driverPapersWaiting, driverReviewsWaiting };
