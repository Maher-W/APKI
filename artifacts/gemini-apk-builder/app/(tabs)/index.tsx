import React from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Avatar, Button, ProgressBar, Snackbar, Text, TouchableRipple } from 'react-native-paper';
import {
  getGetBuildsQueryKey,
  getGetMcpConnectionsQueryKey,
  getGetMcpSessionQueryKey,
  useGetBuilds,
  useGetMcpConnections,
  useGetMcpSession,
} from '@workspace/api-client-react';
import { BuildCard } from '@/components/BuildCard';
import { Screen, SectionTitle } from '@/components/Screen';
import { StatusPill, type Tone } from '@/components/StatusPill';
import { useAppTheme } from '@/constants/theme';
import { useMcpSessionToken } from '@/contexts/McpSessionContext';
import { useInstallBuild } from '@/hooks/useInstallBuild';

export default function HomeScreen() {
  const { colors } = useAppTheme();
  const router = useRouter();
  const { token, serverUrl, serverKey, loading: tokenLoading } = useMcpSessionToken();
  const sessionQuery = useGetMcpSession({
    query: { queryKey: getGetMcpSessionQueryKey(), enabled: Boolean(token), retry: false },
  });
  const connected = Boolean(token && sessionQuery.data?.mcpUrl);
  const buildsQuery = useGetBuilds({
    query: { queryKey: getGetBuildsQueryKey(), enabled: Boolean(token), refetchInterval: token ? 8_000 : false },
  });
  const connectionsQuery = useGetMcpConnections({
    query: { queryKey: getGetMcpConnectionsQueryKey(), enabled: connected },
  });
  const installer = useInstallBuild();

  const builds = buildsQuery.data ?? [];
  const latest = builds[0];
  const ready = builds.filter((build) => build.status === 'succeeded' && build.apkAvailable).length;
  const running = builds.filter((build) => build.status === 'queued' || build.status === 'building').length;
  const aiApps = connectionsQuery.data?.length ?? 0;

  const status: { label: string; tone: Tone } = tokenLoading
    ? { label: 'Checking', tone: 'neutral' }
    : connected
      ? { label: 'Online', tone: 'success' }
      : sessionQuery.isError
        ? { label: 'Offline', tone: 'error' }
        : { label: 'Setup', tone: 'neutral' };

  const checklist = [
    { title: 'Save your server', done: connected || Boolean(serverUrl && serverKey), detail: 'Server address and access key', target: '/(tabs)/gemini' as const },
    { title: 'Connect this phone', done: connected, detail: 'One tap after the server is saved', target: '/(tabs)/gemini' as const },
    { title: 'Add the server in Gemini', done: aiApps > 0, detail: 'Paste the MCP URL, enter the pairing code', target: '/(tabs)/gemini' as const },
    { title: 'Build your first app', done: builds.some((build) => build.status === 'succeeded'), detail: 'Ask Gemini for an Android app', target: '/(tabs)/builds' as const },
  ];
  const doneCount = checklist.filter((item) => item.done).length;

  return (
    <>
      <Screen
        refreshing={buildsQuery.isFetching && !buildsQuery.isLoading}
        onRefresh={token ? () => void Promise.all([sessionQuery.refetch(), buildsQuery.refetch(), connectionsQuery.refetch()]) : undefined}
        header={
          <View style={styles.brandRow}>
            <Avatar.Icon size={44} icon="code-braces" color={colors.onPrimaryContainer} style={{ backgroundColor: colors.primaryContainer }} />
            <View style={styles.brandText}>
              <Text variant="titleLarge" style={styles.brandName}>
                APK Builder
              </Text>
              <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
                Gemini → Android
              </Text>
            </View>
            <StatusPill label={status.label} tone={status.tone} />
          </View>
        }
      >
        <View style={[styles.hero, { backgroundColor: colors.primaryContainer }]}>
          <View style={[styles.heroGlow, { backgroundColor: colors.inversePrimary }]} />
          <Text variant="labelLarge" style={[styles.heroEyebrow, { color: colors.onPrimaryContainer }]}>
            YOUR APP FACTORY
          </Text>
          <Text variant="headlineMedium" style={[styles.heroTitle, { color: '#FFFFFF' }]}>
            Describe an app.{'\n'}Install it in minutes.
          </Text>
          <Text variant="bodyMedium" style={{ color: colors.onPrimaryContainer }}>
            Ask Gemini for an Android app. Your server builds the APK and this phone installs it.
          </Text>
          <View style={styles.heroActions}>
            {connected ? (
              <>
                <Button
                  mode="contained"
                  icon="open-in-new"
                  buttonColor="#FFFFFF"
                  textColor="#293CA0"
                  onPress={() => void Linking.openURL('https://gemini.google.com/app')}
                >
                  Open Gemini
                </Button>
                <Button mode="text" textColor="#FFFFFF" onPress={() => router.push('/(tabs)/builds')}>
                  View builds
                </Button>
              </>
            ) : (
              <Button
                mode="contained"
                icon="link-variant"
                buttonColor="#FFFFFF"
                textColor="#293CA0"
                onPress={() => router.push('/(tabs)/gemini')}
              >
                Set up connection
              </Button>
            )}
          </View>
        </View>

        <View style={styles.stats}>
          <Stat icon="check-decagram-outline" value={ready} label="Ready" />
          <Stat icon="hammer-wrench" value={running} label="Building" />
          <Stat icon="robot-outline" value={aiApps} label="AI apps" />
        </View>

        {doneCount < checklist.length ? (
          <>
            <SectionTitle
              title="Get started"
              action={
                <Text variant="labelLarge" style={{ color: colors.primary }}>
                  {doneCount} of {checklist.length}
                </Text>
              }
            />
            <View style={[styles.checklist, { backgroundColor: colors.surfaceContainerLow }]}>
              <ProgressBar
                progress={doneCount / checklist.length}
                color={colors.primary}
                style={[styles.checkProgress, { backgroundColor: colors.secondaryContainer }]}
              />
              {checklist.map((item, index) => (
                <TouchableRipple key={item.title} onPress={() => router.push(item.target)} borderless style={styles.checkRipple}>
                  <View style={styles.checkRow}>
                    <View
                      style={[
                        styles.checkCircle,
                        item.done
                          ? { backgroundColor: colors.primary }
                          : { borderColor: colors.outline, borderWidth: 1.5 },
                      ]}
                    >
                      {item.done ? (
                        <Avatar.Icon size={28} icon="check" color={colors.onPrimary} style={styles.transparent} />
                      ) : (
                        <Text variant="labelLarge" style={{ color: colors.onSurfaceVariant }}>
                          {index + 1}
                        </Text>
                      )}
                    </View>
                    <View style={styles.checkText}>
                      <Text
                        variant="titleSmall"
                        style={[styles.checkTitle, item.done && { color: colors.onSurfaceVariant, textDecorationLine: 'line-through' }]}
                      >
                        {item.title}
                      </Text>
                      <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
                        {item.detail}
                      </Text>
                    </View>
                    <Avatar.Icon size={32} icon="chevron-right" color={colors.onSurfaceVariant} style={styles.transparent} />
                  </View>
                </TouchableRipple>
              ))}
            </View>
          </>
        ) : null}

        <SectionTitle
          title="Latest build"
          action={
            builds.length > 0 ? (
              <Button mode="text" compact onPress={() => router.push('/(tabs)/builds')}>
                See all
              </Button>
            ) : undefined
          }
        />
        {latest ? (
          <BuildCard
            build={latest}
            onPress={() => router.push('/(tabs)/builds')}
            onInstall={() => void installer.install(latest.id)}
            installing={installer.installingId === latest.id}
          />
        ) : (
          <View style={[styles.emptyLatest, { backgroundColor: colors.surfaceContainerLow }]}>
            <Avatar.Icon size={48} icon="package-variant-closed" color={colors.onSurfaceVariant} style={{ backgroundColor: colors.surfaceContainerHighest }} />
            <View style={styles.flex}>
              <Text variant="titleSmall" style={styles.checkTitle}>
                {buildsQuery.isLoading && token ? 'Loading builds…' : 'No apps yet'}
              </Text>
              <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
                Try asking Gemini: “Using APK Builder, make me a tip calculator app.”
              </Text>
            </View>
          </View>
        )}

        <View style={styles.note}>
          <Avatar.Icon size={28} icon="shield-check-outline" color={colors.primary} style={styles.transparent} />
          <Text variant="bodySmall" style={[styles.flex, { color: colors.onSurfaceVariant }]}>
            Android always asks you before an app is installed. Nothing installs silently.
          </Text>
        </View>
      </Screen>
      <Snackbar visible={Boolean(installer.message)} onDismiss={installer.clearMessage} duration={4000} style={styles.snackbar}>
        {installer.message ?? ''}
      </Snackbar>
    </>
  );
}

