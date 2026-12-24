'use strict';

// How many times a driver may say «لا أستطيع التوصيل», and in how many days
// (the owner, 2026-12-24; services/deliveryReturns.js), until the owner sets
// other numbers; and his count started again from zero by the team.
const { ownerValue } = require('./ownerSettings');
const { counted } = require('./arabicCount');
const { wholeNumberSetting } = require('./wholeNumberSetting');

const setting = wholeNumberSetting('cannotDeliverLimit', {
  times: { label: 'كم مرة مسموح', unit: 'time', min: 1, max: 20, normal: 3 },
  days: { label: 'خلال كم يوم', unit: 'day', min: 1, max: 60, normal: 7 },
});

/** { times, days } now. */
async function cannotDeliverLimit() {
  return (await ownerValue(setting.KEY)) || setting.DEFAULT;
}

/** «3 مرات خلال 7 أيام». */
const limitText = ({ times, days }) => `${counted(times, 'time')} خلال ${counted(days, 'day')}`;

module.exports = { ...setting, cannotDeliverLimit, limitText };
