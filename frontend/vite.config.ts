import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { execFileSync } from "child_process";
import pkg from "./package.json";

/** Version = major.minor of package.json + the number of commits, so it moves by itself with every change. */
function buildInfo() {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  try {
    const [major, minor] = pkg.version.split(".");
    return {
      version: `${major}.${minor}.${git("rev-list", "--count", "HEAD")}`,
      commit: git("rev-parse", "--short", "HEAD"), date: git("log", "-1", "--format=%cI"),
    };
  } catch {
    return { version: pkg.version, commit: "", date: "" };   // built without git
  }
}

export default defineConfig({
  plugins: [react()],
  define: { __BUILD__: JSON.stringify(buildInfo()) },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ["react", "react-dom", "react-router-dom"],
          charts: ["recharts"],
          query: ["@tanstack/react-query", "zustand", "axios"],
        },
      },
    },
  },
  server: {
    port: 5173,
    watch: {
      usePolling: true,
      interval: 1000,
    },
    proxy: {
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
        ws: true,
      },
      "/health": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
