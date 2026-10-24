import React, { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import * as SecureStore from 'expo-secure-store';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setAuthTokenGetter, setBaseUrl } from '@workspace/api-client-react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { darkTheme, lightTheme } from '@/constants/theme';
import {
  getDefaultApiBaseUrl,
  MCP_TOKEN_KEY,
  McpSessionProvider,
} from '@/contexts/McpSessionContext';

// Keep the splash screen until the first frame is ready.
SplashScreen.preventAutoHideAsync();
setBaseUrl(getDefaultApiBaseUrl() || null);
setAuthTokenGetter(() => SecureStore.getItemAsync(MCP_TOKEN_KEY));

const queryClient = new QueryClient();

// Paper's icons come from @expo/vector-icons (Material Community Icons).
const paperSettings = {
  icon: (props: { name: string; color?: string; size: number }) => (
    <MaterialCommunityIcons
      name={props.name as React.ComponentProps<typeof MaterialCommunityIcons>['name']}
      color={props.color}
      size={props.size}
    />
  ),
};

export default function RootLayout() {
  const scheme = useColorScheme();
  const theme = scheme === 'dark' ? darkTheme : lightTheme;

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.surface).catch(() => undefined);
  }, [theme]);

  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <PaperProvider theme={theme} settings={paperSettings}>
            <McpSessionProvider>
              <GestureHandlerRootView style={{ flex: 1 }}>
                <KeyboardProvider>
                  <Stack
                    screenOptions={{
                      headerShown: false,
                      contentStyle: { backgroundColor: theme.colors.surface },
                      // The native stack owns the status bar; without this it keeps dark icons in dark mode.
                      statusBarStyle: theme.dark ? 'light' : 'dark',
                    }}
                  >
                    <Stack.Screen name="(tabs)" />
                  </Stack>
                </KeyboardProvider>
              </GestureHandlerRootView>
            </McpSessionProvider>
          </PaperProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
