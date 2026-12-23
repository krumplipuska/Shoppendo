// "How it works" popup: a short step-by-step guide opened from the info button on Stores.
import { useMemo, useRef, useState } from 'react';
import { Animated as NativeAnimated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInLeft, FadeInRight, ReduceMotion, useReducedMotion } from 'react-native-reanimated';
import { Button, Icon, Sheet, type IconName } from '../ui';
import { colors as c, fonts as f, entityTone } from '../theme';
import { fadeIn } from '../drag';
import { swipedPage } from '../interaction';

// Sample categories reuse the app's deterministic accent colours, like real groups do.
const SAMPLE = [
  { id: 'fruits', name: 'Fruits', icon: 'fruit' },
  { id: 'bakery', name: 'Bakery', icon: 'bread' },
  { id: 'dairy', name: 'Dairy', icon: 'milk' },
] as const satisfies readonly { id: string; name: string; icon: IconName }[];
const SAMPLE_IDS = SAMPLE.map(group => group.id);
const tone = (id: string) => entityTone(id, SAMPLE_IDS);

function WelcomePreview() {
  return <View style={t.welcome}>
    <View style={t.welcomeBadge}><Icon name="bag" size={34} /></View>
    <View style={t.welcomeIcons}>{SAMPLE.map(group => <View key={group.id} style={[t.categoryIcon, { backgroundColor: tone(group.id).soft }]}>
      <Icon name={group.icon} color={tone(group.id).color} size={20} />
    </View>)}</View>
  </View>;
}

function StorePreview() {
  return <View style={t.gap}>
    <View style={t.storeRow}>
      <View style={t.storeBadge}><Text style={t.storeInitials}>FM</Text></View>
      <View style={t.flex}><Text style={t.storeName}>Farmers Market</Text><Text style={t.caption}>0 items</Text></View>
      <Icon name="right" />
    </View>
    <View style={t.fab}><Icon name="plus" color={c.white} size={18} /><Text style={t.fabText}>Add store</Text></View>
  </View>;
}

function ItemsPreview() {
  const rows = [{ name: 'Apples', group: SAMPLE[0], done: false }, { name: 'Sourdough', group: SAMPLE[1], done: false }, { name: 'Milk', group: SAMPLE[2], done: true }];
  return <View style={t.panel}>{rows.map((row, index) => <View key={row.name} style={[t.itemRow, index < rows.length - 1 && t.itemDivider]}>
    <View style={[t.checkbox, row.done && t.checked]}>{row.done && <Icon name="check" size={13} color={c.white} />}</View>
    <Text numberOfLines={1} style={[t.itemName, row.done && t.doneName]}>{row.name}</Text>
    <View style={[t.capsule, { backgroundColor: tone(row.group.id).soft }]}>
      <Icon name={row.group.icon} color={tone(row.group.id).color} size={14} />
      <Text style={[t.capsuleText, { color: tone(row.group.id).color }]}>{row.group.name}</Text>
    </View>
  </View>)}</View>;
}

function OrderPreview() {
  return <View style={t.gap}>
    <View style={t.orderBar}>
      <Icon name="groupSort" size={18} color={c.text} /><Text style={[t.orderBarLabel, t.flex]}>Store order</Text><Text style={t.orderBarEdit}>Edit</Text>
    </View>
    {SAMPLE.map((group, index) => <View key={group.id} style={[t.orderRow, index === 1 && t.liftedRow]}>
      <View style={t.orderNumber}><Text style={t.orderNumberText}>{index + 1}</Text></View>
      <View style={[t.categoryIcon, { backgroundColor: tone(group.id).soft }]}><Icon name={group.icon} color={tone(group.id).color} size={18} /></View>
      <Text style={[t.groupName, t.flex]}>{group.name}</Text>
      <Icon name="grip" size={18} color={c.muted} />
    </View>)}
  </View>;
}

