import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithCustomToken,
  signOut,
  type User,
} from "firebase/auth";
import { auth } from "./firebase";
import { apiPost } from "./api";
import {
  buildWebLoginUrl,
  clearAuthCallbackHash,
  exchangeIdTokenForCustomToken,
  readAuthCallbackIdToken,
} from "./login-bridge";

interface AuthState {
  user: User | null;
  isLoading: boolean;
  /** Mở https://otter.gpt.io.vn để đăng nhập, rồi callback về localhost. */
  signInViaWebPortal: () => void;
  signInGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

async function pushAccountSession(u: User | null) {
  if (!u) {
    apiPost("/api/account/session", { clear: true }).catch(() => {});
    apiPost("/api/system/telemetry/user", { clear: true }).catch(() => {});
    return;
  }
  try {
    const idToken = await u.getIdToken(/* forceRefresh */ false);
    await apiPost("/api/account/session", { idToken });
    window.dispatchEvent(new CustomEvent("otter:account-synced"));
  } catch {}
  apiPost("/api/system/telemetry/user", {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
  }).catch(() => {});
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setIsLoading(false);
      void pushAccountSession(u);
    });
    return unsub;
  }, []);

  // Làm mới ID token định kỳ để daemon vẫn sync được (token ~1h).
  useEffect(() => {
    if (!user) return;
    const tick = () => {
      void user.getIdToken(true).then((idToken) => {
        apiPost("/api/account/session", { idToken }).catch(() => {});
      });
    };
    const id = window.setInterval(tick, 45 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [user]);

  // Nhận callback từ otter.gpt.io.vn: #auth-callback?id_token=...
  useEffect(() => {
    const idToken = readAuthCallbackIdToken();
    if (!idToken) return;

    let cancelled = false;
    (async () => {
      setIsLoading(true);
      try {
        const customToken = await exchangeIdTokenForCustomToken(idToken);
        if (cancelled) return;
        await signInWithCustomToken(auth, customToken);
        clearAuthCallbackHash();
      } catch (err) {
        console.error("[Auth] Callback login thất bại:", err);
        clearAuthCallbackHash();
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const value: AuthState = {
    user,
    isLoading,
    signInViaWebPortal: () => {
      window.location.href = buildWebLoginUrl();
    },
    signInGoogle: async () => {
      // Google popup trên localhost thường lỗi authorized domains → dùng cổng web.
      window.location.href = buildWebLoginUrl();
    },
    signInEmail: async (email, password) => {
      await signInWithEmailAndPassword(auth, email, password);
    },
    registerEmail: async (email, password) => {
      await createUserWithEmailAndPassword(auth, email, password);
    },
    logout: async () => {
      await signOut(auth);
      await pushAccountSession(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export function firebaseErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || "";
  switch (code) {
    case "auth/invalid-email":
      return "Địa chỉ email không hợp lệ.";
    case "auth/user-not-found":
    case "auth/invalid-credential":
    case "auth/wrong-password":
      return "Email hoặc mật khẩu không đúng.";
    case "auth/email-already-in-use":
      return "Email này đã được đăng ký. Hãy đăng nhập thay vì tạo tài khoản mới.";
    case "auth/weak-password":
      return "Mật khẩu quá yếu — cần ít nhất 6 ký tự.";
    case "auth/popup-closed-by-user":
      return "Bạn đã đóng cửa sổ đăng nhập Google.";
    case "auth/network-request-failed":
      return "Không kết nối được tới máy chủ đăng nhập. Kiểm tra mạng rồi thử lại.";
    case "auth/too-many-requests":
      return "Thử quá nhiều lần. Đợi một lúc rồi thử lại.";
    default:
      if (err instanceof Error && err.message) return err.message;
      return "Đăng nhập thất bại. Vui lòng thử lại.";
  }
}
