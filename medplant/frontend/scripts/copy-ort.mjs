// Chép file WebAssembly của onnxruntime-web vào public/ort để chạy được khi offline (không phụ thuộc CDN).
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const src = join("node_modules", "onnxruntime-web", "dist");
const dst = join("public", "ort");
if (!existsSync(src)) {
  console.warn("[copy-ort] Chưa có onnxruntime-web, bỏ qua (hãy chạy npm install).");
  process.exit(0);
}
mkdirSync(dst, { recursive: true });
let n = 0;
for (const f of readdirSync(src)) {
  if (/^ort-wasm.*\.(wasm|mjs)$/.test(f)) { cpSync(join(src, f), join(dst, f)); n++; }
}
console.log(`[copy-ort] Đã chép ${n} file vào public/ort`);
