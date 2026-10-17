import { Platform } from "react-native";
import { getDownloadBuildApkUrl } from "@workspace/api-client-react";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";

const APK_MIME_TYPE = "application/vnd.android.package-archive";
const FLAG_GRANT_READ_URI_PERMISSION = 1;

export async function downloadAndOpenApk(buildId: string, token: string) {
  if (Platform.OS !== "android") {
    throw new Error("APK installation is available only on an Android phone.");
  }

  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!domain || !cacheDirectory) {
    throw new Error("The API address or device download folder is unavailable.");
  }

  const localUri = `${cacheDirectory}${buildId}.apk`;
  await FileSystem.deleteAsync(localUri, { idempotent: true });
  const download = await FileSystem.downloadAsync(
    `https://${domain}${getDownloadBuildApkUrl(buildId)}`,
    localUri,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (download.status < 200 || download.status >= 300) {
    await FileSystem.deleteAsync(download.uri, { idempotent: true });
    throw new Error(`APK download failed with HTTP ${download.status}.`);
  }

  const contentUri = await FileSystem.getContentUriAsync(download.uri);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: contentUri,
    type: APK_MIME_TYPE,
    flags: FLAG_GRANT_READ_URI_PERMISSION,
  });
}
