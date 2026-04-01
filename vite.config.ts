import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      "/ollama": {
        target: "http://192.168.10.2:11434",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, "")
      }
    }
  }
});
