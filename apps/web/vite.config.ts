import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const buildId = Date.now().toString(36);

/** Publishes the build id next to the bundle so an open tab can tell that a newer version was deployed. */
function versionFile(): Plugin {
  return {
    name: "alinear-version-file",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: buildId }) });
    },
  };
}

// The backend address and its publishable key are provided by AWS Amplify at build time (and by `local run` in
// development). They are public by design: what a client may read or write is decided by row level security.
export default defineConfig({
  plugins: [react(), versionFile()],
  define: {
    "import.meta.env.AMPLIFY_BACKEND_URL": JSON.stringify(process.env.AMPLIFY_BACKEND_URL ?? ""),
    "import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY": JSON.stringify(process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ""),
    __BUILD_ID__: JSON.stringify(buildId),
  },
});
