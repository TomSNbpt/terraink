import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import { auth, googleAuthProvider } from "@/lib/firebase";

export interface AuthUserSummary {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}

interface AuthContextValue {
  user: AuthUserSummary | null;
  isAuthLoading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<AuthUserSummary | null>;
  signOutUser: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toUserSummary(firebaseUser: User | null): AuthUserSummary | null {
  if (!firebaseUser) return null;
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email ?? "",
    displayName:
      firebaseUser.displayName ?? firebaseUser.email ?? "Signed-in User",
    photoURL: firebaseUser.photoURL ?? null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setFirebaseUser(nextUser);
      setIsAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const credential = await signInWithPopup(auth, googleAuthProvider);
      setFirebaseUser(credential.user);
      return toUserSummary(credential.user);
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        return null;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Sign-in failed. Please try again.";
      setAuthError(message);
      return null;
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
    setFirebaseUser(null);
  }, []);

  const getIdToken = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return null;
    try {
      return await current.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const user = useMemo(() => toUserSummary(firebaseUser), [firebaseUser]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthLoading,
      authError,
      signInWithGoogle,
      signOutUser,
      getIdToken,
      clearAuthError,
    }),
    [
      user,
      isAuthLoading,
      authError,
      signInWithGoogle,
      signOutUser,
      getIdToken,
      clearAuthError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