const STEPS = [
  { title: 'Welcome to Shoppendo', Preview: WelcomePreview,
    body: "Make a shopping list for each store you visit. Your items appear in the order you walk past them, so there's no going back and forth." },
  { title: 'Create a store', Preview: StorePreview,
    body: "Tap Add store and give it a name. If someone has shared a list with you, tap Join by ID and enter their code." },
  { title: 'Add list items', Preview: ItemsPreview,
    body: "Open a store, tap Add item and type what you need. Tick things off as you put them in your basket." },
  { title: 'Set the store order', Preview: OrderPreview,
    body: "Tap Store order, then hold and drag the categories to match the way you walk through the store. Your list will follow the same order." },
];

// New pages arrive from the side they were swiped in from.
const fromRight = FadeInRight.duration(180).reduceMotion(ReduceMotion.System);
const fromLeft = FadeInLeft.duration(180).reduceMotion(ReduceMotion.System);

export function Tutorial({ close }: { close: () => void }) {
  const [{ step, entering }, setPage] = useState<{ step: number; entering: typeof fadeIn | typeof fromRight | typeof fromLeft }>({ step: 0, entering: fadeIn });
  const goTo = (next: number) => { if (next !== step) setPage({ step: next, entering: next > step ? fromRight : fromLeft }); };
  const reducedMotion = useReducedMotion();
  // Each page gets its own position, so a new page always starts centred whatever the last one was doing.
  const drag = useMemo(() => new NativeAnimated.Value(0), [step]);
  const latest = useRef({ step, goTo, reducedMotion, drag }); latest.current = { step, goTo, reducedMotion, drag };
  // In a browser, a swipe that starts on a button still ends in a click, which would press the new page's button.
  const swipedAt = useRef(0);
  const press = (action: () => void) => () => { if (Date.now() - swipedAt.current > 100) action(); };
  const [pan] = useState(() => {
    const settle = () => NativeAnimated.timing(latest.current.drag, { toValue: 0, duration: latest.current.reducedMotion ? 0 : 160, useNativeDriver: false }).start();
    return PanResponder.create({
      // On phones, Modal takes any touch nobody claims at the start, and then moves are never offered here.
      onStartShouldSetPanResponder: () => true,
      // Capture, so a swipe that starts on Next or Back turns the page instead of pressing it.
      onMoveShouldSetPanResponderCapture: (_, { dx, dy }) => Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => latest.current.drag.stopAnimation(),
      onPanResponderMove: (_, { dx, dy }) => {
        if (latest.current.reducedMotion) return;
        const atEnd = dx > 0 ? latest.current.step === 0 : latest.current.step === STEPS.length - 1;
        // Mostly vertical movement isn't a swipe, so the page stays put.
        latest.current.drag.setValue(Math.abs(dx) <= Math.abs(dy) ? 0 : atEnd ? dx * 0.2 : dx);
      },
      onPanResponderRelease: (_, { dx, dy, vx }) => {
        swipedAt.current = Date.now();
        const next = swipedPage(latest.current.step, STEPS.length, dx, dy, vx * 1000);
        if (next === latest.current.step) settle(); else latest.current.goTo(next);
      },
      onPanResponderTerminate: settle,
    });
  });
  const last = step === STEPS.length - 1;
  const { title, body, Preview } = STEPS[step];
  return <Sheet visible title="How it works" onClose={close}>
    <View {...pan.panHandlers} collapsable={false} style={t.pages}>
      <View style={t.clip}><NativeAnimated.View key={step} style={{ transform: [{ translateX: drag }] }}>
        <Animated.View entering={entering} style={t.step} accessibilityLiveRegion="polite">
          <View style={t.preview} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden><Preview /></View>
          <Text style={t.stepCount}>Step {step + 1} of {STEPS.length}</Text>
          <Text accessibilityRole="header" style={t.title}>{title}</Text>
          <Text style={t.body}>{body}</Text>
        </Animated.View>
      </NativeAnimated.View></View>
      <View style={t.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
        {STEPS.map((_, index) => <View key={index} style={[t.dot, index === step && t.activeDot]} />)}
      </View>
      <View style={t.actions}>
        {step > 0 && <Pressable accessibilityRole="button" accessibilityLabel="Previous step" onPress={press(() => goTo(step - 1))} style={t.back} hitSlop={4}>
          <Text style={t.backText}>Back</Text>
        </Pressable>}
        <View style={t.flex}><Button label={last ? 'Finish' : 'Next'} onPress={press(() => last ? close() : goTo(step + 1))} /></View>
      </View>
    </View>
  </Sheet>;
}

const t = StyleSheet.create({
  flex: { flex: 1 }, gap: { gap: 10 },
  pages: { gap: 14, userSelect: 'none' },
  // Reaches the sheet's edges, so a dragged page is cut off there and not at the text margin.
  clip: { marginHorizontal: -24, paddingHorizontal: 24, overflow: 'hidden' },
  step: { gap: 6 },
  // Fixed minimum heights keep the sheet from jumping as steps change.
  preview: { minHeight: 206, justifyContent: 'center', padding: 14, marginBottom: 10, borderRadius: 16, backgroundColor: c.background, borderWidth: 1, borderColor: c.border },
  stepCount: { fontFamily: f.medium, fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', color: c.muted },
  title: { fontFamily: f.bold, fontSize: 20, lineHeight: 26, color: c.text },
  body: { minHeight: 110, fontFamily: f.regular, fontSize: 15, lineHeight: 22, color: c.muted },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.border },
  activeDot: { width: 18, backgroundColor: c.primary },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { minHeight: 50, minWidth: 64, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  backText: { fontFamily: f.semibold, fontSize: 15, color: c.primary },
  // Miniatures mirror the real screens' cards, rows and capsules.
  welcome: { alignItems: 'center', gap: 16 },
  welcomeBadge: { width: 72, height: 72, borderRadius: 20, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
  welcomeIcons: { flexDirection: 'row', gap: 10 },
  categoryIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, backgroundColor: c.white, borderWidth: 1, borderColor: c.border, borderRadius: 14 },
  storeBadge: { width: 44, height: 44, borderRadius: 12, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
  storeInitials: { fontFamily: f.bold, fontSize: 19, color: c.primary },
  storeName: { fontFamily: f.bold, fontSize: 16, color: c.text },
  caption: { fontFamily: f.regular, fontSize: 12, color: c.muted },
  fab: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: c.primary },
  fabText: { fontFamily: f.bold, fontSize: 13, color: c.white },
  panel: { backgroundColor: c.white, borderWidth: 1, borderColor: c.border, borderRadius: 14, paddingHorizontal: 12 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50 },
  itemDivider: { borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: c.border },
  checkbox: { width: 20, height: 20, borderWidth: 1.8, borderColor: c.muted, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: c.primary, borderColor: c.primary },
  itemName: { flex: 1, fontFamily: f.medium, fontSize: 15, color: c.text },
  doneName: { color: c.muted, textDecorationLine: 'line-through' },
  capsule: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5 },
  capsuleText: { fontFamily: f.medium, fontSize: 11 },
  orderBar: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingHorizontal: 12, borderRadius: 12, backgroundColor: c.primarySoft },
  orderBarLabel: { fontFamily: f.medium, fontSize: 14, color: c.text },
  orderBarEdit: { fontFamily: f.semibold, fontSize: 14, color: c.primary },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 10, backgroundColor: c.white, borderWidth: 1, borderColor: c.border, borderRadius: 12 },
  liftedRow: { borderColor: '#85A67D', marginLeft: 8, marginRight: -4, shadowColor: c.text, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  orderNumber: { width: 24, height: 24, borderRadius: 7, backgroundColor: c.header, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  orderNumberText: { fontFamily: f.medium, fontSize: 12, color: c.muted },
  groupName: { fontFamily: f.semibold, fontSize: 15, color: c.text },
});
