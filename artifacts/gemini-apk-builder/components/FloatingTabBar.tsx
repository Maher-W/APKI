import React, { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Tabs } from 'expo-router';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from 'react-native-paper';
import { getGetBuildsQueryKey, useGetBuilds } from '@workspace/api-client-react';
import { useAppTheme } from '@/constants/theme';
import { useMcpSessionToken } from '@/contexts/McpSessionContext';

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];
type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

const ICONS: Record<string, { active: IconName; inactive: IconName }> = {
  index: { active: 'home', inactive: 'home-outline' },
  builds: { active: 'package-variant', inactive: 'package-variant-closed' },
  gemini: { active: 'link-variant', inactive: 'link-variant' },
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const layout = LinearTransition.springify().damping(20).stiffness(220);

function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setVisible(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setVisible(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return visible;
}

/** Material 3 style floating navigation bar: a rounded pill above the content. */
export function FloatingTabBar({ state, descriptors, navigation }: TabBarProps) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const keyboardVisible = useKeyboardVisible();
  const { token } = useMcpSessionToken();
  const builds = useGetBuilds({
    query: { queryKey: getGetBuildsQueryKey(), enabled: Boolean(token), refetchInterval: token ? 10_000 : false },
  });
  const buildRunning = (builds.data ?? []).some((build) => build.status === 'queued' || build.status === 'building');

  if (keyboardVisible) return null;

  return (
    <View pointerEvents="box-none" style={[styles.wrapper, { bottom: Math.max(insets.bottom, 12) + 8 }]}>
      <View
        style={[
          styles.bar,
          {
            width: Math.min(width - 32, 440),
            backgroundColor: theme.colors.surfaceContainerHigh,
            shadowColor: theme.colors.shadow,
            borderColor: theme.dark ? theme.colors.outlineVariant : 'transparent',
          },
        ]}
      >
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const { options } = descriptors[route.key];
          const label = typeof options.title === 'string' ? options.title : route.name;
          const icons = ICONS[route.name] ?? { active: 'circle', inactive: 'circle-outline' };
          const showBadge = route.name === 'builds' && buildRunning;

          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) {
              if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
              navigation.navigate(route.name, route.params);
            }
          };

          return (
            <AnimatedPressable
              key={route.key}
              layout={layout}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
              testID={`tab-${route.name}`}
              style={[styles.item, { flex: focused ? 1.7 : 1 }]}
            >
              <Animated.View
                layout={layout}
                style={[styles.pill, focused && { backgroundColor: theme.colors.secondaryContainer }]}
              >
                <View>
                  <MaterialCommunityIcons
                    name={focused ? icons.active : icons.inactive}
                    size={24}
                    color={focused ? theme.colors.onSecondaryContainer : theme.colors.onSurfaceVariant}
                  />
                  {showBadge ? (
                    <View style={[styles.badge, { backgroundColor: theme.colors.error, borderColor: theme.colors.surfaceContainerHigh }]} />
                  ) : null}
                </View>
                {focused ? (
                  <Animated.View entering={FadeIn.duration(180)}>
                    <Text
                      variant="labelLarge"
                      numberOfLines={1}
                      style={[styles.label, { color: theme.colors.onSecondaryContainer }]}
                    >
                      {label}
                    </Text>
                  </Animated.View>
                ) : null}
              </Animated.View>
            </AnimatedPressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  bar: {
    height: 68,
    borderRadius: 34,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 8,
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  item: { height: 52, alignItems: 'center', justifyContent: 'center' },
  pill: {
    height: 48,
    borderRadius: 24,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  label: { fontWeight: '700' },
  badge: { position: 'absolute', top: -2, right: -4, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
});
