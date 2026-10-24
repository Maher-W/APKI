import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Button, IconButton, SegmentedButtons, Snackbar } from 'react-native-paper';
import { getGetBuildsQueryKey, useGetBuilds, type BuildSummary } from '@workspace/api-client-react';
import { BuildCard } from '@/components/BuildCard';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import { useAppTheme } from '@/constants/theme';
import { useMcpSessionToken } from '@/contexts/McpSessionContext';
import { useInstallBuild } from '@/hooks/useInstallBuild';

type Filter = 'all' | 'ready' | 'running' | 'failed';

const filters: Record<Filter, (build: BuildSummary) => boolean> = {
  all: () => true,
  ready: (build) => build.status === 'succeeded' && build.apkAvailable,
  running: (build) => build.status === 'queued' || build.status === 'building',
  failed: (build) => build.status === 'failed',
};

export default function BuildsScreen() {
  const { colors } = useAppTheme();
  const router = useRouter();
  const { token, loading: tokenLoading } = useMcpSessionToken();
  const [filter, setFilter] = useState<Filter>('all');
  const buildsQuery = useGetBuilds({
    query: { queryKey: getGetBuildsQueryKey(), enabled: Boolean(token), refetchInterval: token ? 4_000 : false },
  });
  const installer = useInstallBuild();
  const builds = buildsQuery.data ?? [];
  const visible = builds.filter(filters[filter]);

  return (
    <>
      <Screen
        title="Builds"
        subtitle="Apps Gemini built for you"
        right={
          token ? (
            <IconButton
              icon="refresh"
              mode="contained-tonal"
              accessibilityLabel="Refresh builds"
              onPress={() => void buildsQuery.refetch()}
            />
          ) : undefined
        }
        refreshing={buildsQuery.isFetching && !buildsQuery.isLoading}
        onRefresh={token ? () => void buildsQuery.refetch() : undefined}
      >
        {tokenLoading || (token && buildsQuery.isLoading) ? (
          <ActivityIndicator style={styles.loading} color={colors.primary} />
        ) : !token ? (
          <EmptyState
            icon="link-variant-off"
            title="Connect first"
            text="Connect this phone to your build server to see the apps Gemini builds."
            action={
              <Button mode="contained" icon="link-variant" onPress={() => router.push('/(tabs)/gemini')} testID="builds-connect-gemini">
                Set up connection
              </Button>
            }
          />
        ) : buildsQuery.isError ? (
          <EmptyState
            icon="cloud-alert-outline"
            tone="error"
            title="Server not reachable"
            text="Check your internet connection and that your build server is running."
            action={
              <Button mode="contained-tonal" icon="refresh" onPress={() => void buildsQuery.refetch()}>
                Try again
              </Button>
            }
          />
        ) : builds.length === 0 ? (
          <EmptyState
            icon="package-variant-closed"
            title="No builds yet"
            text={'Ask Gemini: “Using APK Builder, make me an Android app that tracks my water intake.”'}
          />
        ) : (
          <>
            <SegmentedButtons
              value={filter}
              onValueChange={(value) => setFilter(value as Filter)}
              density="small"
              buttons={[
                { value: 'all', label: `All ${builds.length}` },
                { value: 'ready', label: 'Ready', icon: 'check' },
                { value: 'running', label: 'Building' },
                { value: 'failed', label: 'Failed' },
              ]}
            />
            {visible.length === 0 ? (
              <EmptyState icon="filter-variant" title="Nothing here" text="No builds match this filter." />
            ) : (
              <View style={styles.list}>
                {visible.map((build) => (
                  <BuildCard
                    key={build.id}
                    build={build}
                    onInstall={() => void installer.install(build.id)}
                    installing={installer.installingId === build.id}
                    installDisabled={installer.installingId !== null}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </Screen>
      <Snackbar visible={Boolean(installer.message)} onDismiss={installer.clearMessage} duration={5000} style={styles.snackbar}>
        {installer.message ?? ''}
      </Snackbar>
    </>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 48 },
  list: { gap: 12 },
  snackbar: { marginBottom: 96 },
});
