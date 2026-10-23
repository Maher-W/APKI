import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetMcpSessionQueryKey,
  useCreateMcpSession,
  useDeleteMcpSession,
  useGetMcpSession,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { useMcpSessionToken } from '@/contexts/McpSessionContext';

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
      'In Gemini, add a remote MCP server and paste the HTTPS address below. The server gives Gemini tools to submit an Android project.',
  },
  {
    number: '3',
    title: 'Ask Gemini to build',
    detail:
      'Ask Gemini for a native Android Kotlin or Java app. It sends source files to the cloud builder; APKs appear in Builds.',
  },
];

export default function GeminiScreen() {
  const colors = useColors();
  const queryClient = useQueryClient();
  const {
    token,
    serverUrl,
    loading: tokenLoading,
    storageError,
    setToken,
    setServerUrl,
  } = useMcpSessionToken();
  const [copied, setCopied] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [serverSaving, setServerSaving] = useState(false);
  const createSession = useCreateMcpSession();
  const deleteSession = useDeleteMcpSession();
  const sessionQuery = useGetMcpSession({
    query: {
      queryKey: getGetMcpSessionQueryKey(),
      enabled: Boolean(token),
      retry: false,
    },
  });

  const endpoint = sessionQuery.data?.endpoint;
  const connected = Boolean(token && endpoint?.startsWith('https://'));

  async function saveServerAddress(value: string) {
    setServerSaving(true);
    setServerMessage(null);
    try {
      await setServerUrl(value);
      queryClient.clear();
      setServerMessage('Server address saved. Create a new Gemini connection on this server.');
    } catch (error) {
      setServerMessage(
        error instanceof Error ? error.message : 'Could not save the server address.',
      );
    } finally {
      setServerSaving(false);
    }
  }

  async function connectGemini() {
    setActionMessage(null);
    try {
      const created = await createSession.mutateAsync();
      await setToken(created.token);
      await queryClient.invalidateQueries();
      setActionMessage('Secure HTTPS connection created. Copy the address into Gemini MCP.');
    } catch (error) {
      setActionMessage(
        error instanceof Error ? error.message : 'Could not create the connection. Check that the API server is running.',
      );
    }
  }

  async function copyEndpoint() {
    if (!endpoint || !endpoint.startsWith('https://')) {
      setActionMessage('The server did not return an HTTPS address. Do not add an HTTP address to Gemini.');
      return;
    }
    await Clipboard.setStringAsync(endpoint);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopied(true);
    setActionMessage('HTTPS address copied. Keep it private: it contains your connection token.');
    setTimeout(() => setCopied(false), 2400);
  }

  async function disconnect() {
    if (Platform.OS === 'web') {
      const confirmed = window.confirm('Revoke this Gemini connection? Gemini will no longer be able to submit builds.');
      if (!confirmed) return;
      await revokeConnection();
      return;
    }
    Alert.alert(
      'Revoke Gemini connection?',
      'Gemini will no longer be able to submit builds using this address.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Revoke', style: 'destructive', onPress: () => void revokeConnection() },
      ],
    );
  }

  async function revokeConnection() {
    try {
      await deleteSession.mutateAsync();
      await setToken(null);
      await queryClient.clear();
      setActionMessage('Connection revoked. Create a new one to reconnect Gemini.');
    } catch (error) {
      setActionMessage(
        error instanceof Error ? error.message : 'Could not revoke the server connection. Keep the endpoint private.',
      );
    }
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
            The phone is the control panel. Gemini connects over HTTPS to your
            configured server, which receives source files and builds the APK.
          </Text>
        </View>

        <ServerAddressCard
          key={serverUrl}
          serverUrl={serverUrl}
          disabled={Boolean(token) || tokenLoading}
          saving={serverSaving}
          message={serverMessage}
          onSave={saveServerAddress}
        />

        <View
          style={[
            styles.statusCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.statusTop}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: connected ? colors.primary : colors.mutedForeground },
              ]}
            />
            <Text style={[styles.statusTitle, { color: colors.foreground }]}>
              {tokenLoading
                ? 'Checking saved connection'
                : connected
                  ? 'Secure HTTPS connection ready'
                  : token
                    ? 'Connection needs attention'
                    : 'Gemini is not connected yet'}
            </Text>
          </View>
          <Text style={[styles.statusDetail, { color: colors.mutedForeground }]}>
            {connected
              ? 'Paste this exact URL into Gemini’s remote MCP server settings.'
              : 'Create a private connection after setting the public HTTPS server you want Gemini to use.'}
          </Text>
          <View style={[styles.endpointBox, { backgroundColor: colors.muted }]}>
            <Text
              selectable
              style={[styles.endpointText, { color: colors.foreground }]}
            >
              {endpoint ?? (token ? 'Checking secure HTTPS address…' : 'Create a connection to get your HTTPS address')}
            </Text>
            {connected ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy HTTPS MCP address"
                testID="copy-endpoint"
                onPress={copyEndpoint}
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
            ) : null}
          </View>
          {tokenLoading || (token && sessionQuery.isLoading) ? (
            <ActivityIndicator color={colors.primary} />
          ) : connected ? (
            <Pressable
              accessibilityRole="button"
              testID="revoke-mcp-connection"
              onPress={disconnect}
              disabled={deleteSession.isPending}
              style={({ pressed }) => [
                styles.actionButton,
                { borderColor: colors.border },
                pressed && styles.pressed,
              ]}
            >
              {deleteSession.isPending ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Text style={[styles.actionButtonText, { color: colors.foreground }]}>
                  Revoke connection
                </Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              testID="create-mcp-connection"
              onPress={connectGemini}
              disabled={createSession.isPending || tokenLoading}
              style={({ pressed }) => [
                styles.actionButton,
                { backgroundColor: colors.primary },
                pressed && styles.pressed,
              ]}
            >
              {createSession.isPending ? (
                <ActivityIndicator color={colors.primaryForeground} />
              ) : (
                <Text style={[styles.actionButtonText, { color: colors.primaryForeground }]}>
                  {token ? 'Create a new connection' : 'Create secure HTTPS connection'}
                </Text>
              )}
            </Pressable>
          )}
          {storageError || actionMessage || sessionQuery.isError ? (
            <Text
              style={[
                styles.copiedMessage,
                {
                  color: storageError || sessionQuery.isError
                    ? colors.destructive
                    : colors.primary,
                },
              ]}
            >
              {storageError ??
                actionMessage ??
                'The saved connection token was rejected. Create a new connection.'}
            </Text>
          ) : null}
        </View>

        <View style={styles.stepsHeading}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            How connection works
          </Text>
          <Text style={[styles.sectionSubtitle, { color: colors.mutedForeground }]}>
            Kotlin and Java Android apps are supported first. Flutter and Expo projects are not supported yet.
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
            The URL contains a private access token. Anyone who gets it can submit builds, so share it only with Gemini.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function ServerAddressCard({
  serverUrl,
  disabled,
  saving,
  message,
  onSave,
}: {
  serverUrl: string;
  disabled: boolean;
  saving: boolean;
  message: string | null;
  onSave: (value: string) => Promise<void>;
}) {
  const colors = useColors();
  const [draft, setDraft] = useState(serverUrl);

  return (
    <View style={[styles.serverCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.serverHeading}>
        <MaterialCommunityIcons name="server-network" size={21} color={colors.primary} />
        <Text style={[styles.serverTitle, { color: colors.foreground }]}>Build server</Text>
      </View>
      <Text style={[styles.serverHelp, { color: colors.mutedForeground }]}>
        Enter the public HTTPS origin. The app adds /api automatically. Example: https://builder.example.com
      </Text>
      <TextInput
        accessibilityLabel="Build server HTTPS address"
        testID="build-server-url"
        value={draft}
        onChangeText={setDraft}
        editable={!disabled && !saving}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder="https://builder.example.com"
        placeholderTextColor={colors.mutedForeground}
        selectTextOnFocus
        style={[
          styles.serverInput,
          {
            color: colors.foreground,
            backgroundColor: colors.muted,
            borderColor: colors.border,
          },
          disabled && styles.serverInputDisabled,
        ]}
      />
      {disabled ? (
        <Text style={[styles.serverHelp, { color: colors.mutedForeground }]}>
          Revoke the current Gemini connection before switching servers.
        </Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          testID="save-build-server"
          onPress={() => void onSave(draft)}
          disabled={saving || !draft.trim()}
          style={({ pressed }) => [
            styles.serverSaveButton,
            { backgroundColor: colors.secondary },
            (pressed || saving) && styles.pressed,
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text style={[styles.serverSaveText, { color: colors.primary }]}>
              Save server address
            </Text>
          )}
        </Pressable>
      )}
      {message ? (
        <Text style={[styles.serverMessage, { color: colors.primary }]}>{message}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { paddingHorizontal: 22, paddingBottom: 28, gap: 23 },
  webContent: { paddingTop: 67, paddingBottom: 34, maxWidth: 600, width: '100%', alignSelf: 'center' },
  header: { paddingTop: 10, gap: 9 },
  serverCard: { borderWidth: 1, borderRadius: 22, padding: 16, gap: 10 },
  serverHeading: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  serverTitle: { fontSize: 14, fontWeight: '700' },
  serverHelp: { fontSize: 12, lineHeight: 18 },
  serverInput: { minHeight: 46, borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, fontSize: 13 },
  serverInputDisabled: { opacity: 0.6 },
  serverSaveButton: { minHeight: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  serverSaveText: { fontSize: 13, fontWeight: '700' },
  serverMessage: { fontSize: 12, fontWeight: '600' },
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
  actionButton: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 15, alignItems: 'center', justifyContent: 'center' },
  actionButtonText: { fontSize: 13, fontWeight: '700' },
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
