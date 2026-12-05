import type { ReactNode } from "react";
import { AuthProvider } from "@/features/auth/ui/AuthContext";
import { CatalogProvider } from "@/features/db/ui/CatalogContext";
import { PosterProvider } from "@/features/poster/ui/PosterContext";
import { EyedropperProvider } from "@/features/theme/ui/EyedropperContext";

interface AppProvidersProps {
  children: ReactNode;
}

/**
 * Wraps the application in all required context providers.
 */
export function AppProviders({ children }: AppProvidersProps) {
  return (
    <AuthProvider>
      <CatalogProvider>
        <PosterProvider>
          <EyedropperProvider>{children}</EyedropperProvider>
        </PosterProvider>
      </CatalogProvider>
    </AuthProvider>
  );
}

