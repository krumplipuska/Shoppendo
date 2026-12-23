// Ad consent (GDPR / EU, UK, Switzerland) with Google's User Messaging Platform, which ships inside the
// AdMob SDK. Before any ad loads, ask Google whether this user needs to give consent; if so, Google shows
// its consent form (the message configured in AdMob → Privacy & messaging). Ads are only initialized and
// requested once Google says canRequestAds. The choice is stored by the SDK and turned into a TCF string
// that every ad request reads, so personalised or limited ads follow what the user picked.
// On iPhone, Apple's "Allow tracking?" prompt (App Tracking Transparency) follows the consent form, before
// the first ad loads; without it iOS ads can't use the advertising ID. Apple shows that prompt only once.
// People who bought "Remove ads" never see either prompt (see startAdsConsent's caller).
import { useSyncExternalStore } from 'react';
import { Platform, TurboModuleRegistry } from 'react-native';
import { getTrackingPermissionsAsync, requestTrackingPermissionsAsync } from 'expo-tracking-transparency';

// Expo Go has no AdMob native code, so never import it there.
export const adsSdk = TurboModuleRegistry.get('RNGoogleMobileAdsModule')
  ? require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads') : null;

export type Consent = {
  canRequestAds: boolean;    // consent given (or not needed): banners may load
  privacyOptions: boolean;   // the user must be able to reopen the form (Ad privacy settings)
};
let state: Consent = { canRequestAds: false, privacyOptions: false };
const listeners = new Set<() => void>();
const set = (next: Partial<Consent>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };
export const useConsent = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => state);

let initialized: Promise<unknown> | undefined;
async function apply() {
  if (!adsSdk) return;
  const info = await adsSdk.AdsConsent.getConsentInfo();
  const privacyOptions = info.privacyOptionsRequirementStatus === adsSdk.AdsConsentPrivacyOptionsRequirementStatus.REQUIRED;
  // Initialize the ads SDK only after consent, so nothing is sent to Google before the user decides.
  if (info.canRequestAds) initialized ??= adsSdk.default().initialize().catch(() => { initialized = undefined; });
  set({ canRequestAds: info.canRequestAds, privacyOptions });
}

// Safe to call again and again: it does nothing once Google has answered in this session. Until then
// (offline at launch) every call tries again, see App.tsx.
let answered = false;
let running: Promise<void> | undefined;
export function startAdsConsent() {
  if (answered) return Promise.resolve();
  running ??= (async () => {
    if (!adsSdk) { answered = true; return; }
    try {
      await adsSdk.AdsConsent.requestInfoUpdate();
      await adsSdk.AdsConsent.loadAndShowConsentFormIfRequired();
      answered = true;
    } catch {
      // Offline or no message configured: fall back to the choice saved from an earlier launch.
    }
    try { await askToTrack(); } catch {}
    try { await apply(); } catch { answered = false; }
  })().finally(() => { running = undefined; });
  return running;
}

// iPhone only: ask "Allow tracking?" once, if ads may be shown at all. Doing it before the ads SDK starts
// lets the very first ad request use the answer. If Google's IDFA message (AdMob → Privacy & messaging)
// already asked, the status is no longer undetermined and nothing is shown.
async function askToTrack() {
  if (Platform.OS !== 'ios' || !adsSdk) return;
  if (!(await adsSdk.AdsConsent.getConsentInfo()).canRequestAds) return;
  const { status, canAskAgain } = await getTrackingPermissionsAsync();
  if (status === 'undetermined' && canAskAgain) await requestTrackingPermissionsAsync();
}

// "Ad privacy settings": reopen Google's form so the user can change their choice.
export async function showAdPrivacyOptions() {
  if (!adsSdk) return;
  try { await adsSdk.AdsConsent.showPrivacyOptionsForm(); } catch {}
  try { await apply(); } catch {}
}
