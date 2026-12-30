import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api, ApiError } from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [status, setStatus] = useState('loading'); // loading | authenticated | unauthenticated
  const [user, setUser] = useState(null);
  const [storage, setStorage] = useState(null); // { connected: boolean, reason?: string }
  const [sessionError, setSessionError] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api('/api/auth/me');
      if (data?.authenticated) {
        setUser(data.user || null);
        setStorage(data.storage || { connected: true });
        setSessionError(null);
        setStatus('authenticated');
        return data;
      }
      setUser(null);
      setStorage(null);
      setSessionError(data?.error?.message || null);
      setStatus('unauthenticated');
      return data;
    } catch (error) {
      setUser(null);
      setStorage(null);
      setSessionError(
        error instanceof ApiError && error.code === 'GOOGLE_AUTHORIZATION_REVOKED'
          ? 'Your Google access was revoked. Please sign in again.'
          : null,
      );
      setStatus('unauthenticated');
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Logout is idempotent; proceed even if the call fails.
    }
    setUser(null);
    setStorage(null);
    setStatus('unauthenticated');
  }, []);

  const disconnect = useCallback(async () => {
    const result = await api('/api/auth/disconnect', { method: 'POST' });
    setUser(null);
    setStorage(null);
    setStatus('unauthenticated');
    return result;
  }, []);

  const value = useMemo(
    () => ({
      status,
      user,
      storage,
      sessionError,
      refresh,
      logout,
      disconnect,
    }),
    [status, user, storage, sessionError, refresh, logout, disconnect],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}
