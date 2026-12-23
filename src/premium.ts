// "Remove ads": a one-time in-app purchase (non-consumable), no account needed. The App Store or Google
// Play keeps the purchase on the user's Apple ID / Google account; we only ever ask "is it owned?", so it
// comes back after a reinstall or on another device with the same account, and refunds take the ads back.
//
// Product ID on both stores: REMOVE_ADS_SKU (Play Console: one-time product; App Store Connect:
// non-consumable). Purchases only work in store-installed builds (Play internal testing, TestFlight). The
// dev build (.dev app) isn't in either store, so there the purchase is simulated, with no charge.
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import type { Purchase } from 'expo-iap';

export const REMOVE_ADS_SKU = 'remove_ads';
const CACHE_KEY = 'shoppendo.adFree';
// With nothing saved on this phone, how long to wait for the store before assuming ads should show.
export const FIRST_CHECK_MS = 4000;
export const simulated = Constants.expoConfig?.extra?.variant !== 'prod';
export const canUpgrade = true; // false in the web preview (premium.web.ts)

export type Premium = {
  ready: boolean;     // known well enough to decide about ads (avoids showing one that is about to disappear)
  adFree: boolean;
  price: string | null;          // the store's localized price, once the product is loaded
  busy: 'buying' | 'restoring' | null;
  message: string;               // a short note for the popup (pending payment, nothing to restore, errors)
};
let state: Premium = { ready: false, adFree: false, price: null, busy: null, message: '' };
const listeners = new Set<() => void>();
const set = (next: Partial<Premium>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const getPremium = () => state;
export const usePremium = () => useSyncExternalStore(subscribe, getPremium);

// Expo Go and the web preview have no store billing; the dev build simulates it instead.
const iap = !simulated && requireOptionalNativeModule('ExpoIap')
  ? require('expo-iap') as typeof import('expo-iap') : null;

const STORE_UNAVAILABLE = 'The store isn\'t available right now. Check your connection and try again.';
const PURCHASE_FAILED = 'The purchase didn\'t go through. Please try again.';

const remember = (adFree: boolean) => {
  set({ adFree });
  void AsyncStorage.setItem(CACHE_KEY, adFree ? '1' : '0').catch(() => {});
};

let grants = 0; // purchases delivered so far, so an ownership check that started earlier can't undo one
async function receivePurchase(purchase: Purchase) {
  if (purchase.productId !== REMOVE_ADS_SKU) return;
  if (purchase.purchaseState === 'pending') {
    set({ busy: null, message: 'Payment pending. Ads disappear as soon as it goes through.' });
    return;
  }
  grants++;
  remember(true);
  set({ busy: null, message: '' });
  // Acknowledge it, or Google refunds the purchase after three days. If this fails, checkOwnership retries.
  try { await iap!.finishTransaction({ purchase, isConsumable: false }); } catch {}
}

// Connect to the store. A failed attempt is forgotten, so the next Buy, Restore or return to the app retries.
let listening = false;
let connecting: Promise<void> | undefined;
function connect() {
  if (!iap) return Promise.resolve();
  connecting ??= (async () => {
    if (!listening) {
      listening = true;
      iap.purchaseUpdatedListener(purchase => { void receivePurchase(purchase); });
      iap.purchaseErrorListener(error => {
        // Only a purchase the user started has something to report; connect() handles its own failures.
        if (state.busy === 'buying') purchaseFailed(error);
      });
    }
    if (!await iap.initConnection()) throw new Error('No store connection');
  })().catch(error => { connecting = undefined; throw error; });
  return connecting;
}

// A failed purchase arrives as an event, as a rejected request, or as both: handling it twice is harmless.
function purchaseFailed(error: unknown) {
  if (!iap) return;
  const code = (error as { code?: string })?.code;
  if (code === iap.ErrorCode.AlreadyOwned) { void restorePurchase(); return; }
  if (code === iap.ErrorCode.NotPrepared || code === iap.ErrorCode.InitConnection || code === iap.ErrorCode.ServiceDisconnected) connecting = undefined;
  set({ busy: null, message: iap.isUserCancelledError(error) ? '' : PURCHASE_FAILED });
}

// Ask the store what this account owns. Only a successful answer changes the saved state, so being offline
// never brings ads back for someone who paid.
async function checkOwnership() {
  if (!iap) return false;
  const before = grants;
  const purchases = await iap.getAvailablePurchases();
  const owned = purchases.filter(purchase => purchase.productId === REMOVE_ADS_SKU && purchase.purchaseState !== 'pending');
  if (!owned.length && grants !== before) return true; // Bought while the store was answering.
  remember(owned.length > 0);
  for (const purchase of owned) {
    // A payment that cleared while the app was closed, or an earlier acknowledgement that failed.
    // iOS replays its unfinished transactions to the listener by itself.
    if ('isAcknowledgedAndroid' in purchase && !purchase.isAcknowledgedAndroid) {
      try { await iap.finishTransaction({ purchase, isConsumable: false }); } catch {}
    }
  }
  return owned.length > 0;
}

// Quietly bring ownership and price up to date: at launch and whenever the app comes back to the front.
let refreshing: Promise<void> | undefined;
function refresh() {
  refreshing ??= (async () => {
    try {
      await connect();
      await checkOwnership();
    } catch {
      // No store connection (offline, no Google Play): keep the saved state, and connect afresh next time.
      connecting = undefined;
      return;
    }
    if (state.price) return;
    try {
      const [product] = await iap!.fetchProducts({ skus: [REMOVE_ADS_SKU], type: 'in-app' }) ?? [];
      if (product) set({ price: product.displayPrice });
    } catch {}
  })().finally(() => { refreshing = undefined; });
  return refreshing;
}

let started: Promise<void> | undefined;
export function startPremium() {
  started ??= (async () => {
    let cached: string | null = null;
    try { cached = await AsyncStorage.getItem(CACHE_KEY); } catch {}
    if (cached !== null) set({ adFree: cached === '1' });
    if (!iap) { set({ ready: true }); return; }
    AppState.addEventListener('change', next => { if (next === 'active' && !state.busy) void refresh(); });
    const check = refresh();
    // New phone or reinstall: ask the store first, so a buyer sees neither ads nor consent questions.
    if (cached === null) await Promise.race([check, new Promise(resolve => setTimeout(resolve, FIRST_CHECK_MS))]);
    set({ ready: true });
    await check;
  })();
  return started;
}

export async function buyRemoveAds() {
  if (state.busy) return;
  set({ busy: 'buying', message: '' });
  if (!iap) { remember(true); set({ busy: null }); return; } // dev build: simulated, no charge
  try { await connect(); }
  catch { set({ busy: null, message: STORE_UNAVAILABLE }); return; }
  // A successful purchase arrives in receivePurchase.
  try {
    const result = await iap.requestPurchase({ type: 'in-app', request: { apple: { sku: REMOVE_ADS_SKU }, google: { skus: [REMOVE_ADS_SKU] } } });
    // Closed without a purchase or an error: free the button again.
    if (state.busy === 'buying' && (!result || (Array.isArray(result) && !result.length))) set({ busy: null });
  } catch (error) { if (state.busy === 'buying') purchaseFailed(error); }
}

export async function restorePurchase() {
  if (state.busy === 'restoring') return;
  set({ busy: 'restoring', message: '' });
  if (!iap) { set({ busy: null, message: state.adFree ? '' : 'Nothing to restore in the dev build.' }); return; }
  try {
    await connect();
    try { await iap.restorePurchases(); } catch {}
    const owned = await checkOwnership();
    set({ busy: null, message: owned ? '' : 'No earlier purchase found for this account.' });
  } catch {
    connecting = undefined;
    set({ busy: null, message: STORE_UNAVAILABLE });
  }
}

// Dev build only: bring the ads back to test the flow again.
export function resetSimulatedPurchase() { if (simulated) remember(false); }
