import React, { useEffect, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Button,
  HelperText,
  IconButton,
  List,
  ProgressBar,
  Snackbar,
  Text,
  TextInput,
} from 'react-native-paper';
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
import { Screen, SectionTitle } from '@/components/Screen';
import { StatusPill } from '@/components/StatusPill';
import { useAppTheme } from '@/constants/theme';
import { normalizeApiBaseUrl, useMcpSessionToken } from '@/contexts/McpSessionContext';
import { hostOf, timeAgo } from '@/lib/format';

const PAIRING_SECONDS = 10 * 60;

function errorText(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  if (/fetch failed|network request failed|UnknownHost|timed? ?out/i.test(error.message)) {
    return 'The server could not be reached. Check your internet connection and that the server is running.';
  }
  return error.message;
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

export default function ConnectScreen() {
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();
  const { token, serverUrl, serverKey, loading: tokenLoading, storageError, setToken } = useMcpSessionToken();
  const [snack, setSnack] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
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
  const connected = Boolean(token && session?.mcpUrl);
  const connections = connectionsQuery.data ?? [];

  async function copy(value: string, label: string) {
    await Clipboard.setStringAsync(value);
    if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setSnack(`${label} copied`);
  }

  async function connectPhone() {
    try {
      const created = await createSession.mutateAsync({ data: { serverKey } });
      await setToken(created.token);
      await queryClient.invalidateQueries();
      setSnack('Phone connected');
    } catch (error) {
      setSnack(errorText(error, 'Could not connect. Check the server address and access key.'));
    }
  }

  async function getPairingCode() {
    try {
      setPairing(await createPairing.mutateAsync());
    } catch (error) {
      setSnack(errorText(error, 'Could not create a pairing code.'));
    }
  }

  function disconnectPhone() {
    confirm(
      'Disconnect this phone?',
      'All AI apps connected through this phone lose access, and its build history is deleted from the server.',
      'Disconnect',
      async () => {
        try {
          await deleteSession.mutateAsync();
        } catch {
          // The server may already have forgotten this phone; forget it locally either way.
        }
        await setToken(null);
        setPairing(null);
        queryClient.clear();
        setSnack('Phone disconnected');
      },
    );
  }

  function removeConnection(id: string, name: string) {
    confirm(`Disconnect ${name}?`, 'It will no longer be able to build apps on your server.', 'Disconnect', async () => {
      try {
        await deleteConnection.mutateAsync({ connectionId: id });
        await connectionsQuery.refetch();
        setSnack(`${name} disconnected`);
      } catch (error) {
        setSnack(errorText(error, 'Could not disconnect the app.'));
      }
    });
  }

  return (
    <>
      <Screen title="Connect" subtitle="Link this phone and Gemini to your build server.">
        <ServerStep key={`${serverUrl}|${serverKey}`} locked={Boolean(token) || tokenLoading} done={Boolean(serverUrl)} />

        <StepCard
          number={2}
          title="This phone"
          done={connected}
          status={tokenLoading ? undefined : connected ? <StatusPill label="Connected" tone="success" /> : token ? <StatusPill label="Needs attention" tone="error" /> : undefined}
        >
          {token && sessionQuery.isLoading ? (
            <ProgressBar indeterminate color={colors.primary} style={styles.bar} />
          ) : connected ? (
            <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
              Connected to {hostOf(session!.mcpUrl)}. Builds Gemini makes for you appear in Builds.
            </Text>
          ) : token ? (
            <>
              <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
                The server no longer recognizes this phone. Disconnect, then connect again.
              </Text>
              <Button mode="contained-tonal" onPress={disconnectPhone} loading={deleteSession.isPending}>
                Disconnect
              </Button>
            </>
          ) : (
            <>
              <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
                Creates a private connection between this phone and your server.
              </Text>
              <Button
                mode="contained"
                icon="cellphone-link"
                onPress={connectPhone}
                loading={createSession.isPending}
                disabled={!serverUrl || createSession.isPending}
                testID="create-mcp-connection"
              >
                Connect this phone
              </Button>
            </>
          )}
        </StepCard>

        <StepCard number={3} title="Add to Gemini" done={connections.length > 0} disabled={!connected}>
          {!connected ? (
            <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
              Available after this phone is connected.
            </Text>
          ) : (
            <>
              <TextInput
                mode="outlined"
                label="MCP URL"
                value={session!.mcpUrl}
                editable={false}
                outlineStyle={styles.outline}
                right={<TextInput.Icon icon="content-copy" onPress={() => void copy(session!.mcpUrl, 'MCP URL')} accessibilityLabel="Copy MCP URL" testID="copy-endpoint" />}
              />
              <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
                On gemini.google.com open Settings → Connected apps → Add a custom app, paste this URL, then enter the pairing code below when asked.
              </Text>
              <Button mode="outlined" icon="open-in-new" onPress={() => void Linking.openURL('https://gemini.google.com/')}>
                Open Gemini
              </Button>

              {pairing ? (
                <PairingCodeView pairing={pairing} onCopy={() => void copy(pairing.code, 'Pairing code')} onExpired={() => setPairing(null)} />
              ) : null}
              <Button
                mode={pairing ? 'contained-tonal' : 'contained'}
                icon="key-variant"
                onPress={getPairingCode}
                loading={createPairing.isPending}
                testID="get-pairing-code"
              >
                {pairing ? 'New pairing code' : 'Get pairing code'}
              </Button>
            </>
          )}
        </StepCard>

        {connected ? (
          <>
            <SectionTitle title="Connected AI apps" />
            <View style={[styles.card, { backgroundColor: colors.surfaceContainerLow }]}>
              {connections.length === 0 ? (
                <List.Item
                  title="No AI apps yet"
                  description="After you enter the pairing code in Gemini, it appears here."
                  left={(props) => <List.Icon {...props} icon="robot-outline" />}
                  descriptionNumberOfLines={3}
                />
              ) : (
                connections.map((connection) => (
                  <List.Item
                    key={connection.id}
                    title={connection.clientName}
                    description={`Last used ${timeAgo(connection.lastUsedAt)}`}
                    left={() => (
                      <Avatar.Icon size={40} icon="robot-happy-outline" color={colors.onSuccessContainer} style={[styles.listAvatar, { backgroundColor: colors.successContainer }]} />
                    )}
                    right={() => (
                      <IconButton
                        icon="close"
                        accessibilityLabel={`Disconnect ${connection.clientName}`}
                        onPress={() => removeConnection(connection.id, connection.clientName)}
                      />
                    )}
                  />
                ))
              )}
            </View>

            <View style={[styles.card, { backgroundColor: colors.surfaceContainerLow }]}>
              <List.Accordion
                title="Advanced"
                description="URL for MCP apps without sign-in"
                left={(props) => <List.Icon {...props} icon="tune-variant" />}
                style={styles.accordion}
              >
                <View style={styles.advanced}>
                  <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
                    For clients that cannot sign in, such as Gemini CLI. This URL contains your private token: anyone who has it can build on your server.
                  </Text>
                  <TextInput
                    mode="outlined"
                    label="Token URL"
                    value={session!.endpoint}
                    editable={false}
                    outlineStyle={styles.outline}
                    right={<TextInput.Icon icon="content-copy" onPress={() => void copy(session!.endpoint, 'Token URL')} accessibilityLabel="Copy token URL" />}
                  />
                </View>
              </List.Accordion>
            </View>
          </>
        ) : null}

        <View style={[styles.info, { backgroundColor: colors.secondaryContainer }]}>
          <Avatar.Icon size={32} icon="information-outline" color={colors.onSecondaryContainer} style={styles.transparent} />
          <Text variant="bodySmall" style={[styles.flex, { color: colors.onSecondaryContainer }]}>
            Gemini custom apps need a personal Google account with Keep Activity on, in a supported country. Claude and ChatGPT can use the same MCP URL.
          </Text>
        </View>

        {storageError ? (
          <HelperText type="error" visible>
            {storageError}
          </HelperText>
        ) : null}

        {token ? (
          <Button mode="text" textColor={colors.error} icon="link-variant-off" onPress={disconnectPhone} testID="revoke-mcp-connection">
            Disconnect this phone
          </Button>
        ) : null}
      </Screen>
      <Snackbar visible={Boolean(snack)} onDismiss={() => setSnack(null)} duration={3500} style={styles.snackbar}>
        {snack ?? ''}
      </Snackbar>
    </>
  );
}

function StepCard({
  number,
  title,
  done,
  disabled,
  status,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  disabled?: boolean;
  status?: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.card, styles.step, { backgroundColor: colors.surfaceContainerLow }, disabled && styles.dimmed]}>
      <View style={styles.stepHeader}>
        <View style={[styles.stepBadge, { backgroundColor: done ? colors.primary : colors.secondaryContainer }]}>
          {done ? (
            <Avatar.Icon size={32} icon="check" color={colors.onPrimary} style={styles.transparent} />
          ) : (
            <Text variant="labelLarge" style={[styles.stepNumber, { color: colors.onSecondaryContainer }]}>
              {number}
            </Text>
          )}
        </View>
        <Text variant="titleMedium" style={[styles.flex, styles.stepTitle]}>
          {title}
        </Text>
        {status}
      </View>
      {children}
    </View>
  );
}

