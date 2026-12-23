// The web preview shows no ads, so there is nothing to consent to.
export const adsSdk = null;
export type Consent = { canRequestAds: boolean; privacyOptions: boolean };
const state: Consent = { canRequestAds: false, privacyOptions: false };
export const useConsent = () => state;
export async function startAdsConsent() {}
export async function showAdPrivacyOptions() {}
