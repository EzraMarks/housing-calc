import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "fs";

export default defineConfig({
  base: "./",
  plugins: [react()],
  define: {
    __SEED_DATA__: process.env.SEED
      ? JSON.stringify(JSON.parse(readFileSync(process.env.SEED, "utf-8")))
      : "null",
  },
});
