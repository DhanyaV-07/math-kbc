import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        kbc: {
          navy: "#070B24",
          deep: "#0D153E",
          card: "#131D52",
          gold: "#F5C542",
          amber: "#D99B16",
          cyan: "#38BDF8",
        },
      },
    },
  },
  plugins: [],
};

export default config;
