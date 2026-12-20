import type { MarriageApi } from "./src/types";

declare global {
  interface Window { marriage: MarriageApi }
  const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
  const MAIN_WINDOW_VITE_NAME: string;
}

export {};
