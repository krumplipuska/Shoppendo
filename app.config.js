// Two builds of one app, picked with APP_VARIANT (default: dev). app.json holds everything shared.
//   dev   com.tamasbagyinszki.shoppendo.dev   "Shoppendo Dev"   Google test ads; installs next to the store app
//   prod  com.tamasbagyinszki.shoppendo       "Shoppendo"       the store app: real AdMob ads, removable with
//                                                               the "Remove ads" in-app purchase
// The ID is the Android package and the iOS bundle ID. It is permanent once a build is uploaded to Play
// Console or App Store Connect.
const VARIANTS = {
  dev: { name: 'Shoppendo Dev', id: 'com.tamasbagyinszki.shoppendo.dev', ads: 'test' },
  prod: { name: 'Shoppendo', id: 'com.tamasbagyinszki.shoppendo', ads: 'live' },
};
const variant = process.env.APP_VARIANT ?? 'dev';
if (!VARIANTS[variant]) throw new Error(`APP_VARIANT must be one of ${Object.keys(VARIANTS).join(', ')}, not "${variant}".`);
const { name, id, ads } = VARIANTS[variant];

module.exports = ({ config }) => ({
  ...config,
  name,
  ios: { ...config.ios, bundleIdentifier: id },
  android: { ...config.android, package: id },
  extra: { ...config.extra, variant, ads },
});
