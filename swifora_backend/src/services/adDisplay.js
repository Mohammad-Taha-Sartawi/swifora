// How the ad strip of the app shows (the owner, 2026-12-24): the seconds each
// ad stays, and how many ads show. An app from before the choice was there
// keeps LEGACY_ADS ads of 5 seconds each: it is written in it.
const { ownerValue } = require('./ownerSettings');
const { wholeNumberSetting } = require('./wholeNumberSetting');

const setting = wholeNumberSetting('adDisplay', {
  seconds: { label: 'كم ثانية بيضل كل إعلان', unit: 'second', min: 3, max: 20, normal: 5 },
  count: { label: 'كم إعلان بيظهر', unit: 'ad', min: 1, max: 15, normal: 5 },
});
const LEGACY_ADS = 5;

/** { seconds, count } as the owner set them. */
async function adDisplay() {
  return (await ownerValue(setting.KEY)) || setting.DEFAULT;
}

module.exports = { ...setting, LEGACY_ADS, adDisplay };
