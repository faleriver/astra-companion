export type MaterialLibraryKind = 'image' | 'text' | 'video' | 'archive' | 'file';

export type MaterialLibraryItem = {
  id: string;
  group: string;
  label: string;
  kind: MaterialLibraryKind;
  size: number;
  member?: string;
  action?: string;
  expression?: string;
  description?: string;
  featured?: boolean;
  hasThumbnail?: boolean;
  sourceLocation?: string;
  sha256?: string;
  canvas?: [number, number];
  coordinateSpace?: string;
  coordinateNote?: string;
  status?: 'static' | 'reference' | 'source' | 'recording';
  runtimeStatus?: 'linked' | 'unverified';
  duplicateCount?: number;

};

export type MaterialLibraryQuery = {
  group?: string;
  kind?: MaterialLibraryKind;
  query?: string;
  archiveId?: string;
  featured?: boolean;
  duplicateOf?: string;
  offset?: number;
  limit?: number;
};

export type MaterialLibraryPage = {
  entries: MaterialLibraryItem[];
  groups: { group: string; count: number }[];
  total: number;
  totalCatalog: number;
  totalUnique: number;
  offset: number;
  limit: number;
  archive?: { id: string; label: string };
  duplicates?: { id: string; label: string };
};

export type MaterialLibraryPreview = (
  | { kind: 'image' | 'video'; mime: string; dataUrl: string }
  | { kind: 'text'; text: string; truncated: boolean }
) & { actualSha256?: string; sourceChanged?: boolean };
