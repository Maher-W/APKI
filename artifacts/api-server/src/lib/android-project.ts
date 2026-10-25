import type { BuildIcon, BuildSourceFile } from "@workspace/db";

export const FRAMEWORK_ID = "android-native-kotlin-java";
export const APPLICATION_ID_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const SOURCE_LIMIT_BYTES = 3 * 1024 * 1024;
const SOURCE_LIMIT_FILES = 80;

// Normal and runtime permissions an app may request. The builder writes the
// manifest itself, so submitted code cannot add services, receivers, or other
// components; it can only pick from this list.
const ALLOWED_PERMISSIONS = new Set([
  "INTERNET",
  "ACCESS_NETWORK_STATE",
  "ACCESS_WIFI_STATE",
  "VIBRATE",
  "WAKE_LOCK",
  "POST_NOTIFICATIONS",
  "CAMERA",
  "RECORD_AUDIO",
  "ACCESS_COARSE_LOCATION",
  "ACCESS_FINE_LOCATION",
  "READ_MEDIA_IMAGES",
  "READ_MEDIA_VIDEO",
  "READ_MEDIA_AUDIO",
  "READ_EXTERNAL_STORAGE",
  "BLUETOOTH_CONNECT",
  "BLUETOOTH_SCAN",
  "NFC",
  "USE_BIOMETRIC",
  "READ_CONTACTS",
]);
const DEFAULT_PERMISSIONS = ["INTERNET", "ACCESS_NETWORK_STATE"];

const RESOURCE_TYPES =
  "anim|animator|color|drawable|font|interpolator|layout|menu|mipmap|navigation|raw|transition|values|xml";
const RESOURCE_PATH = new RegExp(
  `^app/src/main/res/(${RESOURCE_TYPES})(-[A-Za-z0-9+-]+)?/([a-z0-9_.]+)$`,
);
const RESOURCE_EXTENSIONS = new Set(["xml", "png", "webp", "jpg", "jpeg", "gif", "ttf", "otf"]);
const RAW_EXTENSIONS = new Set([
  ...RESOURCE_EXTENSIONS,
  "json",
  "txt",
  "csv",
  "mp3",
  "ogg",
  "wav",
  "m4a",
  "mp4",
  "webm",
]);
// Resource files the builder supplies; a project may replace the icons but not the theme.
const PROTECTED_FILES = new Set([
  "app/src/main/res/values/generated_app_theme.xml",
  "app/src/main/res/values/generated_icon_colors.xml",
]);
const XML_NAMESPACES: Record<string, string> = {
  android: "http://schemas.android.com/apk/res/android",
  app: "http://schemas.android.com/apk/res-auto",
  tools: "http://schemas.android.com/tools",
  aapt: "http://schemas.android.com/aapt",
};

export type ValidatedProject = {
  name: string;
  applicationId: string;
  permissions: string[];
  icon: BuildIcon | null;
  files: BuildSourceFile[];
};

/**
 * Adds missing xmlns declarations (android:, app:, tools:, aapt:) to the root
 * element of a resource XML file, a common mistake in generated resources.
 */
export function repairResourceXml(content: string) {
  const rootStart = content.search(/<[A-Za-z_]/);
  if (rootStart < 0) return content;
  const nameEnd = content.slice(rootStart + 1).search(/[\s/>]/);
  if (nameEnd < 0) return content;
  const insertAt = rootStart + 1 + nameEnd;
  const missing = Object.entries(XML_NAMESPACES)
    .filter(([prefix]) => new RegExp(`[\\s"]${prefix}:[A-Za-z]`).test(content) && !content.includes(`xmlns:${prefix}=`))
    .map(([prefix, uri]) => ` xmlns:${prefix}="${uri}"`)
    .join("");
  return missing ? content.slice(0, insertAt) + missing + content.slice(insertAt) : content;
}