function ServerStep({ locked, done }: { locked: boolean; done: boolean }) {
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();
  const { serverUrl, serverKey, setServer } = useMcpSessionToken();
  const [urlDraft, setUrlDraft] = useState(serverUrl);
  const [keyDraft, setKeyDraft] = useState(serverKey);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);

  async function save() {
    setSaving(true);
    setResult(null);
    try {
      const origin = normalizeApiBaseUrl(urlDraft);
      let response: Response;
      try {
        response = await fetch(`${origin}/api/server-info`);
      } catch {
        throw new Error(`Could not reach ${origin}. Check the address, that the server is running, and that the domain points to it.`);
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
      setResult({ text: `Server found (version ${info.version}). Now connect this phone.`, ok: true });
    } catch (error) {
      setResult({ text: errorText(error, 'Could not check the server.'), ok: false });
    } finally {
      setSaving(false);
    }
  }

  return (
    <StepCard number={1} title="Build server" done={done && locked}>
      <TextInput
        mode="outlined"
        label="Server address"
        placeholder="https://gemini.example.com"
        value={urlDraft}
        onChangeText={setUrlDraft}
        disabled={locked || saving}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        outlineStyle={styles.outline}
        left={<TextInput.Icon icon="web" />}
        accessibilityLabel="Build server HTTPS address"
        testID="build-server-url"
      />
      <TextInput
        mode="outlined"
        label="Access key"
        value={keyDraft}
        onChangeText={setKeyDraft}
        disabled={locked || saving}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={!showKey}
        outlineStyle={styles.outline}
        left={<TextInput.Icon icon="key-outline" />}
        right={<TextInput.Icon icon={showKey ? 'eye-off-outline' : 'eye-outline'} onPress={() => setShowKey((value) => !value)} accessibilityLabel={showKey ? 'Hide key' : 'Show key'} />}
        accessibilityLabel="Server access key"
        testID="build-server-key"
      />
      {locked ? (
        <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
          Disconnect this phone before changing servers.
        </Text>
      ) : (
        <Button mode="contained-tonal" icon="server-network" onPress={save} loading={saving} disabled={!urlDraft.trim() || saving} testID="save-build-server">
          Save and check server
        </Button>
      )}
      {result ? (
        <View style={[styles.result, { backgroundColor: result.ok ? colors.successContainer : colors.errorContainer }]}>
          <Avatar.Icon
            size={28}
            icon={result.ok ? 'check-circle-outline' : 'alert-circle-outline'}
            color={result.ok ? colors.onSuccessContainer : colors.onErrorContainer}
            style={styles.transparent}
          />
          <Text variant="bodySmall" style={[styles.flex, { color: result.ok ? colors.onSuccessContainer : colors.onErrorContainer }]}>
            {result.text}
          </Text>
        </View>
      ) : null}
    </StepCard>
  );
}

