import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REACT, settle, stubModules } from './stubs.mjs';

test('an offline first launch asks again until Google answers, then never again', async t => {
  const world = globalThis.consentTest = { online: false, updates: 0, forms: 0, tracking: 0, inits: 0 };
  const AdsConsent = {
    requestInfoUpdate: async () => { world.updates++; if (!world.online) throw new Error('offline'); },
    loadAndShowConsentFormIfRequired: async () => { world.forms++; },
    getConsentInfo: async () => ({ canRequestAds: world.forms > 0, privacyOptionsRequirementStatus: 'REQUIRED' }),
  };
  globalThis.require = () => ({ AdsConsent, AdsConsentPrivacyOptionsRequirementStatus: { REQUIRED: 'REQUIRED' }, default: () => ({ initialize: async () => { world.inits++; } }) });
  const hook = stubModules('consent.ts', {
    react: REACT,
    'react-native': "export const Platform = { OS: 'ios' }; export const TurboModuleRegistry = { get: () => ({}) };",
    'expo-tracking-transparency': `export const getTrackingPermissionsAsync = async () => ({ status: 'undetermined', canAskAgain: true });
      export const requestTrackingPermissionsAsync = async () => { globalThis.consentTest.tracking++; };`,
  });
  t.after(() => { hook.deregister(); delete globalThis.require; delete globalThis.consentTest; });
  const { startAdsConsent, useConsent } = await import('../src/consent.ts');

  await startAdsConsent();
  assert.deepEqual([useConsent().canRequestAds, world.tracking, world.inits], [false, 0, 0], 'nothing is asked or loaded without an answer');
  world.online = true;
  await Promise.all([startAdsConsent(), startAdsConsent()]); await settle();
  assert.equal(world.updates, 2, 'calls made while one is running share it');
  assert.deepEqual([useConsent().canRequestAds, useConsent().privacyOptions, world.forms, world.tracking, world.inits], [true, true, 1, 1, 1]);
  await startAdsConsent();
  assert.equal(world.updates, 2, 'an answered session is not asked again');
});
