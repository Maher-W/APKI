import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Avatar, Text } from 'react-native-paper';
import { useAppTheme } from '@/constants/theme';

export function EmptyState({
  icon,
  title,
  text,
  action,
  tone = 'primary',
}: {
  icon: string;
  title: string;
  text: string;
  action?: ReactNode;
  tone?: 'primary' | 'error';
}) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceContainerLow }]}>
      <Avatar.Icon
        size={64}
        icon={icon}
        color={tone === 'error' ? colors.onErrorContainer : colors.onSecondaryContainer}
        style={{ backgroundColor: tone === 'error' ? colors.errorContainer : colors.secondaryContainer }}
      />
      <Text variant="titleLarge" style={styles.title}>
        {title}
      </Text>
      <Text variant="bodyMedium" style={[styles.text, { color: colors.onSurfaceVariant }]}>
        {text}
      </Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, paddingVertical: 32, paddingHorizontal: 24, alignItems: 'center', gap: 12 },
  title: { fontWeight: '600', textAlign: 'center', marginTop: 4 },
  text: { textAlign: 'center', maxWidth: 340 },
});
