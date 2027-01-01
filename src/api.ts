const defaultApiURL = import.meta.env.PROD
  ? "https://api.krakenmangas.org"
  : "http://localhost:5000";

export const API_URL = (import.meta.env.VITE_API_URL ?? defaultApiURL).replace(/\/$/, "");
