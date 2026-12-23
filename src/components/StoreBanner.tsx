// The one banner ad: anchored at the bottom of the Stores screen, under the store list.
// Which ads depends on the build (app.config.js): dev shows Google test ads (safe to tap), prod real
// AdMob ads. The Stores screen leaves the banner out once "Remove ads" is bought (see ../premium), and
// it only loads after the user's ad consent allows it (see ../consent).
import { useEffect, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import Constants from 'expo-constants';
import { ADMOB } from '../ads';
import { adsSdk as ads, useConsent } from '../consent';
import { s } from '../styles';

const mode = (Constants.expoConfig?.extra?.ads ?? 'test') as 'test' | 'live';

const RETRY_MS = 60_000;

export function StoreBanner({ onHeight }: { onHeight?: (height: number) => void }) {
  const [failed, setFailed] = useState(false);
  const { canRequestAds } = useConsent();
  // Report 0 when the banner goes away so floating buttons drop back down.
  useEffect(() => () => onHeight?.(0), [onHeight]);
  // No connection or no ad available: leave the space free, then ask again later.
  useEffect(() => {
    if (!failed) return;
    const retry = () => setFailed(false);
    const timer = setTimeout(retry, RETRY_MS);
    const subscription = AppState.addEventListener('change', next => { if (next === 'active') retry(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [failed]);
  if (!ads || failed || !canRequestAds) return null;
  const { BannerAd, BannerAdSize, TestIds } = ads;
  const unitId = mode === 'live' ? ADMOB[Platform.OS === 'ios' ? 'ios' : 'android'].bannerUnitId : TestIds.ADAPTIVE_BANNER;
  return <View style={s.storeBanner} onLayout={event => onHeight?.(event.nativeEvent.layout.height)}>
    <BannerAd unitId={unitId} size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
      onAdFailedToLoad={() => { setFailed(true); onHeight?.(0); }} />
  </View>;
}
