import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const json = file => JSON.parse(read(file));
function config(variant) {
  const module = { exports: {} };
  vm.runInNewContext(read('app.config.js'), { module, process: { env: variant ? { APP_VARIANT: variant } : {} }, Error, Object });
  return module.exports({ config: json('app.json').expo });
}

test('dev and prod install side by side on both platforms', () => {
  const dev = config(), prod = config('prod');
  assert.equal(prod.ios.bundleIdentifier, 'com.tamasbagyinszki.shoppendo');
  assert.equal(prod.android.package, 'com.tamasbagyinszki.shoppendo');
  assert.notEqual(dev.ios.bundleIdentifier, prod.ios.bundleIdentifier);
  assert.notEqual(dev.android.package, prod.android.package);
  assert.deepEqual([dev.extra.ads, prod.extra.ads], ['test', 'live']);
  assert.equal(prod.ios.appleTeamId, json('app.json').expo.ios.appleTeamId, 'other iOS settings are kept');
  assert.throws(() => config('pro'));
});

test('store builds say which variant they are', () => {
  assert.equal(json('eas.json').build.production.env.APP_VARIANT, 'prod');
  assert.ok(json('app.json').expo.plugins.includes('./plugins/with-ios-variant.js'));
});

test('the iOS project remembers its variant, and switching replaces it', () => {
  // The plugins are CommonJS in a "type": "module" package; Expo loads them the same way.
  const module = { exports: {} };
  const require = createRequire(import.meta.url);
  vm.runInNewContext(read('plugins/with-ios-variant.js'), { module, require });
  const { pinVariant } = module.exports;
  const template = '# comment\nexport NODE_BINARY=$(command -v node)\n';
  const prod = pinVariant(template, 'prod');
  assert.match(prod, /^export APP_VARIANT=prod /m);
  assert.ok(prod.startsWith(template));
  const dev = pinVariant(prod, 'dev');
  assert.equal(dev.match(/APP_VARIANT/g).length, 1);
  assert.match(dev, /^export APP_VARIANT=dev /m);
});

test('Android builds stay out of the published website', () => {
  assert.equal(json('firebase.json').hosting.public, 'dist');
  assert.match(read('scripts/build-android.mjs'), /join\('build', 'android', variant\)/);
  assert.doesNotMatch(read('.teamcity/settings.kts'), /dist\/android/);
});