function Stat({ icon, value, label }: { icon: string; value: number; label: string }) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.stat, { backgroundColor: colors.surfaceContainerLow }]}>
      <Avatar.Icon size={36} icon={icon} color={colors.onSecondaryContainer} style={{ backgroundColor: colors.secondaryContainer }} />
      <Text variant="headlineSmall" style={styles.statValue}>
        {value}
      </Text>
      <Text variant="labelMedium" style={{ color: colors.onSurfaceVariant }}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  brandText: { flex: 1 },
  brandName: { fontWeight: '700' },
  hero: { borderRadius: 32, padding: 24, gap: 10, overflow: 'hidden' },
  heroGlow: { position: 'absolute', width: 220, height: 220, borderRadius: 110, right: -70, top: -90, opacity: 0.35 },
  heroEyebrow: { letterSpacing: 1.2, fontWeight: '700' },
  heroTitle: { fontWeight: '700' },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  stats: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, borderRadius: 24, padding: 14, gap: 6 },
  statValue: { fontWeight: '700', marginTop: 4 },
  checklist: { borderRadius: 28, paddingVertical: 12, paddingHorizontal: 8, gap: 2 },
  checkProgress: { height: 6, borderRadius: 3, marginHorizontal: 12, marginBottom: 6 },
  checkRipple: { borderRadius: 20 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, paddingHorizontal: 10 },
  checkCircle: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  checkText: { flex: 1, gap: 2 },
  checkTitle: { fontWeight: '600' },
  transparent: { backgroundColor: 'transparent' },
  emptyLatest: { borderRadius: 24, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  flex: { flex: 1 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  snackbar: { marginBottom: 96 },
});
