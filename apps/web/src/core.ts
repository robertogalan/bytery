/**
 * The browser-safe slice of @bytery/core. The package index also exports guardrails.ts, which needs
 * node:path, so the web app imports the individual files through the `@core` alias instead.
 */
export * from '@core/types.ts';
export { PRESETS, presetById } from '@core/presets.ts';
export type { Preset } from '@core/presets.ts';
export { CONTRACT_TEXT } from '@core/contract-text.ts';