function parseIcon(value: unknown): { icon: BuildIcon | null; error?: string } {
  if (value === undefined || value === null) return { icon: null };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { icon: null, error: "icon must be an object such as {\"text\": \"Hi\", \"backgroundColor\": \"#3F51B5\"}." };
  }
  const input = value as Record<string, unknown>;
  const text = typeof input.text === "string"
    ? input.text.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim()
    : "";
  const imageUrl = typeof input.imageUrl === "string" ? input.imageUrl.trim() : "";
  if (imageUrl) {
    let url: URL | null = null;
    try {
      url = new URL(imageUrl);
    } catch {
      // reported below
    }
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || imageUrl.length > 2000) {
      return { icon: null, error: "icon.imageUrl must be a direct http(s) link to a PNG, JPEG, or GIF image." };
    }
  } else if (!text || [...text].length > 12) {
    return {
      icon: null,
      error: "icon needs text (1 to 12 characters, any language, for example \"Hello\" or \"مرحبا\") or imageUrl (a link to a PNG or JPEG image).",
    };
  }
  const fit = input.fit === undefined || input.fit === null || input.fit === "" ? "auto" : input.fit;
  if (fit !== "auto" && fit !== "cover" && fit !== "contain") {
    return { icon: null, error: "icon.fit must be auto, cover (fill the icon), or contain (show the whole image)." };
  }
  const color = (key: string, fallback: string) => {
    const raw = input[key];
    if (raw === undefined || raw === null || raw === "") return fallback;
    return typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.trim()) ? raw.trim().toUpperCase() : null;
  };
  const backgroundColor = color("backgroundColor", imageUrl ? "#FFFFFF" : "#3F51B5");
  const textColor = color("textColor", "#FFFFFF");
  if (!backgroundColor || !textColor) {
    return { icon: null, error: "icon colors must look like #RRGGBB, for example #3F51B5." };
  }
  return {
    icon: imageUrl
      ? { imageUrl, fit: fit === "auto" ? undefined : fit, backgroundColor, textColor }
      : { text, backgroundColor, textColor },
  };
}

export function cleanAppName(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} ._()+!-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .slice(0, 60)
    .trim();
}

function decodedBase64Length(content: string) {
  const compact = content.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) return null;
  const decoded = Buffer.from(compact, "base64");
  if (decoded.toString("base64").replace(/=+$/, "") !== compact.replace(/=+$/, "")) return null;
  return { compact, length: decoded.byteLength };
}

function isSafeRelativePath(filePath: string) {
  return (
    filePath.length <= 240 &&
    !filePath.startsWith("/") &&
    !filePath.includes("\\") &&
    !filePath.includes(":") &&
    !filePath
      .split("/")
      .some(
        (part) =>
          part === "." ||
          part === ".." ||
          part.length === 0 ||
          // Windows device names and trailing dots/spaces misbehave on Windows build hosts.
          /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(part) ||
          /[. ]$/.test(part),
      )
  );
}

function classifyPath(filePath: string, packagePath: string) {
  for (const root of ["java", "kotlin"]) {
    const prefix = `app/src/main/${root}/${packagePath}/`;
    if (filePath.startsWith(prefix)) {
      const rest = filePath.slice(prefix.length);
      return /^([A-Za-z_][A-Za-z0-9_]*\/)*[A-Za-z_][A-Za-z0-9_]*\.(kt|java)$/.test(rest)
        ? "source"
        : null;
    }
  }

  const resource = filePath.match(RESOURCE_PATH);
  if (resource) {
    if (PROTECTED_FILES.has(filePath)) return null;
    const [, type, , filename] = resource;
    const extension = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
    const allowed = type === "raw" ? RAW_EXTENSIONS : RESOURCE_EXTENSIONS;
    if (type === "values" && extension !== "xml") return null;
    return allowed.has(extension) ? "resource" : null;
  }

  if (/^app\/src\/main\/assets\/[A-Za-z0-9_.@/ -]+$/.test(filePath)) return "asset";
  return null;
}

function normalizePermissions(value: unknown): { permissions: string[]; error?: string } {
  if (value === undefined || value === null) return { permissions: DEFAULT_PERMISSIONS };
  if (!Array.isArray(value) || value.length > 20) {
    return { permissions: [], error: "permissions must be a list of Android permission names." };
  }
  const permissions = new Set<string>(DEFAULT_PERMISSIONS);
  for (const entry of value) {
    if (typeof entry !== "string") {
      return { permissions: [], error: "Each permission must be a string such as CAMERA." };
    }
    const name = entry.trim().replace(/^android\.permission\./, "").toUpperCase();
    if (!ALLOWED_PERMISSIONS.has(name)) {
      return {
        permissions: [],
        error: `Permission ${entry.slice(0, 80)} is not allowed. Allowed: ${[...ALLOWED_PERMISSIONS].join(", ")}.`,
      };
    }
    permissions.add(name);
  }
  return { permissions: [...permissions] };
}

