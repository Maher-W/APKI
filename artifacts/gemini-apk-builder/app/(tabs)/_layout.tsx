import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useColors } from '@/hooks/useColors';

type TabIcon = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

const icons: Record<string, TabIcon> = {
  index: 'home-variant-outline',
  builds: 'package-variant-closed',
  gemini: 'connection',
};

export default function TabLayout() {
  const colors = useColors();

  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.mutedForeground,
        tabBarLabelStyle: styles.label,
        tabBarStyle: {
          height: Platform.OS === 'web' ? 84 : 66,
          paddingTop: 8,
          paddingBottom: Platform.OS === 'web' ? 34 : 8,
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          elevation: 0,
        },
        tabBarIcon: ({ color, size }) => (
          <MaterialCommunityIcons
            name={icons[route.name] ?? 'circle-outline'}
            size={size + 1}
            color={color}
          />
        ),
      })}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="builds" options={{ title: 'Builds' }} />
      <Tabs.Screen name="gemini" options={{ title: 'Gemini MCP' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  label: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.15,
  },
});
