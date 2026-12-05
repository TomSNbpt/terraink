import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  capturePosterSnapshot,
  type PosterSnapshot,
} from "@/features/theme/infrastructure/posterSnapshot";
import EyedropperOverlay from "./EyedropperOverlay";

export interface EyedropperRequest {
  sourceId: string;
  label?: string;
  onPick: (hexColor: string) => void;
}

interface ActiveEyedropperSession {
  sourceId: string;
  label?: string;
  onPick: (hexColor: string) => void;
  snapshot: PosterSnapshot;
}

interface EyedropperContextValue {
  isActive: boolean;
  activeSourceId: string | null;
  startEyedropper: (request: EyedropperRequest) => void;
  cancelEyedropper: (sourceId?: string) => void;
}

const EyedropperContext = createContext<EyedropperContextValue | null>(null);

export function EyedropperProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ActiveEyedropperSession | null>(null);
  const requestSeqRef = useRef(0);

  const cancelEyedropper = useCallback((sourceId?: string) => {
    requestSeqRef.current += 1;
    setSession((current) => {
      if (!current) return null;
      if (sourceId && current.sourceId !== sourceId) {
        return current;
      }
      return null;
    });
  }, []);

  const startEyedropper = useCallback((request: EyedropperRequest) => {
    const seq = ++requestSeqRef.current;

    // On mobile, temporarily collapse drawer before measuring poster bounds.
    document.documentElement.dataset.eyedropperActive = "true";

    window.requestAnimationFrame(() => {
      void capturePosterSnapshot().then((snapshot) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        if (!snapshot) {
          delete document.documentElement.dataset.eyedropperActive;
          setSession(null);
          return;
        }
        setSession({
          sourceId: request.sourceId,
          label: request.label,
          onPick: request.onPick,
          snapshot,
        });
      });
    });
  }, []);

  useEffect(() => {
    if (session) {
      document.documentElement.dataset.eyedropperActive = "true";
    } else {
      delete document.documentElement.dataset.eyedropperActive;
    }
    return () => {
      delete document.documentElement.dataset.eyedropperActive;
    };
  }, [session]);

  const handleCommit = useCallback(
    (hexColor: string) => {
      const active = session;
      setSession(null);
      active?.onPick(hexColor);
    },
    [session],
  );

  const value = useMemo<EyedropperContextValue>(
    () => ({
      isActive: session !== null,
      activeSourceId: session?.sourceId ?? null,
      startEyedropper,
      cancelEyedropper,
    }),
    [session, startEyedropper, cancelEyedropper],
  );

  return (
    <EyedropperContext.Provider value={value}>
      {children}
      {session ? (
        <EyedropperOverlay
          snapshot={session.snapshot}
          label={session.label}
          onPick={handleCommit}
          onCancel={() => cancelEyedropper()}
        />
      ) : null}
    </EyedropperContext.Provider>
  );
}

export function useEyedropper(): EyedropperContextValue {
  const ctx = useContext(EyedropperContext);
  if (!ctx) {
    throw new Error("useEyedropper must be used within an EyedropperProvider");
  }
  return ctx;
}