function PairingCodeView({ pairing, onCopy, onExpired }: { pairing: PairingCode; onCopy: () => void; onExpired: () => void }) {
  const { colors } = useAppTheme();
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
    <View style={[styles.pairing, { backgroundColor: colors.primaryContainer }]}>
      <Text variant="labelLarge" style={[styles.pairingLabel, { color: colors.onPrimaryContainer }]}>
        PAIRING CODE
      </Text>
      <View style={styles.pairingRow}>
        <Text selectable variant="displaySmall" style={styles.pairingCode}>
          {pairing.code}
        </Text>
        <IconButton icon="content-copy" iconColor="#FFFFFF" onPress={onCopy} accessibilityLabel="Copy pairing code" />
      </View>
      <ProgressBar progress={remaining / PAIRING_SECONDS} color="#FFFFFF" style={[styles.bar, { backgroundColor: colors.inversePrimary }]} />
      <Text variant="bodySmall" style={{ color: colors.onPrimaryContainer }}>
        Expires in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} · works once
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, overflow: 'hidden' },
  step: { padding: 20, gap: 14 },
  dimmed: { opacity: 0.6 },
  stepHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepBadge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  stepNumber: { fontWeight: '700' },
  stepTitle: { fontWeight: '600' },
  outline: { borderRadius: 16 },
  bar: { height: 6, borderRadius: 3 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16, paddingVertical: 8, paddingRight: 12, paddingLeft: 4 },
  pairing: { borderRadius: 24, padding: 18, gap: 8 },
  pairingLabel: { letterSpacing: 1.2, fontWeight: '700' },
  pairingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pairingCode: { color: '#FFFFFF', fontWeight: '700', letterSpacing: 3, fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }) },
  listAvatar: { marginLeft: 8, alignSelf: 'center' },
  accordion: { backgroundColor: 'transparent' },
  advanced: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  info: { borderRadius: 24, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  transparent: { backgroundColor: 'transparent' },
  flex: { flex: 1 },
  snackbar: { marginBottom: 96 },
});
