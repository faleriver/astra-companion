import type { AstraAPI, LegacyAPI } from '../../shared/astra';
declare global {
  interface Window { astra?: AstraAPI; api?: LegacyAPI; electron?: { process: { platform: string } }; }
}
export {};
