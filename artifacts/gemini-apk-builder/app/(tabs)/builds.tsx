import React from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';

export default function BuildsScreen() {
  const colors = useColors();
  const router = useRouter();

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          Platform.OS === 'web' && styles.webContent,
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>LIBRARY</Text>
          <Text style={[styles.title, { color: colors.foreground }]}>Your builds</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            APKs created from projects sent through Gemini will be listed here.
          </Text>
        </View>

        <View
          style={[
            styles.emptyCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={[styles.iconWrap, { backgroundColor: colors.secondary }]}>
            <MaterialCommunityIcons
              name="package-variant-closed"
              size={28}
              color={colors.primary}
            />
          </View>
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
            Your first APK is still ahead
          </Text>
          <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
            Connect Gemini to the cloud MCP server. When a build is ready, you’ll
            be able to review its details and download the APK here.
          </Text>
          <Pressable
            accessibilityRole="button"
            testID="builds-connect-gemini"
            onPress={() => router.push('/(tabs)/gemini')}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor: colors.primary },
              pressed && styles.pressed,
            ]}
          >
            <MaterialCommunityIcons
              name="connection"
              size={18}
              color={colors.primaryForeground}
            />
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>
              Set up Gemini
            </Text>
          </Pressable>
        </View>

        <View style={[styles.infoCard, { backgroundColor: colors.secondary }]}>
          <MaterialCommunityIcons
            name="information-outline"
            size={19}
            color={colors.primary}
          />
          <Text style={[styles.infoText, { color: colors.secondaryForeground }]}>
            Builds are not active yet. The hosted MCP endpoint and Android build
            worker must be configured before Gemini can send projects here.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { paddingHorizontal: 22, paddingBottom: 28, gap: 24 },
  webContent: { paddingTop: 67, paddingBottom: 34, maxWidth: 600, width: '100%', alignSelf: 'center' },
  header: { paddingTop: 12, gap: 8 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -0.7 },
  subtitle: { fontSize: 14, lineHeight: 21, maxWidth: 360 },
  emptyCard: { borderWidth: 1, borderRadius: 28, padding: 23, alignItems: 'center', gap: 13, marginTop: 18 },
  iconWrap: { height: 62, width: 62, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 19, lineHeight: 25, fontWeight: '700', textAlign: 'center' },
  emptyText: { fontSize: 13, lineHeight: 20, textAlign: 'center', maxWidth: 320 },
  button: { minHeight: 48, borderRadius: 16, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, marginTop: 5 },
  buttonText: { fontSize: 14, fontWeight: '700' },
  infoCard: { borderRadius: 18, padding: 15, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  infoText: { flex: 1, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
});
