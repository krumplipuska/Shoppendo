import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REACT, settle, stubModules } from './stubs.mjs';

let copy = 0;
// Each test loads its own copy of src/premium.ts against a fake store.
async function setup(t, { cached = null, variant = 'prod', store = {} } = {}) {
  const world = { saved: cached, appState: [], finished: [], connects: 0, listeners: 0, calls: [] };
  const sdk = {
    ErrorCode: { AlreadyOwned: 'already-owned', UserCancelled: 'user-cancelled', NotPrepared: 'not-prepared', InitConnection: 'init-connection', ServiceDisconnected: 'service-disconnected' },
    isUserCancelledError: error => error?.code === 'user-cancelled',
    purchaseUpdatedListener: fn => { world.listeners++; world.deliver = fn; },
    purchaseErrorListener: fn => { world.fail = fn; },
    initConnection: async () => { world.connects++; return true; },
    getAvailablePurchases: async () => [],
    fetchProducts: async () => [{ displayPrice: '€2.99' }],
    requestPurchase: async () => null,
    restorePurchases: async () => {},
    finishTransaction: async ({ purchase }) => { world.finished.push(purchase.id); },
    ...store,
  };
  globalThis.premiumTest = world;
  globalThis.require = name => { assert.equal(name, 'expo-iap'); return sdk; };
  const hook = stubModules('premium.ts', {
    react: REACT,
    'react-native': "export const AppState = { addEventListener: (_, fn) => { globalThis.premiumTest.appState.push(fn); return { remove() {} }; } };",
    '@react-native-async-storage/async-storage': `export default {
      getItem: async () => globalThis.premiumTest.saved,
      setItem: async (_, value) => { globalThis.premiumTest.saved = value; } };`,
    'expo-constants': `export default { expoConfig: { extra: { variant: '${variant}' } } };`,
    expo: 'export const requireOptionalNativeModule = () => ({});',
  });
  t.after(() => { hook.deregister(); delete globalThis.require; delete globalThis.premiumTest; });
  const premium = await import(`../src/premium.ts?copy=${++copy}`);
  return { world, sdk, ...premium };
}
const owned = { id: 'p1', productId: 'remove_ads', purchaseState: 'purchased', isAcknowledgedAndroid: true };

test('a purchase that cleared while the app was closed is acknowledged at launch', async t => {
  const p = await setup(t, { cached: '0', store: { getAvailablePurchases: async () => [{ ...owned, isAcknowledgedAndroid: false }] } });
  await p.startPremium();
  assert.equal(p.getPremium().adFree, true);
  assert.deepEqual(p.world.finished, ['p1']);
  assert.equal(p.world.saved, '1');
});

test('a failed acknowledgement keeps the purchase and is retried when the app returns', async t => {
  let fails = 1;
  const p = await setup(t, { cached: '0', store: {
    getAvailablePurchases: async () => [{ ...owned, isAcknowledgedAndroid: false }],
    finishTransaction: async ({ purchase }) => { if (fails-- > 0) throw new Error('network'); p.world.finished.push(purchase.id); },
  } });
  await p.startPremium();
  assert.equal(p.getPremium().adFree, true);
  assert.deepEqual(p.world.finished, []);
  p.world.appState[0]('active'); await settle();
  assert.deepEqual(p.world.finished, ['p1']);
});

test('already acknowledged, pending and other purchases are not acknowledged', async t => {
  const p = await setup(t, { cached: '0', store: { getAvailablePurchases: async () => [
    { ...owned, id: 'waiting', purchaseState: 'pending', isAcknowledgedAndroid: false }, { ...owned, id: 'other', productId: 'x', isAcknowledgedAndroid: false }] } });
  await p.startPremium();
  assert.equal(p.getPremium().adFree, false);
  assert.deepEqual(p.world.finished, []);
});

