declare global {
  interface Window {
    ENV?: {
      API_URL?: string;
      USERTOUR_TOKEN?: string;
    };
  }
}

export const apiUrl = import.meta.env.VITE_API_URL || window?.ENV?.API_URL || '';

export const userTourToken = import.meta.env.VITE_USERTOUR_TOKEN || window?.ENV?.USERTOUR_TOKEN;
