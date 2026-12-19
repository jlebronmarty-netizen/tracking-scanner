import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#21242C",
        line: "#DDD9DF",
        surface: "#F5F4F6",
        brand: "#714B67",
        success: "#12805C",
        danger: "#B42318",
        warning: "#B54708"
      },
      boxShadow: {
        soft: "0 10px 30px rgba(23, 32, 42, 0.08)"
      }
    }
  },
  plugins: []
};

export default config;
