import type { ComponentType, LazyExoticComponent, ReactNode } from "react";

export type ViewerCategory =
  | "audio"
  | "video"
  | "model3d"
  | "font"
  | "archive"
  | "database"
  | "office"
  | "graphics"
  | "hex";

export interface RandomAccessSource {
  readonly size: number;
  /** Reads up to `length` bytes starting at `offset` (transparently splits calls > 1 MiB). */
  readRange(offset: number, length: number): Promise<Uint8Array>;
  /** Reads the full file into memory using concurrent range workers (used for fallback / non-streaming formats). */
  readAll(onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array>;
}

export interface LoadedFile {
  name: string;
  ext: string;
  /** Logical total file size in bytes (accurate even in streaming mode when `bytes` is empty). */
  size: number;
  /** Full file bytes when eagerly loaded; empty Uint8Array when opened in streaming mode. */
  bytes: Uint8Array;
  /** Random-access range reader available for streaming viewers. */
  stream?: RandomAccessSource;
  companions?: Map<string, Blob>;
}

export interface StatusInfo {
  left: string;
  right: string;
}

export interface ViewerProps {
  file: LoadedFile;
  dark: boolean;
  onToolbarChange: (node: ReactNode) => void;
  onStatusChange: (status: StatusInfo) => void;
  onReloadWithCompanions: (companions: Map<string, Blob>) => void;
}

export interface ViewerPlugin {
  /** Unique viewer identifier */
  id: string;
  /** Logical category for grouping & icons */
  category: ViewerCategory;
  /** i18n key for human-readable viewer title */
  titleKey: string;
  /** Lowercase file extensions without leading dot */
  extensions: readonly string[];
  /** Subset of extensions that this viewer can open immediately via `file.stream` without full pre-loading */
  streamExtensions?: readonly string[];
  /** Lazily loaded React viewer component */
  component: LazyExoticComponent<ComponentType<ViewerProps>>;
}
