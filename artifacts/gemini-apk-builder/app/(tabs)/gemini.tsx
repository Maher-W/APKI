import React, { useState } from 'react';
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
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';

const steps = [
  {
    number: '1',
    title: 'Publish the cloud MCP server',
    detail:
      'The MCP service must have a stable public HTTPS address. A server running only on your phone cannot reliably receive Gemini requests.',
  },
  {
    number: '2',
    title: 'Add it in Gemini',
    detail:
      'In Gemini, add a remote MCP server and use the published address. The server will provide the tools Gemini needs to submit an app project.',
  },
  {
    number: '3',
    title: 'Ask Gemini to build',
    detail:
      'Gemini sends the project to the cloud build worker. Build results will appear in the Builds tab when that worker is connected.',
  },
];

export default function GeminiScreen() {
  const colors = useColors();
  const [copied, setCopied] = useState(false);

  const endpointPattern = 'https://<published-domain>/api/mcp';

  async function copyEndpointPattern() {
    await Clipboard.setStringAsync(endpointPattern);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  }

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
          <View style={[styles.heroIcon, { backgroundColor: colors.secondary }]}>
            <MaterialCommunityIcons
              name="connection"
              size={28}
              color={colors.primary}
            />
          </View>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>
            GEMINI CONNECTION
          </Text>
          <Text style={[styles.title, { color: colors.foreground }]}>
            Link Gemini to your build pipeline.
          </Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            Gemini needs a public HTTPS MCP endpoint. The endpoint and cloud
            Android build worker are not live yet.
          </Text>
        </View>

        <View
          style={[
            styles.statusCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.statusTop}>
            <View style={[styles.statusDot, { backgroundColor: '#D58A28' }]} />
            <Text style={[styles.statusTitle, { color: colors.foreground }]}>
              Cloud server not connected
            </Text>
          </View>
          <Text style={[styles.statusDetail, { color: colors.mutedForeground }]}>
            This is the address format the published MCP service will use. It
            cannot be added to Gemini until the service is deployed.
          </Text>
          <View style={[styles.endpointBox, { backgroundColor: colors.muted }]}>
            <Text
              selectable
              style={[styles.endpointText, { color: colors.foreground }]}
            >
              {endpointPattern}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy endpoint pattern"
              testID="copy-endpoint"
              onPress={copyEndpointPattern}
              style={({ pressed }) => [
                styles.copyButton,
                { backgroundColor: colors.card },
                pressed && styles.pressed,
              ]}
            >
              <MaterialCommunityIcons
                name={copied ? 'check' : 'content-copy'}
                size={18}
                color={colors.primary}
              />
            </Pressable>
          </View>
          {copied ? (
            <Text style={[styles.copiedMessage, { color: colors.primary }]}>
              Endpoint pattern copied
            </Text>
          ) : null}
        </View>

        <View style={styles.stepsHeading}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            How connection works
          </Text>
          <Text style={[styles.sectionSubtitle, { color: colors.mutedForeground }]}>
            The phone is the control panel, not the server.
          </Text>
        </View>

        <View style={styles.stepsList}>
          {steps.map((step, index) => (
            <View key={step.number} style={styles.stepRow}>
              <View style={styles.stepTrack}>
                <View
                  style={[
                    styles.stepBadge,
                    {
                      backgroundColor: colors.secondary,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.stepNumber, { color: colors.primary }]}>
                    {step.number}
                  </Text>
                </View>
                {index < steps.length - 1 ? (
                  <View style={[styles.connector, { backgroundColor: colors.border }]} />
                ) : null}
              </View>
              <View
                style={[
                  styles.stepContent,
                  index < steps.length - 1 && styles.stepContentSpaced,
                ]}
              >
                <Text style={[styles.stepTitle, { color: colors.foreground }]}>
                  {step.title}
                </Text>
                <Text style={[styles.stepDetail, { color: colors.mutedForeground }]}>
                  {step.detail}
                </Text>
              </View>
            </View>
          ))}
        </View>

        <View style={[styles.securityCard, { backgroundColor: colors.secondary }]}>
          <MaterialCommunityIcons
            name="shield-lock-outline"
            size={20}
            color={colors.primary}
          />
          <Text style={[styles.securityText, { color: colors.secondaryForeground }]}>
            Keep the MCP endpoint protected. Anyone with access to an exposed
            build tool could submit projects to your service.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { paddingHorizontal: 22, paddingBottom: 28, gap: 23 },
  webContent: { paddingTop: 67, paddingBottom: 34, maxWidth: 600, width: '100%', alignSelf: 'center' },
  header: { paddingTop: 10, gap: 9 },
  heroIcon: { width: 58, height: 58, borderRadius: 21, alignItems: 'center', justifyContent: 'center', marginBottom: 5 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.15 },
  title: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.6 },
  subtitle: { fontSize: 14, lineHeight: 21, maxWidth: 380 },
  statusCard: { borderWidth: 1, borderRadius: 24, padding: 17, gap: 11 },
  statusTop: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  statusTitle: { fontSize: 14, fontWeight: '700' },
  statusDetail: { fontSize: 12, lineHeight: 18 },
  endpointBox: { minHeight: 50, borderRadius: 15, paddingLeft: 13, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 8 },
  endpointText: { flex: 1, fontSize: 12, fontFamily: 'monospace' },
  copyButton: { height: 38, width: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  copiedMessage: { fontSize: 12, fontWeight: '600', marginTop: -5 },
  stepsHeading: { gap: 5, marginTop: 2 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  sectionSubtitle: { fontSize: 12 },
  stepsList: { gap: 0 },
  stepRow: { flexDirection: 'row', gap: 13 },
  stepTrack: { alignItems: 'center', width: 30 },
  stepBadge: { width: 28, height: 28, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepNumber: { fontSize: 12, fontWeight: '800' },
  connector: { width: 1, flex: 1, minHeight: 26, marginVertical: 4 },
  stepContent: { flex: 1, gap: 5, paddingTop: 2 },
  stepContentSpaced: { paddingBottom: 24 },
  stepTitle: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  stepDetail: { fontSize: 12, lineHeight: 18 },
  securityCard: { borderRadius: 18, padding: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  securityText: { flex: 1, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.75 },
});
