import React from 'react';
import { Tabs } from 'expo-router';
import { FloatingTabBar } from '@/components/FloatingTabBar';
import { useAppTheme } from '@/constants/theme';

export default function TabLayout() {
  const theme = useAppTheme();

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.colors.surface } }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="builds" options={{ title: 'Builds' }} />
      <Tabs.Screen name="gemini" options={{ title: 'Connect' }} />
    </Tabs>
  );
}
