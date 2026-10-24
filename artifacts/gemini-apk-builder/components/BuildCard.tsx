import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Avatar, Button, ProgressBar, Text, TouchableRipple } from 'react-native-paper';
import type { BuildSummary } from '@workspace/api-client-react';
import { useAppTheme } from '@/constants/theme';
import { timeAgo } from '@/lib/format';
import { StatusPill, useToneColors, type Tone } from './StatusPill';

function describe(build: BuildSummary): { tone: Tone; label: string; icon: string } {
  switch (build.status) {
    case 'succeeded':
      return build.apkAvailable
        ? { tone: 'success', label: 'Ready', icon: 'check-bold' }
        : { tone: 'neutral', label: 'Expired', icon: 'clock-outline' };
    case 'failed':
      return { tone: 'error', label: 'Failed', icon: 'alert-circle-outline' };
    case 'building':
      return { tone: 'working', label: 'Building', icon: 'hammer-wrench' };
    default:
      return { tone: 'working', label: 'Queued', icon: 'timer-sand' };
  }
}

export function BuildCard({
  build,
  onInstall,
  installing,
  installDisabled,
  onPress,
}: {
  build: BuildSummary;
  onInstall?: () => void;
  installing?: boolean;
  installDisabled?: boolean;
  onPress?: () => void;
}) {
  const { colors } = useAppTheme();
  const { tone, label, icon } = describe(build);
  const palette = useToneColors(tone);
  const [showFullError, setShowFullError] = useState(false);
  const working = build.status === 'queued' || build.status === 'building';
  const canInstall = build.status === 'succeeded' && build.apkAvailable && onInstall;

  const body = (
    <View style={styles.inner}>
      <View style={styles.heading}>
        <Avatar.Icon size={48} icon={icon} color={palette.content} style={{ backgroundColor: palette.container }} />
        <View style={styles.titles}>
          <Text variant="titleMedium" numberOfLines={1} style={styles.title}>
            {build.name}
          </Text>
          <Text variant="bodySmall" numberOfLines={1} style={{ color: colors.onSurfaceVariant }}>
            {build.applicationId}
          </Text>
        </View>
        <StatusPill label={label} tone={tone} />
      </View>

      {working ? (
        <View style={styles.progress}>
          <ProgressBar indeterminate color={colors.primary} style={[styles.bar, { backgroundColor: colors.secondaryContainer }]} />
          <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
            {build.progress}
          </Text>
        </View>
      ) : null}

      {build.errorMessage ? (
        <Pressable onPress={() => setShowFullError((value) => !value)} accessibilityRole="button">
          <View style={[styles.errorBox, { backgroundColor: colors.errorContainer }]}>
            <Text
              selectable
              numberOfLines={showFullError ? undefined : 4}
              style={[styles.errorText, { color: colors.onErrorContainer }]}
            >
              {build.errorMessage}
            </Text>
            <Text variant="labelMedium" style={{ color: colors.onErrorContainer, fontWeight: '600' }}>
              {showFullError ? 'Show less' : 'Show full error'}
            </Text>
          </View>
        </Pressable>
      ) : null}

      <View style={styles.footer}>
        <Text variant="bodySmall" style={[styles.meta, { color: colors.onSurfaceVariant }]}>
          {build.fileCount} files · {timeAgo(build.updatedAt)}
        </Text>
        {canInstall ? (
          Platform.OS === 'android' ? (
            <Button
              mode="contained"
              icon="download"
              onPress={onInstall}
              loading={installing}
              disabled={installDisabled && !installing}
              testID={`install-apk-${build.id}`}
            >
              Install
            </Button>
          ) : (
            <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
              Install on Android
            </Text>
          )
        ) : null}
      </View>
    </View>
  );

  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceContainerLow }]}>
      {onPress ? (
        <TouchableRipple onPress={onPress} borderless style={styles.ripple}>
          {body}
        </TouchableRipple>
      ) : (
        body
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, overflow: 'hidden' },
  ripple: { borderRadius: 24 },
  inner: { padding: 16, gap: 14 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  titles: { flex: 1, gap: 2 },
  title: { fontWeight: '600' },
  progress: { gap: 8 },
  bar: { height: 6, borderRadius: 3 },
  errorBox: { borderRadius: 16, padding: 12, gap: 8 },
  errorText: { fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }), fontSize: 12, lineHeight: 17 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 40 },
  meta: { flex: 1 },
});
