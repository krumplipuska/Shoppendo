// The website has no app store and shows no ads, so it never offers the purchase: canUpgrade hides the
// Upgrade button. The rest only mirrors premium.ts so shared screens compile and run.
export const REMOVE_ADS_SKU = 'remove_ads';
export const simulated = false;
export const canUpgrade = false;
export type Premium = { ready: boolean; adFree: boolean; price: string | null; busy: 'buying' | 'restoring' | null; message: string };
const state: Premium = { ready: true, adFree: false, price: null, busy: null, message: '' };
export const getPremium = () => state;
export const usePremium = () => state;
export async function startPremium() {}
export async function buyRemoveAds() {}
export async function restorePurchase() {}
export function resetSimulatedPurchase() {}
