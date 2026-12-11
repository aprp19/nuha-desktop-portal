import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { domMax, LazyMotion, MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Notch from "./Notch";
import { IS_MAC } from "./lib";
import "./styles.css";

// macOS blurs less than Windows acrylic, so its glass layers are a little denser.
if (IS_MAC) document.documentElement.classList.add("mac");

const queryClient = new QueryClient({
  defaultOptions: {
    // "always": office-network apps can be reachable even when Windows reports no internet.
    queries: { networkMode: "always", retry: 1, refetchOnWindowFocus: false },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* "user": follows the Windows "Animation effects" setting. */}
      <MotionConfig reducedMotion="user">
        <LazyMotion features={domMax} strict>
          {new URLSearchParams(location.search).get("view") === "notch" ? <Notch /> : <App />}
        </LazyMotion>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
