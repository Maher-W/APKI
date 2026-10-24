import React, { useEffect, useState } from 'react';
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
  getGetMcpConnectionsQueryKey,
  getGetMcpSessionQueryKey,
  useCreateMcpSession,
  useCreatePairingCode,
  useDeleteMcpConnection,
  useDeleteMcpSession,
  useGetMcpConnections,
  useGetMcpSession,
  type PairingCode,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { normalizeApiBaseUrl, useMcpSessionToken } from '@/contexts/McpSessionContext';

const steps = [
  {
    title: 'Open Gemini on the web',
    detail:
      'On a computer (or your phone browser), open gemini.google.com → Settings → Connected apps → Add a custom app. Custom apps can only be added on the web; they then work in the Gemini phone app too.',
  },
  {
    title: 'Paste the MCP URL',
    detail: 'Paste the MCP URL shown above and continue. Gemini opens an APK Builder sign-in page.',
  },
  {
    title: 'Enter the pairing code',
    detail: 'Tap Get pairing code here and type the code into that page. The code works once and expires after 10 minutes.',
  },
  {
    title: 'Ask Gemini for an app',
    detail:
      'For example: "Using APK Builder, make me an Android app that tracks my water intake." Finished APKs appear in Builds, ready to install.',
  },
];

function errorText(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  if (/fetch failed|network request failed|UnknownHost|timed? ?out/i.test(error.message)) {
    return 'The server could not be reached. Check your internet connection and that the server is running.';
  }
  return error.message;
}

async function copy(value: string) {
  await Clipboard.setStringAsync(value);
  await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
}

function confirm(title: string, message: string, action: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onConfirm },
  ]);
}

