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

export const MCP_TOKEN_KEY = "gemini-apk-builder.mcp-token";

type McpSessionContextValue = {
  token: string | null;
  loading: boolean;
  storageError: string | null;
  setToken: (token: string | null) => Promise<void>;
};

const McpSessionContext = createContext<McpSessionContextValue | null>(null);

export function McpSessionProvider({ children }: { children: ReactNode }) {
  const [token, setTokenValue] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(MCP_TOKEN_KEY)
      .then((storedToken) => {
        if (active) setTokenValue(storedToken);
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
    () => ({ token, loading, storageError, setToken }),
    [token, loading, storageError, setToken],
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