export function validateProject(args: Record<string, unknown>):
  | { project: ValidatedProject; error?: undefined }
  | { error: string; project?: undefined } {
  const name = cleanAppName(args.name);
  if (!name) {
    return { error: "Provide an app name (letters in any language, numbers, spaces, . _ - ( ) + !)." };
  }
  const applicationId = typeof args.applicationId === "string" ? args.applicationId.trim() : "";
  if (!APPLICATION_ID_PATTERN.test(applicationId) || applicationId.length > 150) {
    return { error: "applicationId must be a lowercase Android package name, such as com.example.myapp." };
  }
  const javaKeywords = new Set(["package", "class", "import", "public", "private", "new", "int", "java", "kotlin", "object", "fun", "val", "var", "is", "in", "as", "interface", "default", "do", "if", "for", "return", "static", "void"]);
  if (applicationId.split(".").some((segment) => javaKeywords.has(segment))) {
    return { error: "applicationId segments cannot be Java or Kotlin keywords (for example com.example.myapp, not com.example.new)." };
  }

  const permissionResult = normalizePermissions(args.permissions);
  if (permissionResult.error) return { error: permissionResult.error };
  const iconResult = parseIcon(args.icon);
  if (iconResult.error) return { error: iconResult.error };

  const rawFiles = args.files;
  if (!Array.isArray(rawFiles) || rawFiles.length < 1 || rawFiles.length > SOURCE_LIMIT_FILES) {
    return { error: `Send between 1 and ${SOURCE_LIMIT_FILES} files.` };
  }

  const packagePath = applicationId.replaceAll(".", "/");
  const seenPaths = new Set<string>();
  const files: BuildSourceFile[] = [];
  let totalBytes = 0;

  for (const value of rawFiles) {
    if (!value || typeof value !== "object") {
      return { error: "Each file must be an object with path and content." };
    }
    const file = value as Record<string, unknown>;
    if (
      typeof file.path !== "string" ||
      typeof file.content !== "string" ||
      (file.encoding !== undefined && file.encoding !== "utf8" && file.encoding !== "base64")
    ) {
      return { error: "Each file needs a path, text content, and optional encoding utf8 or base64." };
    }

    const filePath = file.path.trim();
    const lowerPath = filePath.toLowerCase();
    if (!isSafeRelativePath(filePath) || seenPaths.has(lowerPath)) {
      return { error: `Invalid or duplicate path: ${filePath.slice(0, 120)}` };
    }
    if (/(^|\/)(androidmanifest\.xml|[^/]*\.gradle(\.kts)?|gradlew(\.bat)?|gradle\.properties|local\.properties)$/i.test(filePath)) {
      return {
        error: `${filePath.slice(0, 120)} is supplied by the builder. Do not send AndroidManifest.xml or Gradle files; use the permissions field for permissions.`,
      };
    }
    const kind = classifyPath(filePath, packagePath);
    if (!kind) {
      return {
        error:
          `${filePath.slice(0, 120)} is not accepted. Allowed: Kotlin/Java files under app/src/main/java/${packagePath}/ ` +
          `(or app/src/main/kotlin/${packagePath}/), Android resources under app/src/main/res/<type>/ ` +
          `(${RESOURCE_TYPES.replaceAll("|", ", ")}) with lowercase file names, and files under app/src/main/assets/.`,
      };
    }

    const encoding = (file.encoding as "utf8" | "base64" | undefined) ?? "utf8";
    let content = file.content;
    if (encoding === "base64") {
      const decoded = decodedBase64Length(content);
      if (!decoded) return { error: `Invalid base64 content in ${filePath.slice(0, 120)}.` };
      content = decoded.compact;
      totalBytes += decoded.length;
    } else {
      if (kind === "source" && content.includes("\u0000")) {
        return { error: `${filePath.slice(0, 120)} contains binary data; use base64 for binary files.` };
      }
      totalBytes += Buffer.byteLength(content, "utf8");
      if (kind === "resource" && lowerPath.endsWith(".xml")) content = repairResourceXml(content);
    }
    if (totalBytes > SOURCE_LIMIT_BYTES) {
      return { error: "The whole project (sources, resources, and assets) must be 3 MB or smaller." };
    }

    seenPaths.add(lowerPath);
    files.push({ path: filePath, content, encoding });
  }

  const hasMainActivity = files.some(
    (file) =>
      file.encoding !== "base64" &&
      ["java", "kotlin"].some((root) =>
        ["kt", "java"].some((ext) => file.path === `app/src/main/${root}/${packagePath}/MainActivity.${ext}`),
      ),
  );
  if (!hasMainActivity) {
    return {
      error: `Include app/src/main/java/${packagePath}/MainActivity.kt (or .java) declaring class MainActivity in package ${applicationId}. It is the launcher activity.`,
    };
  }

  return {
    project: { name, applicationId, permissions: permissionResult.permissions, icon: iconResult.icon, files },
  };
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function androidManifest(name: string, permissions: string[], hasRoundIcon = true) {
  const permissionLines = permissions
    .filter((permission) => ALLOWED_PERMISSIONS.has(permission))
    .map((permission) => `    <uses-permission android:name="android.permission.${permission}" />`)
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
${permissionLines}

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
${hasRoundIcon ? '        android:roundIcon="@mipmap/ic_launcher_round"\n' : ""}        android:label="${escapeXml(name)}"
        android:supportsRtl="true"
        android:theme="@style/Theme.GeneratedApp">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
}

export function buildGuide() {
  return {
    framework: FRAMEWORK_ID,
    summary:
      "Native Android app in Kotlin (Jetpack Compose recommended) or Java. The builder supplies the Gradle project, AndroidManifest.xml, launcher icon, and theme; you send only source files, resources, and assets.",
    toolchain: {
      androidGradlePlugin: "9.0.1",
      gradle: "9.1.0",
      kotlin: "2.3.20",
      jvmTarget: "17",
      compileSdk: 36,
      targetSdk: 36,
      minSdk: 24,
      composeBom: "2026.03.01 (Material3 1.4)",
    },
    libraries: [
      "androidx.core:core-ktx",
      "androidx.activity:activity-compose (ComponentActivity, setContent, enableEdgeToEdge)",
      "Compose: ui, foundation, material3, ui-tooling-preview",
      "Compose icons: material-icons-core and material-icons-extended (androidx.compose.material.icons.*)",
      "androidx.lifecycle: runtime-ktx, runtime-compose, viewmodel-compose (viewModel())",
      "androidx.navigation:navigation-compose 2.9 (NavHost, rememberNavController)",
      "androidx.navigation3 runtime/ui 1.0",
      "androidx.appcompat:appcompat 1.7 (AppCompatActivity)",
      "com.google.android.material:material 1.13 (Material Components for XML views)",
      "androidx.constraintlayout:constraintlayout 2.2, androidx.recyclerview:recyclerview 1.4",
      "kotlinx-coroutines-android 1.10",
      "kotlinx-serialization-json 1.11 (the serialization plugin is applied; use @Serializable)",
    ],
    notAvailable:
      "No other libraries (no Retrofit, OkHttp, Room, Hilt, Coil, Firebase, Google Play services). Use HttpURLConnection, SharedPreferences, and the libraries above. No KSP/kapt annotation processing.",
    rules: [
      "applicationId is also the Kotlin/Java package and the namespace.",
      "Required: app/src/main/java/<package path>/MainActivity.kt (or .java) with class MainActivity in package <applicationId>; it is the only activity and the launcher.",
      "Source files go under app/src/main/java/<package path>/ (subpackages allowed). app/src/main/kotlin/<package path>/ also works.",
      "Resources go under app/src/main/res/<type>[-qualifier]/ with lowercase names; types: anim, animator, color, drawable, font, interpolator, layout, menu, mipmap, navigation, raw, transition, values, xml.",
      "Assets go under app/src/main/assets/.",
      "Do not send AndroidManifest.xml, Gradle files, or res/values/generated_app_theme.xml.",
      "The theme is @style/Theme.GeneratedApp (Material3 DayNight NoActionBar, AppCompat compatible). Compose apps should wrap content in their own MaterialTheme.",
      "The app label comes from the name field.",
      "Launcher icon (recommended): pass the icon field and the builder makes an adaptive icon for every screen density. Text: {\"text\": \"Hello\", \"backgroundColor\": \"#3F51B5\", \"textColor\": \"#FFFFFF\"} (up to 12 characters, any language). Image from the web: {\"imageUrl\": \"https://example.com/logo.png\", \"fit\": \"contain\"} where the link points directly to a PNG, JPEG, or GIF file; fit is cover (fill, for photos), contain (whole image, for logos), or auto. Do not send icon files when using the icon field.",
      "You cannot attach images you generated yourself; for a custom picture, use a direct public image link with icon.imageUrl, or ask the user for one.",
      "Custom icon files are also possible: send PNG/WebP files named ic_launcher (and optionally ic_launcher_round) in res/mipmap-*/, or an adaptive icon in res/mipmap-anydpi-v26/ic_launcher.xml with the drawables it references. They replace the default icon completely.",
      "Resource XML files must declare xmlns:android=\"http://schemas.android.com/apk/res/android\" on the root element (the builder adds it if missing).",
      "Permissions: pass names in the permissions field. INTERNET and ACCESS_NETWORK_STATE are always included. Request runtime permissions (camera, location, notifications...) in code before use.",
      "Text files use encoding utf8; binary files (images, fonts, sounds) use encoding base64.",
      "Limits: 80 files, 3 MB total.",
    ],
    allowedPermissions: [...ALLOWED_PERMISSIONS],
    exampleMainActivity: `package com.example.counter

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                var count by remember { mutableIntStateOf(0) }
                Scaffold(floatingActionButton = {
                    FloatingActionButton(onClick = { count++ }) { Icon(Icons.Filled.Add, contentDescription = "Add") }
                }) { padding ->
                    Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                        Text("Count: $count", style = MaterialTheme.typography.headlineMedium)
                    }
                }
            }
        }
    }
}`,
  };
}
