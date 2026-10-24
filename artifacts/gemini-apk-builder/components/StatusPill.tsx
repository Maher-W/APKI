import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useAppTheme } from '@/constants/theme';

export type Tone = 'success' | 'error' | 'working' | 'neutral';

export function useToneColors(tone: Tone) {
  const { colors } = useAppTheme();
  switch (tone) {
    case 'success':
      return { container: colors.successContainer, content: colors.onSuccessContainer, solid: colors.success };
    case 'error':
      return { container: colors.errorContainer, content: colors.onErrorContainer, solid: colors.error };
    case 'working':
      return { container: colors.secondaryContainer, content: colors.onSecondaryContainer, solid: colors.primary };
    default:
      return { container: colors.surfaceContainerHighest, content: colors.onSurfaceVariant, solid: colors.outline };
  }
}

export function StatusPill({ label, tone }: { label: string; tone: Tone }) {
  const palette = useToneColors(tone);
  return (
    <View style={[styles.pill, { backgroundColor: palette.container }]}>
      <View style={[styles.dot, { backgroundColor: palette.solid }]} />
      <Text variant="labelMedium" style={[styles.label, { color: palette.content }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, height: 28, alignSelf: 'flex-start' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontWeight: '600' },
});
