import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import * as SecureStore from "expo-secure-store";
import { setBaseUrl } from "@workspace/api-client-react";

export const MCP_TOKEN_KEY = "gemini-apk-builder.mcp-token";
export const API_BASE_URL_KEY = "gemini-apk-builder.api-base-url";

export function normalizeApiBaseUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a complete server address, such as https://builder.example.com.");
  }

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Use a public HTTPS origin only, without /api or another path.");
  }

  return url.origin;
}

export function getDefaultApiBaseUrl() {
  const domain = process.env.EXPO_PUBLIC_DOMAIN?.trim();
  if (!domain) return "";
  return normalizeApiBaseUrl(domain.includes("://") ? domain : `https://${domain}`);
}

const DEFAULT_API_BASE_URL = getDefaultApiBaseUrl();

type McpSessionContextValue = {
  token: string | null;
  serverUrl: string;
  loading: boolean;
  storageError: string | null;
  setToken: (token: string | null) => Promise<void>;
  setServerUrl: (serverUrl: string) => Promise<void>;
};

const McpSessionContext = createContext<McpSessionContextValue | null>(null);

export function McpSessionProvider({ children }: { children: ReactNode }) {
  const [token, setTokenValue] = useState<string | null>(null);
  const [serverUrl, setServerUrlValue] = useState(DEFAULT_API_BASE_URL);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      SecureStore.getItemAsync(MCP_TOKEN_KEY),
      SecureStore.getItemAsync(API_BASE_URL_KEY),
    ])
      .then(([storedToken, storedServerUrl]) => {
        let nextServerUrl = DEFAULT_API_BASE_URL;
        if (storedServerUrl) {
          try {
            nextServerUrl = normalizeApiBaseUrl(storedServerUrl);
          } catch {
            if (active) {
              setStorageError("The saved build server address is invalid. Enter it again.");
            }
          }
        }
        setBaseUrl(nextServerUrl || null);
        if (active) {
          setTokenValue(storedToken);
          setServerUrlValue(nextServerUrl);
        }
      })
      .catch(() => {
        if (active) setStorageError("Secure storage could not be opened on this device.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const setServerUrl = useCallback(async (value: string) => {
    const normalized = normalizeApiBaseUrl(value);
    await SecureStore.setItemAsync(API_BASE_URL_KEY, normalized);
    setBaseUrl(normalized);
    setServerUrlValue(normalized);
    setStorageError(null);
  }, []);

  const setToken = useCallback(async (value: string | null) => {
    if (value) {
      await SecureStore.setItemAsync(MCP_TOKEN_KEY, value);
    } else {
      await SecureStore.deleteItemAsync(MCP_TOKEN_KEY);
    }
    setTokenValue(value);
    setStorageError(null);
  }, []);

  const contextValue = useMemo(
    () => ({ token, serverUrl, loading, storageError, setToken, setServerUrl }),
    [token, serverUrl, loading, storageError, setToken, setServerUrl],
  );

  return (
    <McpSessionContext.Provider value={contextValue}>
      {children}
    </McpSessionContext.Provider>
  );
}

export function useMcpSessionToken() {
  const context = useContext(McpSessionContext);
  if (!context) {
    throw new Error("useMcpSessionToken must be used inside McpSessionProvider.");
  }
  return context;
}