export default function GeminiScreen() {
  const colors = useColors();
  const queryClient = useQueryClient();
  const { token, serverUrl, serverKey, loading: tokenLoading, storageError, setToken } = useMcpSessionToken();
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const createSession = useCreateMcpSession();
  const deleteSession = useDeleteMcpSession();
  const createPairing = useCreatePairingCode();
  const deleteConnection = useDeleteMcpConnection();
  const sessionQuery = useGetMcpSession({
    query: { queryKey: getGetMcpSessionQueryKey(), enabled: Boolean(token), retry: false },
  });
  const connectionsQuery = useGetMcpConnections({
    query: {
      queryKey: getGetMcpConnectionsQueryKey(),
      enabled: Boolean(token) && sessionQuery.isSuccess,
      refetchInterval: pairing ? 4_000 : 20_000,
    },
  });

  const session = sessionQuery.data;
  const connected = Boolean(token && session?.mcpUrl.startsWith('https://'));
  const connections = connectionsQuery.data ?? [];

  async function markCopied(label: string, value: string) {
    await copy(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 2400);
  }

  async function connectPhone() {
    setActionMessage(null);
    try {
      const created = await createSession.mutateAsync({ data: { serverKey } });
      await setToken(created.token);
      await queryClient.invalidateQueries();
      setActionMessage('Phone connected. Now add the MCP URL in Gemini.');
    } catch (error) {
      setActionMessage(errorText(error, 'Could not connect. Check the server address and access key.'));
    }
  }

  async function getPairingCode() {
    setActionMessage(null);
    try {
      setPairing(await createPairing.mutateAsync());
    } catch (error) {
      setActionMessage(errorText(error, 'Could not create a pairing code.'));
    }
  }

  function revokeConnection() {
    confirm(
      'Disconnect this phone?',
      'All AI apps connected through this phone lose access, and its build history is deleted from the server.',
      'Disconnect',
      async () => {
        try {
          await deleteSession.mutateAsync();
        } catch {
          // The token may already be invalid on the server; forget it locally either way.
        }
        await setToken(null);
        setPairing(null);
        queryClient.clear();
        setActionMessage('Phone disconnected. Connect again to use the builder.');
      },
    );
  }

  function removeConnection(id: string, name: string) {
    confirm(`Disconnect ${name}?`, 'It will no longer be able to build apps on your server.', 'Disconnect', async () => {
      try {
        await deleteConnection.mutateAsync({ connectionId: id });
        await connectionsQuery.refetch();
      } catch (error) {
        setActionMessage(errorText(error, 'Could not disconnect the app.'));
      }
    });
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={[styles.content, Platform.OS === 'web' && styles.webContent]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <View style={[styles.heroIcon, { backgroundColor: colors.secondary }]}>
            <MaterialCommunityIcons name="connection" size={28} color={colors.primary} />
          </View>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>GEMINI CONNECTION</Text>
          <Text style={[styles.title, { color: colors.foreground }]}>Link Gemini to your build server.</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            Gemini sends app source code to your server over HTTPS. The server builds the APK, and this phone installs it.
          </Text>
        </View>

        <ServerCard key={`${serverUrl}|${serverKey}`} disabled={Boolean(token) || tokenLoading} />

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.rowCenter}>
            <View
              style={[styles.statusDot, { backgroundColor: connected ? colors.primary : colors.mutedForeground }]}
            />
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>
              {tokenLoading
                ? 'Checking saved connection'
                : connected
                  ? 'Phone connected to the server'
                  : token
                    ? 'Connection needs attention'
                    : 'Phone not connected yet'}
            </Text>
          </View>

          {tokenLoading || (token && sessionQuery.isLoading) ? (
            <ActivityIndicator color={colors.primary} />
          ) : !connected ? (
            <>
              <Text style={[styles.help, { color: colors.mutedForeground }]}>
                {token
                  ? 'The server rejected the saved connection. Disconnect, then connect again.'
                  : 'Save the server address and access key above, then connect this phone.'}
              </Text>
              {token ? (
                <ActionButton label="Disconnect" onPress={revokeConnection} busy={deleteSession.isPending} />
              ) : (
                <ActionButton
                  label="Connect this phone"
                  primary
                  testID="create-mcp-connection"
                  onPress={connectPhone}
                  busy={createSession.isPending}
                  disabled={!serverUrl}
                />
              )}
            </>
          ) : (
            <>
              <Text style={[styles.label, { color: colors.mutedForeground }]}>MCP URL FOR GEMINI</Text>
              <CopyBox
                value={session!.mcpUrl}
                copied={copied === 'url'}
                onCopy={() => void markCopied('url', session!.mcpUrl)}
                testID="copy-endpoint"
              />

              {pairing ? (
                <PairingCodeView pairing={pairing} copied={copied === 'code'} onCopy={() => void markCopied('code', pairing.code)} onExpired={() => setPairing(null)} />
              ) : null}
              <ActionButton
                label={pairing ? 'Get a new pairing code' : 'Get pairing code'}
                primary={!pairing}
                testID="get-pairing-code"
                onPress={getPairingCode}
                busy={createPairing.isPending}
              />

              <Text style={[styles.label, { color: colors.mutedForeground }]}>CONNECTED AI APPS</Text>
              {connections.length === 0 ? (
                <Text style={[styles.help, { color: colors.mutedForeground }]}>
                  None yet. After you enter the pairing code in Gemini, it appears here.
                </Text>
              ) : (
                connections.map((connection) => (
                  <View key={connection.id} style={[styles.connectionRow, { borderColor: colors.border }]}>
                    <MaterialCommunityIcons name="check-decagram" size={20} color={colors.primary} />
                    <View style={styles.flex}>
                      <Text style={[styles.connectionName, { color: colors.foreground }]}>{connection.clientName}</Text>
                      <Text style={[styles.help, { color: colors.mutedForeground }]}>
                        Last used {new Date(connection.lastUsedAt).toLocaleString()}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Disconnect ${connection.clientName}`}
                      onPress={() => removeConnection(connection.id, connection.clientName)}
                      hitSlop={10}
                    >
                      <MaterialCommunityIcons name="close-circle-outline" size={22} color={colors.mutedForeground} />
                    </Pressable>
                  </View>
                ))
              )}

              <Pressable accessibilityRole="button" onPress={() => setShowAdvanced((value) => !value)}>
                <Text style={[styles.link, { color: colors.primary }]}>
                  {showAdvanced ? 'Hide advanced options' : 'Advanced: URL for apps without sign-in'}
                </Text>
              </Pressable>
              {showAdvanced ? (
                <>
                  <Text style={[styles.help, { color: colors.mutedForeground }]}>
                    For MCP clients that cannot sign in (for example Gemini CLI). This URL contains your private token: anyone who has it can build on your server.
                  </Text>
                  <CopyBox
                    value={session!.endpoint}
                    copied={copied === 'legacy'}
                    onCopy={() => void markCopied('legacy', session!.endpoint)}
                  />
                </>
              ) : null}

              <ActionButton label="Disconnect this phone" testID="revoke-mcp-connection" onPress={revokeConnection} busy={deleteSession.isPending} />
            </>
          )}

          {storageError || actionMessage ? (
            <Text style={[styles.message, { color: storageError ? colors.destructive : colors.primary }]}>
              {storageError ?? actionMessage}
            </Text>
          ) : null}
        </View>

        <View style={styles.stepsHeading}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Add the server in Gemini</Text>
          <Text style={[styles.help, { color: colors.mutedForeground }]}>
            Gemini custom apps need a personal Google account, Keep Activity turned on, and availability in your country. Claude and ChatGPT can use the same MCP URL.
          </Text>
        </View>

        <View>
          {steps.map((step, index) => (
            <View key={step.title} style={styles.stepRow}>
              <View style={styles.stepTrack}>
                <View style={[styles.stepBadge, { backgroundColor: colors.secondary, borderColor: colors.border }]}>
                  <Text style={[styles.stepNumber, { color: colors.primary }]}>{index + 1}</Text>
                </View>
                {index < steps.length - 1 ? <View style={[styles.connector, { backgroundColor: colors.border }]} /> : null}
              </View>
              <View style={[styles.stepContent, index < steps.length - 1 && styles.stepContentSpaced]}>
                <Text style={[styles.stepTitle, { color: colors.foreground }]}>{step.title}</Text>
                <Text style={[styles.help, { color: colors.mutedForeground }]}>{step.detail}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function ServerCard({ disabled }: { disabled: boolean }) {
  const colors = useColors();
  const queryClient = useQueryClient();
  const { serverUrl, serverKey, setServer } = useMcpSessionToken();
  const [urlDraft, setUrlDraft] = useState(serverUrl);
  const [keyDraft, setKeyDraft] = useState(serverKey);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const origin = normalizeApiBaseUrl(urlDraft);
      let response: Response;
      try {
        response = await fetch(`${origin}/api/server-info`);
      } catch {
        throw new Error(
          `Could not reach ${origin}. Check the address, that the server is running, and that the domain points to it.`,
        );
      }
      const info = response.ok
        ? ((await response.json().catch(() => null)) as { name?: string; version?: string; requiresServerKey?: boolean } | null)
        : null;
      if (!info || info.name !== 'Gemini APK Builder') {
        throw new Error(`No APK Builder server answered at ${origin} (HTTP ${response.status}).`);
      }
      if (info.requiresServerKey && !keyDraft.trim()) {
        throw new Error('This server needs its access key. Enter the key from the server setup.');
      }
      await setServer(origin, keyDraft);
      queryClient.clear();
      setMessage({ text: `Server found (version ${info.version}). Now connect this phone.`, ok: true });
    } catch (error) {
      setMessage({ text: errorText(error, 'Could not check the server.'), ok: false });
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.rowCenter}>
        <MaterialCommunityIcons name="server-network" size={21} color={colors.primary} />
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>Build server</Text>
      </View>
      <Text style={[styles.help, { color: colors.mutedForeground }]}>
        The public HTTPS address of your server, for example https://gemini.example.com, and the access key shown when the server was installed.
      </Text>
      <TextInput
        accessibilityLabel="Build server HTTPS address"
        testID="build-server-url"
        value={urlDraft}
        onChangeText={setUrlDraft}
        editable={!disabled && !saving}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder="https://gemini.example.com"
        placeholderTextColor={colors.mutedForeground}
        style={[styles.input, { color: colors.foreground, backgroundColor: colors.muted, borderColor: colors.border }, disabled && styles.disabled]}
      />
      <TextInput
        accessibilityLabel="Server access key"
        testID="build-server-key"
        value={keyDraft}
        onChangeText={setKeyDraft}
        editable={!disabled && !saving}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        placeholder="Server access key"
        placeholderTextColor={colors.mutedForeground}
        style={[styles.input, { color: colors.foreground, backgroundColor: colors.muted, borderColor: colors.border }, disabled && styles.disabled]}
      />
      {disabled ? (
        <Text style={[styles.help, { color: colors.mutedForeground }]}>Disconnect this phone before changing servers.</Text>
      ) : (
        <ActionButton label="Save and check server" testID="save-build-server" onPress={save} busy={saving} disabled={!urlDraft.trim()} />
      )}
      {message ? (
        <Text style={[styles.message, { color: message.ok ? colors.primary : colors.destructive }]}>{message.text}</Text>
      ) : null}
    </View>
  );
}

function PairingCodeView({
  pairing,
  copied,
  onCopy,
  onExpired,
}: {
  pairing: PairingCode;
  copied: boolean;
  onCopy: () => void;
  onExpired: () => void;
}) {
  const colors = useColors();
  const expiresAt = new Date(pairing.expiresAt).getTime();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.max(0, Math.round((expiresAt - now) / 1000));
  useEffect(() => {
    if (remaining === 0) onExpired();
  }, [remaining, onExpired]);

  return (
    <View style={[styles.pairingBox, { backgroundColor: colors.secondary }]}>
      <Text style={[styles.label, { color: colors.mutedForeground }]}>PAIRING CODE</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Copy pairing code" onPress={onCopy} style={styles.rowCenter}>
        <Text selectable style={[styles.pairingCode, { color: colors.foreground }]}>{pairing.code}</Text>
        <MaterialCommunityIcons name={copied ? 'check' : 'content-copy'} size={20} color={colors.primary} />
      </Pressable>
      <Text style={[styles.help, { color: colors.mutedForeground }]}>
        Expires in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}. Enter it on the APK Builder page that Gemini opens.
      </Text>
    </View>
  );
}

function CopyBox({ value, copied, onCopy, testID }: { value: string; copied: boolean; onCopy: () => void; testID?: string }) {
  const colors = useColors();
  return (
    <View style={[styles.copyBox, { backgroundColor: colors.muted }]}>
      <Text selectable style={[styles.copyText, { color: colors.foreground }]}>{value}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Copy"
        testID={testID}
        onPress={onCopy}
        style={({ pressed }) => [styles.copyButton, { backgroundColor: colors.card }, pressed && styles.pressed]}
      >
        <MaterialCommunityIcons name={copied ? 'check' : 'content-copy'} size={18} color={colors.primary} />
      </Pressable>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  busy,
  disabled,
  primary,
  testID,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  primary?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      testID={testID}
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [
        styles.actionButton,
        primary ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.border },
        (pressed || disabled) && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? colors.primaryForeground : colors.primary} />
      ) : (
        <Text style={[styles.actionButtonText, { color: primary ? colors.primaryForeground : colors.foreground }]}>{label}</Text>
      )}
    </Pressable>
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
  card: { borderWidth: 1, borderRadius: 22, padding: 16, gap: 11 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  flex: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700' },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  help: { fontSize: 12, lineHeight: 18 },
  label: { fontSize: 11, fontWeight: '800', letterSpacing: 0.9, marginTop: 4 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, fontSize: 13 },
  disabled: { opacity: 0.6 },
  message: { fontSize: 12, fontWeight: '600' },
  link: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  copyBox: { minHeight: 50, borderRadius: 15, paddingLeft: 13, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 8 },
  copyText: { flex: 1, fontSize: 12, fontFamily: 'monospace', paddingVertical: 8 },
  copyButton: { height: 38, width: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pairingBox: { borderRadius: 16, padding: 14, gap: 6 },
  pairingCode: { fontSize: 30, fontWeight: '800', letterSpacing: 4, fontFamily: 'monospace' },
  connectionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 10 },
  connectionName: { fontSize: 13, fontWeight: '700' },
  actionButton: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 15, alignItems: 'center', justifyContent: 'center' },
  actionButtonText: { fontSize: 13, fontWeight: '700' },
  stepsHeading: { gap: 5, marginTop: 2 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  stepRow: { flexDirection: 'row', gap: 13 },
  stepTrack: { alignItems: 'center', width: 30 },
  stepBadge: { width: 28, height: 28, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepNumber: { fontSize: 12, fontWeight: '800' },
  connector: { width: 1, flex: 1, minHeight: 26, marginVertical: 4 },
  stepContent: { flex: 1, gap: 5, paddingTop: 2 },
  stepContentSpaced: { paddingBottom: 24 },
  stepTitle: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
