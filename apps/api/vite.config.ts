import { defineConfig } from "vite";

// One self-contained file for the server: the AWS Amplify Node.js adapter packages JavaScript, and this bundle
// carries the code it shares with the web app (the scheduling engine, the texts, the notice itself).
export default defineConfig({
  build: { ssr: "src/server.ts", outDir: "dist", target: "node22", emptyOutDir: true, minify: false },
  ssr: { noExternal: true },
});
