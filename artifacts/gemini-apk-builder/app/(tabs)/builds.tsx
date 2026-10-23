import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { getGetBuildsQueryKey, useGetBuilds } from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";
import { useMcpSessionToken } from "@/contexts/McpSessionContext";
import { downloadAndOpenApk } from "@/lib/apk-installer";

export default function BuildsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { token, serverUrl, loading: tokenLoading } = useMcpSessionToken();
  const buildsQuery = useGetBuilds({
    query: {
      queryKey: getGetBuildsQueryKey(),
      enabled: Boolean(token),
      refetchInterval: token ? 4_000 : false,
    },
  });
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function installBuild(buildId: string) {
    if (!token) {
      setNotice("Create a Gemini connection first.");
      return;
    }
    setInstallingId(buildId);
    setNotice(null);
    try {
      await downloadAndOpenApk(buildId, token, serverUrl);
      setNotice("Android’s installer opened. Review and confirm the installation there.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The APK could not be opened.";
      if (Platform.OS === "android") {
        Alert.alert("Could not open installer", message);
      } else {
        setNotice(message);
      }
    } finally {
      setInstallingId(null);
    }
  }

  const builds = buildsQuery.data ?? [];

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          Platform.OS === "web" && styles.webContent,
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>LIBRARY</Text>
          <Text style={[styles.title, { color: colors.foreground }]}>Your builds</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            Track cloud builds, see compiler errors, and open finished APKs in Android’s installer.
          </Text>
        </View>

        {tokenLoading || (token && buildsQuery.isLoading) ? (
          <View style={[styles.stateCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.stateText, { color: colors.mutedForeground }]}>
              Loading your builds…
            </Text>
          </View>
        ) : !token ? (
          <View style={[styles.stateCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.iconWrap, { backgroundColor: colors.secondary }]}>
              <MaterialCommunityIcons name="connection" size={27} color={colors.primary} />
            </View>
            <Text style={[styles.stateTitle, { color: colors.foreground }]}>
              Connect Gemini first
            </Text>
            <Text style={[styles.stateText, { color: colors.mutedForeground }]}>
              Create a secure HTTPS MCP connection before builds can be listed here.
            </Text>
            <Pressable
              accessibilityRole="button"
              testID="builds-connect-gemini"
              onPress={() => router.push("/(tabs)/gemini")}
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: colors.primary },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>
                Set up Gemini
              </Text>
            </Pressable>
          </View>
        ) : buildsQuery.isError ? (
          <View style={[styles.stateCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <MaterialCommunityIcons
              name="cloud-alert-outline"
              size={28}
              color={colors.destructive}
            />
            <Text style={[styles.stateTitle, { color: colors.foreground }]}>
              Could not reach the build server
            </Text>
            <Text style={[styles.stateText, { color: colors.mutedForeground }]}>
              Check that the Replit API server is running, then try again.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void buildsQuery.refetch()}
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: colors.primary },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : builds.length === 0 ? (
          <View style={[styles.stateCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.iconWrap, { backgroundColor: colors.secondary }]}>
              <MaterialCommunityIcons
                name="package-variant-closed"
                size={28}
                color={colors.primary}
              />
            </View>
            <Text style={[styles.stateTitle, { color: colors.foreground }]}>
              No builds yet
            </Text>
            <Text style={[styles.stateText, { color: colors.mutedForeground }]}>
              Add the copied HTTPS MCP address in Gemini, then ask for a native Android Kotlin or Java app.
            </Text>
          </View>
        ) : (
          <View style={styles.buildList}>
            {builds.map((build) => {
              const working = build.status === "queued" || build.status === "building";
              const succeeded = build.status === "succeeded";
              const tone = build.status === "failed" ? colors.destructive : colors.primary;
              return (
                <View
                  key={build.id}
                  style={[
                    styles.buildCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}
                >
                  <View style={styles.buildHeading}>
                    <View style={[styles.iconWrap, { backgroundColor: colors.secondary }]}>
                      <MaterialCommunityIcons
                        name={succeeded ? "check-circle-outline" : working ? "cog-sync-outline" : "alert-circle-outline"}
                        size={24}
                        color={tone}
                      />
                    </View>
                    <View style={styles.buildTitleCopy}>
                      <Text style={[styles.buildTitle, { color: colors.foreground }]} numberOfLines={1}>
                        {build.name}
                      </Text>
                      <Text style={[styles.packageName, { color: colors.mutedForeground }]} numberOfLines={1}>
                        {build.applicationId}
                      </Text>
                    </View>
                    {working ? <ActivityIndicator size="small" color={colors.primary} /> : null}
                  </View>
                  <View style={styles.statusRow}>
                    <Text style={[styles.statusText, { color: tone }]}>
                      {build.status === "queued"
                        ? "Queued"
                        : build.status === "building"
                          ? "Building"
                          : succeeded
                            ? "APK ready"
                            : "Build failed"}
                    </Text>
                    <Text style={[styles.progressText, { color: colors.mutedForeground }]}>
                      {build.progress}
                    </Text>
                  </View>
                  <Text style={[styles.buildMeta, { color: colors.mutedForeground }]}>
                    {build.fileCount} source files · {new Date(build.updatedAt).toLocaleString()}
                  </Text>
                  {build.errorMessage ? (
                    <Text
                      selectable
                      numberOfLines={6}
                      style={[
                        styles.errorDetail,
                        { color: colors.destructive, backgroundColor: colors.muted },
                      ]}
                    >
                      {build.errorMessage}
                    </Text>
                  ) : null}
                  {succeeded ? (
                    Platform.OS === "android" ? (
                      <Pressable
                        accessibilityRole="button"
                        testID={`install-apk-${build.id}`}
                        onPress={() => void installBuild(build.id)}
                        disabled={installingId !== null}
                        style={({ pressed }) => [
                          styles.primaryButton,
                          { backgroundColor: colors.primary },
                          pressed && styles.pressed,
                          installingId !== null && installingId !== build.id && styles.disabled,
                        ]}
                      >
                        {installingId === build.id ? (
                          <ActivityIndicator color={colors.primaryForeground} />
                        ) : (
                          <>
                            <MaterialCommunityIcons
                              name="cellphone-arrow-down"
                              size={18}
                              color={colors.primaryForeground}
                            />
                            <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>
                              Download and install
                            </Text>
                          </>
                        )}
                      </Pressable>
                    ) : (
                      <Text style={[styles.installNote, { color: colors.mutedForeground }]}>
                        APK installation is available on Android phones.
                      </Text>
                    )
                  ) : null}
                </View>
              );
            })}
          </View>
        )}

        {notice ? (
          <View style={[styles.notice, { backgroundColor: colors.secondary }]}>
            <MaterialCommunityIcons
              name="information-outline"
              size={19}
              color={colors.primary}
            />
            <Text style={[styles.noticeText, { color: colors.secondaryForeground }]}>
              {notice}
            </Text>
          </View>
        ) : null}

        <View style={[styles.infoCard, { backgroundColor: colors.secondary }]}>
          <MaterialCommunityIcons
            name="shield-check-outline"
            size={19}
            color={colors.primary}
          />
          <Text style={[styles.infoText, { color: colors.secondaryForeground }]}>
            The APK is debug-signed. Android will ask you to allow installation and confirm it; this app cannot install silently.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { paddingHorizontal: 22, paddingBottom: 28, gap: 20 },
  webContent: { paddingTop: 67, paddingBottom: 34, maxWidth: 600, width: "100%", alignSelf: "center" },
  header: { paddingTop: 12, gap: 8 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 1.2 },
  title: { fontSize: 32, lineHeight: 38, fontWeight: "700", letterSpacing: -0.7 },
  subtitle: { fontSize: 14, lineHeight: 21, maxWidth: 380 },
  stateCard: { borderWidth: 1, borderRadius: 24, padding: 21, alignItems: "center", gap: 12, marginTop: 8 },
  iconWrap: { height: 54, width: 54, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  stateTitle: { fontSize: 18, lineHeight: 24, fontWeight: "700", textAlign: "center" },
  stateText: { fontSize: 13, lineHeight: 20, textAlign: "center", maxWidth: 340 },
  primaryButton: { minHeight: 46, borderRadius: 15, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, marginTop: 4 },
  primaryButtonText: { fontSize: 13, fontWeight: "700" },
  buildList: { gap: 13 },
  buildCard: { borderRadius: 22, borderWidth: 1, padding: 16, gap: 12 },
  buildHeading: { flexDirection: "row", alignItems: "center", gap: 12 },
  buildTitleCopy: { flex: 1, gap: 4 },
  buildTitle: { fontSize: 15, fontWeight: "700" },
  packageName: { fontSize: 11 },
  statusRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  statusText: { fontSize: 13, fontWeight: "700" },
  progressText: { flex: 1, fontSize: 11, textAlign: "right" },
  buildMeta: { fontSize: 11 },
  errorDetail: { fontSize: 11, lineHeight: 16, padding: 10, borderRadius: 12 },
  installNote: { fontSize: 12, textAlign: "center" },
  notice: { borderRadius: 18, padding: 14, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 17 },
  infoCard: { borderRadius: 18, padding: 14, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  infoText: { flex: 1, fontSize: 12, lineHeight: 18 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
});
