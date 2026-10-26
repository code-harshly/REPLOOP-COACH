import React from 'react';
import { View, Text, Pressable, StyleSheet, Animated, LayoutChangeEvent } from 'react-native';
import { Users, Dumbbell, UtensilsCrossed, MessageCircle } from 'lucide-react-native';
import { useTheme } from '../../theme/tokens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';

export type TabId = 'home' | 'workout' | 'diet' | 'chat';

interface FloatingNavProps {
  currentTab: TabId;
  onSelectTab: (tab: TabId) => void;
  /** Unread counts per tab (chat badge). Absent/zero = no badge. */
  badges?: Partial<Record<TabId, number>>;
  visible?: boolean;
}

const INDICATOR_SIZE = 38;
const INDICATOR_TOP = 6;
const PILL_PADDING_H = 8;

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ size?: number; color?: string }> }[] = [
  { id: 'home', label: 'Clients', icon: Users },
  { id: 'workout', label: 'Workout', icon: Dumbbell },
  { id: 'diet', label: 'Diet', icon: UtensilsCrossed },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
];

export const FloatingNav: React.FC<FloatingNavProps> = ({
  currentTab,
  onSelectTab,
  badges,
  visible = true,
}) => {
  const { tokens, resolvedMode } = useTheme();
  const insets = useSafeAreaInsets();

  // Every hook below must run on every render, including while hidden — an
  // early `return null` above them changes the hook count when `visible`
  // flips (e.g. opening an overlay, or starting a workout) and React throws.
  const [pillWidth, setPillWidth] = React.useState(0);
  const [tabOffsets, setTabOffsets] = React.useState<{ [key: number]: number }>({});
  const indicatorX = React.useRef(new Animated.Value(0)).current;
  const activeIconScale = React.useRef(new Animated.Value(1)).current;
  const previousTab = React.useRef(currentTab);
  const isFirstRender = React.useRef(true);

  const tabs = TABS;

  React.useEffect(() => {
    if (previousTab.current === currentTab) return;
    previousTab.current = currentTab;
    activeIconScale.stopAnimation();
    Animated.sequence([
      Animated.spring(activeIconScale, {
        toValue: 1.14,
        useNativeDriver: true,
        speed: 28,
        bounciness: 8,
      }),
      Animated.spring(activeIconScale, {
        toValue: 1,
        useNativeDriver: true,
        speed: 22,
        bounciness: 6,
      }),
    ]).start();
  }, [currentTab, activeIconScale]);

  const handleTabLayout = React.useCallback((index: number, e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    const target = Math.round(x + (width - INDICATOR_SIZE) / 2);
    setTabOffsets((prev) => {
      if (prev[index] === target) return prev;
      return { ...prev, [index]: target };
    });
  }, []);

  React.useEffect(() => {
    const tabIndex = tabs.findIndex((t) => t.id === currentTab);
    if (tabIndex === -1) return;

    let targetX: number;
    if (tabOffsets[tabIndex] !== undefined) {
      targetX = tabOffsets[tabIndex];
    } else if (pillWidth > 0) {
      const availableWidth = pillWidth - PILL_PADDING_H * 2;
      const tabWidth = availableWidth / tabs.length;
      targetX = Math.round(PILL_PADDING_H + tabIndex * tabWidth + (tabWidth - INDICATOR_SIZE) / 2);
    } else {
      return;
    }

    if (isFirstRender.current) {
      indicatorX.setValue(targetX);
      isFirstRender.current = false;
    } else {
      // Timing (not spring) on Android: fixed 180ms, no physics overshoot,
      // cheaper while the target tab is mounting on the JS thread.
      indicatorX.stopAnimation();
      Animated.timing(indicatorX, {
        toValue: targetX,
        duration: 180,
        useNativeDriver: true,
      }).start();
    }
  }, [currentTab, pillWidth, tabOffsets]);

  if (!visible) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.container,
        { bottom: Math.max(insets.bottom, 10) + 8 },
      ]}
    >
      <View style={styles.navRow}>
        {/* Main Pill Bar (4 Tabs) */}
        <BlurView
          intensity={85}
          tint={resolvedMode === 'dark' ? 'dark' : 'light'}
          style={[
            styles.pillBar,
            { backgroundColor: resolvedMode === 'dark' ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.7)', borderColor: tokens.border },
          ]}
          onLayout={(e) => setPillWidth(e.nativeEvent.layout.width)}
        >
          {/* Animated active circle indicator */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activeIndicator,
              {
                backgroundColor: tokens.accent,
                transform: [{ translateX: indicatorX }],
              },
            ]}
          />

          {tabs.map((tab, index) => {
            const isActive = currentTab === tab.id;
            const Icon = tab.icon;
            const badge = badges?.[tab.id] || 0;

            return (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                onPress={() => onSelectTab(tab.id)}
                onLayout={(e) => handleTabLayout(index, e)}
                style={({ pressed }) => [
                  styles.tabItem,
                  { opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <View style={styles.tabIconCircle}>
                <Animated.View style={isActive ? { transform: [{ scale: activeIconScale }] } : undefined}>
                  <Icon
                    size={18}
                    color={isActive ? tokens.onAccent : tokens.textSecondary}
                  />
                </Animated.View>
                  {/* New activity: green dot (same green as chat buttons). */}
                  {badge > 0 && (
                    <View
                      accessibilityRole="text"
                      accessibilityLabel={`${badge} unread message${badge === 1 ? '' : 's'}`}
                      style={styles.dot}
                    />
                  )}
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabLabel,
                    {
                      color: isActive ? tokens.textPrimary : tokens.textSecondary,
                      fontWeight: isActive ? '700' : '500',
                    },
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </BlurView>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 99,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navRow: {
    width: '100%',
    maxWidth: 512,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pillBar: {
    flex: 1,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: PILL_PADDING_H,
    overflow: 'hidden',
  },
  activeIndicator: {
    position: 'absolute',
    width: INDICATOR_SIZE,
    height: INDICATOR_SIZE,
    borderRadius: INDICATOR_SIZE / 2,
    top: INDICATOR_TOP,
    left: 0,
    zIndex: 0,
  },
  tabItem: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: INDICATOR_TOP,
    zIndex: 1,
  },
  tabIconCircle: {
    width: INDICATOR_SIZE,
    height: INDICATOR_SIZE,
    borderRadius: INDICATOR_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  dot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#22C55E',
  },
  tabLabel: {
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: -0.2,
    marginTop: 3,
    textAlign: 'center',
  },
});