test('buying works after the store connection failed at launch', async t => {
  let online = false;
  const p = await setup(t, { cached: '0', store: {
    initConnection: async () => { p.world.connects++; if (!online) throw new Error('offline'); return true; },
    requestPurchase: async () => { p.world.deliver(owned); return owned; },
  } });
  await p.startPremium();
  await p.buyRemoveAds();
  assert.match(p.getPremium().message, /isn't available/);
  assert.equal(p.getPremium().busy, null);
  online = true;
  await p.buyRemoveAds(); await settle();
  assert.equal(p.getPremium().adFree, true);
  assert.equal(p.getPremium().busy, null);
  assert.deepEqual(p.world.finished, ['p1']);
  assert.equal(p.world.listeners, 1, 'reconnecting does not add a second listener');
});

test('a connection that answers false counts as failed', async t => {
  const p = await setup(t, { cached: '1', store: { initConnection: async () => false } });
  await p.startPremium();
  assert.equal(p.getPremium().adFree, true, 'offline keeps a saved purchase');
  await p.restorePurchase();
  assert.match(p.getPremium().message, /isn't available/);
});

test('cancelling shows no error, whichever way the store reports it', async t => {
  const cancelled = Object.assign(new Error('cancelled'), { code: 'user-cancelled' });
  for (const event of [true, false]) {
    const p = await setup(t, { cached: '0', store: { requestPurchase: async () => { if (event) p.world.fail(cancelled); throw cancelled; } } });
    await p.startPremium();
    await p.buyRemoveAds();
    assert.deepEqual([p.getPremium().busy, p.getPremium().message], [null, '']);
  }
});

test('other purchase errors are reported, and an empty answer frees the button', async t => {
  let answer = async () => { throw Object.assign(new Error('declined'), { code: 'purchase-error' }); };
  const p = await setup(t, { cached: '0', store: { requestPurchase: () => answer() } });
  await p.startPremium();
  await p.buyRemoveAds();
  assert.match(p.getPremium().message, /didn't go through/);
  answer = async () => [];
  await p.buyRemoveAds();
  assert.deepEqual([p.getPremium().busy, p.getPremium().message], [null, '']);
});

test('buying something already owned restores it', async t => {
  let mine = [];
  const p = await setup(t, { cached: '0', store: { getAvailablePurchases: async () => mine,
    requestPurchase: async () => { mine = [owned]; throw Object.assign(new Error('owned'), { code: 'already-owned' }); } } });
  await p.startPremium();
  await p.buyRemoveAds(); await settle();
  assert.deepEqual([p.getPremium().adFree, p.getPremium().busy, p.getPremium().message], [true, null, '']);
});

test('on a new phone a buyer is never shown as wanting ads', async t => {
  let answer;
  const p = await setup(t, { store: { getAvailablePurchases: () => new Promise(resolve => { answer = resolve; }) } });
  const started = p.startPremium(); await settle();
  assert.equal(p.getPremium().ready, false, 'waits for the store');
  answer([owned]); await started;
  assert.deepEqual([p.getPremium().ready, p.getPremium().adFree], [true, true]);
});

test('a store that never answers holds ads back only for a moment', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = await setup(t, { store: { initConnection: () => new Promise(() => {}) } });
  void p.startPremium(); await settle();
  assert.equal(p.getPremium().ready, false);
  t.mock.timers.tick(p.FIRST_CHECK_MS); await settle();
  assert.deepEqual([p.getPremium().ready, p.getPremium().adFree], [true, false]);
});

test('a failed price lookup does not skip the ownership check, and refunds bring ads back', async t => {
  const failing = { fetchProducts: async () => { throw new Error('no product'); } };
  const buyer = await setup(t, { store: { ...failing, getAvailablePurchases: async () => [owned] } });
  await buyer.startPremium();
  assert.equal(buyer.getPremium().adFree, true);
  const refunded = await setup(t, { cached: '1', store: failing });
  await refunded.startPremium();
  assert.equal(refunded.getPremium().adFree, false);
  assert.equal(refunded.world.saved, '0');
});

test('an ownership check that started before a purchase cannot undo it', async t => {
  let answer;
  const p = await setup(t, { cached: '0', store: { getAvailablePurchases: () => new Promise(resolve => { answer = resolve; }) } });
  const started = p.startPremium(); await settle();
  p.world.deliver(owned); await settle();
  answer([]); await started;
  assert.equal(p.getPremium().adFree, true);
});

test('a connection lost later is made again the next time the app opens', async t => {
  let lost = false;
  const p = await setup(t, { cached: '0', store: {
    initConnection: async () => { p.world.connects++; lost = false; return true; },
    getAvailablePurchases: async () => { if (lost) throw Object.assign(new Error('gone'), { code: 'not-prepared' }); return p.world.connects > 1 ? [owned] : []; },
  } });
  await p.startPremium();
  lost = true;
  p.world.appState[0]('active'); await settle();
  assert.equal(p.getPremium().adFree, false);
  p.world.appState[0]('active'); await settle();
  assert.deepEqual([p.world.connects, p.getPremium().adFree], [2, true]);
});

test('the dev build simulates the purchase without a store and can bring ads back', async t => {
  const p = await setup(t, { variant: 'dev' });
  await p.startPremium();
  assert.deepEqual([p.simulated, p.getPremium().ready, p.getPremium().adFree], [true, true, false]);
  await p.buyRemoveAds();
  assert.equal(p.getPremium().adFree, true);
  p.resetSimulatedPurchase();
  assert.equal(p.getPremium().adFree, false);
  assert.equal(p.world.connects, 0);
});
