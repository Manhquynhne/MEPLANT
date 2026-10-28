import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Khi dev: frontend chạy ở :5173, gọi API qua proxy sang backend :8000
export default defineConfig({
  plugins: [react()],
  // onnxruntime-web tự nạp file .wasm lúc chạy -> không cho Vite đóng gói trước
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
      "/files": "http://localhost:8000",
    },
  },
});
