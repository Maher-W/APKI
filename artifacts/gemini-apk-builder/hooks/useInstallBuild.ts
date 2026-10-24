import { useState } from 'react';
import { useMcpSessionToken } from '@/contexts/McpSessionContext';
import { downloadAndOpenApk } from '@/lib/apk-installer';

/** Downloads a finished APK and opens Android's installer. */
export function useInstallBuild() {
  const { token, serverUrl } = useMcpSessionToken();
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function install(buildId: string) {
    if (!token) {
      setMessage('Connect this phone first.');
      return;
    }
    setInstallingId(buildId);
    setMessage(null);
    try {
      await downloadAndOpenApk(buildId, token, serverUrl);
      setMessage('Android’s installer is open. Confirm the installation there.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The APK could not be opened.');
    } finally {
      setInstallingId(null);
    }
  }

  return { install, installingId, message, clearMessage: () => setMessage(null) };
}
