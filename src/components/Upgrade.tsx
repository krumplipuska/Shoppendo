// "Remove ads": the Upgrade button on the Stores screen and its purchase popup (see ../premium).
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { buyRemoveAds, resetSimulatedPurchase, restorePurchase, simulated, usePremium } from '../premium';
import { showAdPrivacyOptions, useConsent } from '../consent';
import { Button, Icon, Sheet } from '../ui';
import { colors as c, fonts as f } from '../theme';
import { fadeIn } from '../drag';

export function UpgradeButton({ onPress }: { onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Upgrade: remove ads" onPress={onPress} hitSlop={6}
    style={({ pressed }) => [u.pill, pressed && { opacity: 0.7 }]}>
    <Icon name="sparkle" size={16} color={c.primary} /><Text style={u.pillText}>Upgrade</Text>
  </Pressable>;
}

const account = Platform.OS === 'ios' ? 'Apple ID' : 'Google account';
const PERKS = ['No banner ads, ever', `Kept on your ${account}: restores after a reinstall or on a new phone`, 'No sign-up, and it supports Shoppendo'];

export function UpgradeSheet({ close }: { close: () => void }) {
  const { adFree, price, busy, message } = usePremium();
  const { privacyOptions } = useConsent();
  return <Sheet visible title={adFree ? 'Ads removed' : 'Remove ads'} onClose={close}>
    {adFree ? <Animated.View entering={fadeIn} style={u.done} accessibilityLiveRegion="polite">
      <View style={u.badge}><Icon name="check" size={30} color={c.primary} /></View>
      <Text style={u.title}>Thank you!</Text>
      <Text style={u.body}>Shoppendo is ad-free on this {account}. If you reinstall or switch phones, tap Restore purchase.</Text>
      <Button label="Done" onPress={close} />
      {simulated && <Pressable accessibilityRole="button" onPress={resetSimulatedPurchase} style={u.link}><Text style={u.linkText}>Bring ads back (dev build)</Text></Pressable>}
    </Animated.View> : <View style={u.content}>
      <View style={u.badge}><Icon name="sparkle" size={30} color={c.primary} /></View>
      <Text style={u.title}>Shoppendo without ads</Text>
      <Text style={u.body}>A one-time purchase, no subscription.</Text>
      <View style={u.perks}>{PERKS.map(perk => <View key={perk} style={u.perk}>
        <Icon name="check" size={18} color={c.primary} /><Text style={u.perkText}>{perk}</Text>
      </View>)}</View>
      {Boolean(message) && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={u.message}>{message}</Text>}
      <Button label={simulated ? 'Remove ads (test, no charge)' : price ? `Remove ads · ${price}` : 'Remove ads'}
        busy={busy === 'buying'} onPress={() => void buyRemoveAds()} />
      <Pressable accessibilityRole="button" accessibilityLabel="Restore purchase" disabled={Boolean(busy)} onPress={() => void restorePurchase()} style={u.link}>
        {busy === 'restoring' ? <ActivityIndicator color={c.primary} /> : <Text style={u.linkText}>Restore purchase</Text>}
      </Pressable>
      {/* Required by Google's consent rules: a way to change the ad consent choice later. */}
      {privacyOptions && <Pressable accessibilityRole="button" onPress={() => void showAdPrivacyOptions()} style={u.link}>
        <Text style={u.mutedLink}>Ad privacy settings</Text>
      </Pressable>}
    </View>}
  </Sheet>;
}

const u = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: c.primarySoft },
  pillText: { fontFamily: f.semibold, fontSize: 14, color: c.primary },
  content: { gap: 10 },
  done: { gap: 10 },
  badge: { width: 64, height: 64, borderRadius: 18, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 4 },
  title: { fontFamily: f.bold, fontSize: 20, lineHeight: 26, color: c.text, textAlign: 'center' },
  body: { fontFamily: f.regular, fontSize: 15, lineHeight: 22, color: c.muted, textAlign: 'center' },
  perks: { gap: 10, paddingVertical: 8 },
  perk: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  perkText: { flex: 1, fontFamily: f.regular, fontSize: 15, lineHeight: 21, color: c.text },
  message: { fontFamily: f.medium, fontSize: 13, lineHeight: 18, color: c.danger, textAlign: 'center' },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontFamily: f.semibold, fontSize: 15, color: c.primary },
  mutedLink: { fontFamily: f.medium, fontSize: 14, color: c.muted, textDecorationLine: 'underline' },
});
