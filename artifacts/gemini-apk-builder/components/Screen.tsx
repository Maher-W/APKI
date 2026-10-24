import React, { type ReactNode } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '@/constants/theme';

// Space kept free at the bottom so content can scroll above the floating tab bar.
export const FLOATING_BAR_SPACE = 112;

export function Screen({
  title,
  subtitle,
  header,
  right,
  children,
  refreshing,
  onRefresh,
}: {
  title?: string;
  subtitle?: string;
  header?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.surface }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 12, paddingBottom: insets.bottom + FLOATING_BAR_SPACE },
          Platform.OS === 'web' && styles.webContent,
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={Boolean(refreshing)}
              onRefresh={onRefresh}
              colors={[theme.colors.primary]}
              progressBackgroundColor={theme.colors.surfaceContainerHigh}
              tintColor={theme.colors.primary}
            />
          ) : undefined
        }
      >
        {header ?? (
          <View style={styles.header}>
            <View style={styles.headerText}>
              {title ? (
                <Text variant="headlineLarge" style={styles.title}>
                  {title}
                </Text>
              ) : null}
              {subtitle ? (
                <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant }}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {right}
          </View>
        )}
        {children}
      </ScrollView>
    </View>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="titleMedium" style={styles.sectionTitle}>
        {title}
      </Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 16, gap: 16 },
  webContent: { maxWidth: 640, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 4, paddingBottom: 4 },
  headerText: { flex: 1, gap: 4 },
  title: { fontWeight: '700' },
  section: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginTop: 4 },
  sectionTitle: { fontWeight: '600' },
});
