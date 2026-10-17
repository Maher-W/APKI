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
import {
  getGetBuildsQueryKey,
  getGetMcpSessionQueryKey,
  useGetBuilds,
  useGetMcpSession,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { useMcpSessionToken } from '@/contexts/McpSessionContext';

function SectionTitle({ title, detail }: { title: string; detail?: string }) {
  const colors = useColors();
  return (
    <View style={styles.sectionHeading}>
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
        {title}
      </Text>
      {detail ? (
        <Text style={[styles.sectionDetail, { color: colors.mutedForeground }]}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

export default function HomeScreen() {
  const colors = useColors();
  const router = useRouter();
  const { token, loading: tokenLoading } = useMcpSessionToken();
  const sessionQuery = useGetMcpSession({
    query: {
      queryKey: getGetMcpSessionQueryKey(),
      enabled: Boolean(token),
      retry: false,
    },
  });
  const buildsQuery = useGetBuilds({
    query: { queryKey: getGetBuildsQueryKey(), enabled: Boolean(token) },
  });
  const connected = Boolean(sessionQuery.data?.endpoint.startsWith('https://'));
  const latestBuild = buildsQuery.data?.[0];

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
        <View style={styles.topBar}>
          <View style={styles.brand}>
            <View style={[styles.brandMark, { backgroundColor: colors.primary }]}>
              <MaterialCommunityIcons
                name="code-braces"
                size={19}
                color={colors.primaryForeground}
              />
            </View>
            <Text style={[styles.brandName, { color: colors.foreground }]}>
              APK FORGE
            </Text>
          </View>
          <View style={[styles.environmentPill, { backgroundColor: colors.muted }]}>
            <View
              style={[
                styles.smallDot,
                {
                  backgroundColor: connected
                    ? colors.primary
                    : sessionQuery.isError
                      ? colors.destructive
                      : colors.mutedForeground,
                },
              ]}
            />
            <Text style={[styles.environmentText, { color: colors.mutedForeground }]}>
              {tokenLoading ? 'CHECKING' : connected ? 'HTTPS LIVE' : sessionQuery.isError ? 'OFFLINE' : 'SETUP'}
            </Text>
          </View>
        </View>

        <View style={styles.intro}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>
            GEMINI → ANDROID
          </Text>
          <Text style={[styles.headline, { color: colors.foreground }]}>
            Your ideas,{"\n"}built into apps.
          </Text>
          <Text style={[styles.introBody, { color: colors.mutedForeground }]}>
            Send a project from Gemini. Build an APK in the cloud. Install it on
            your phone when you’re ready.
          </Text>
        </View>

        <View style={[styles.pipelineCard, { backgroundColor: colors.primary }]}>
          <View style={styles.pipelineTop}>
            <View>
              <Text style={styles.pipelineLabel}>BUILD PIPELINE</Text>
              <Text style={styles.pipelineTitle}>Three steps to APK</Text>
            </View>
            <View style={styles.pipelineIcon}>
              <MaterialCommunityIcons
                name="cellphone-arrow-down"
                size={26}
                color={colors.primary}
              />
            </View>
          </View>
          <View style={styles.pipelineSteps}>
            <PipelineStep number="01" title="Connect Gemini" />
            <View style={styles.stepLine} />
            <PipelineStep number="02" title="Build in cloud" />
            <View style={styles.stepLine} />
            <PipelineStep number="03" title="Install APK" />
          </View>
          <Text style={styles.pipelineFootnote}>
            Current format: native Android Kotlin and Java. The server builds APKs in the cloud.
          </Text>
        </View>

        <SectionTitle title="Start here" detail="Connect your Gemini workspace" />
        <Pressable
          accessibilityRole="button"
          testID="connect-gemini"
          onPress={() => router.push('/(tabs)/gemini')}
          style={({ pressed }) => [
            styles.connectCard,
            { backgroundColor: colors.card, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
        >
          <View style={[styles.geminiIcon, { backgroundColor: colors.secondary }]}>
            <MaterialCommunityIcons
              name="connection"
              size={23}
              color={colors.primary}
            />
          </View>
          <View style={styles.connectCopy}>
            <Text style={[styles.connectTitle, { color: colors.foreground }]}>
              Set up the Gemini MCP
            </Text>
            <Text style={[styles.connectDetail, { color: colors.mutedForeground }]}>
              {connected
                ? 'Your secure HTTPS Gemini endpoint is ready'
                : 'Create a secure HTTPS endpoint for Gemini'}
            </Text>
          </View>
          <MaterialCommunityIcons
            name="chevron-right"
            size={23}
            color={colors.mutedForeground}
          />
        </Pressable>

        <View style={styles.sectionRow}>
          <SectionTitle title="Recent builds" />
          <Pressable
            accessibilityRole="button"
            testID="view-builds"
            onPress={() => router.push('/(tabs)/builds')}
            hitSlop={10}
          >
            <Text style={[styles.link, { color: colors.primary }]}>View all</Text>
          </Pressable>
        </View>
        {latestBuild ? (
          <View
            style={[
              styles.emptyBuildCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View style={[styles.emptyIcon, { backgroundColor: colors.muted }]}>
              <MaterialCommunityIcons
                name={latestBuild.status === 'succeeded' ? 'check-circle-outline' : 'package-variant-closed'}
                size={22}
                color={latestBuild.status === 'failed' ? colors.destructive : colors.primary}
              />
            </View>
            <View style={styles.emptyCopy}>
              <Text style={[styles.emptyTitle, { color: colors.foreground }]} numberOfLines={1}>
                {latestBuild.name}
              </Text>
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]} numberOfLines={1}>
                {latestBuild.progress}
              </Text>
            </View>
          </View>
        ) : (
          <View
            style={[
              styles.emptyBuildCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View style={[styles.emptyIcon, { backgroundColor: colors.muted }]}>
              <MaterialCommunityIcons
                name="package-variant-closed"
                size={22}
                color={colors.mutedForeground}
              />
            </View>
            <View style={styles.emptyCopy}>
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
                {buildsQuery.isLoading ? 'Loading builds…' : 'No APKs yet'}
              </Text>
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                {connected ? 'Finished builds will show up here.' : 'Connect Gemini to send your first app project.'}
              </Text>
            </View>
          </View>
        )}

        <View style={[styles.notice, { backgroundColor: colors.secondary }]}>
          <MaterialCommunityIcons
            name="shield-check-outline"
            size={19}
            color={colors.primary}
          />
          <Text style={[styles.noticeText, { color: colors.secondaryForeground }]}>
            Android will ask you to confirm before an APK installs. This app
            cannot silently install apps.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function PipelineStep({ number, title }: { number: string; title: string }) {
  return (
    <View style={styles.pipelineStep}>
      <Text style={styles.stepNumber}>{number}</Text>
      <Text style={styles.stepTitle}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { paddingHorizontal: 22, paddingBottom: 28, gap: 22 },
  webContent: { paddingTop: 67, paddingBottom: 34, maxWidth: 600, width: '100%', alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  brandName: { fontSize: 13, fontWeight: '800', letterSpacing: 1.4 },
  environmentPill: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 30, paddingHorizontal: 11, paddingVertical: 7 },
  smallDot: { width: 7, height: 7, borderRadius: 4 },
  environmentText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  intro: { gap: 9, paddingTop: 8 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.25 },
  headline: { fontSize: 38, lineHeight: 44, fontWeight: '700', letterSpacing: -1.1 },
  introBody: { fontSize: 15, lineHeight: 22, maxWidth: 340 },
  pipelineCard: { borderRadius: 28, padding: 20, gap: 22 },
  pipelineTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pipelineLabel: { color: '#DDE2FF', fontSize: 10, letterSpacing: 1.2, fontWeight: '700' },
  pipelineTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '700', marginTop: 5 },
  pipelineIcon: { width: 50, height: 50, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  pipelineSteps: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  pipelineStep: { gap: 5 },
  stepNumber: { color: '#DDE2FF', fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  stepTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  stepLine: { flex: 1, height: 1, backgroundColor: '#AAB5F5', marginHorizontal: 8, marginTop: 5 },
  pipelineFootnote: { color: '#E3E6FF', fontSize: 12, lineHeight: 17 },
  sectionHeading: { gap: 3 },
  sectionTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.2 },
  sectionDetail: { fontSize: 12, lineHeight: 17 },
  connectCard: { borderRadius: 22, borderWidth: 1, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 13 },
  geminiIcon: { width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  connectCopy: { flex: 1, gap: 4 },
  connectTitle: { fontSize: 14, fontWeight: '700' },
  connectDetail: { fontSize: 12, lineHeight: 17 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { fontSize: 13, fontWeight: '700' },
  emptyBuildCard: { borderWidth: 1, borderRadius: 22, padding: 15, flexDirection: 'row', alignItems: 'center', gap: 13 },
  emptyIcon: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  emptyCopy: { gap: 4 },
  emptyTitle: { fontSize: 14, fontWeight: '700' },
  emptyText: { fontSize: 12 },
  notice: { borderRadius: 18, padding: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 17 },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
});
