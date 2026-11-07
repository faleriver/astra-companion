/// <reference types="vite/client" />

declare module 'virtual:astra-cubism-package' {
  const manifest: import('./utils/astra-cubism-types').AstraCubismPackage | null;
  export default manifest;
}
