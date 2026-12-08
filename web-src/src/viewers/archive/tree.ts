import type { ArchiveEntry } from "./parser";

export interface ArchiveTreeNode {
  /** Unique full path (for folders: "a/b", for files: entry.path) */
  path: string;
  name: string;
  isDir: boolean;
  depth: number;
  size: number;
  fileCount: number;
  children: ArchiveTreeNode[];
  entry?: ArchiveEntry;
}

/**
 * Converts a flat list of archive entries into a sorted hierarchical folder/file tree
 * (folders first, then files, both case-insensitively sorted) with aggregated sizes & counts.
 */
export function buildArchiveTree(entries: ArchiveEntry[]): ArchiveTreeNode[] {
  const rootChildren: ArchiveTreeNode[] = [];
  const dirMap = new Map<string, ArchiveTreeNode>();

  const getOrCreateDir = (parts: string[], upToIndex: number): ArchiveTreeNode => {
    const dirPath = parts.slice(0, upToIndex + 1).join("/");
    const existing = dirMap.get(dirPath);
    if (existing) return existing;

    const node: ArchiveTreeNode = {
      path: dirPath,
      name: parts[upToIndex],
      isDir: true,
      depth: upToIndex,
      size: 0,
      fileCount: 0,
      children: [],
    };
    dirMap.set(dirPath, node);

    if (upToIndex === 0) {
      rootChildren.push(node);
    } else {
      const parent = getOrCreateDir(parts, upToIndex - 1);
      parent.children.push(node);
    }
    return node;
  };

  for (const entry of entries) {
    const normalized = entry.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!normalized) continue;
    const parts = normalized.split("/");
    const fileName = parts[parts.length - 1];

    const fileNode: ArchiveTreeNode = {
      path: entry.path,
      name: fileName,
      isDir: false,
      depth: parts.length - 1,
      size: entry.size,
      fileCount: 1,
      children: [],
      entry,
    };

    if (parts.length === 1) {
      rootChildren.push(fileNode);
    } else {
      const parent = getOrCreateDir(parts, parts.length - 2);
      parent.children.push(fileNode);
    }
  }

  const finalize = (nodes: ArchiveTreeNode[]): { size: number; count: number } => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });

    let totalSize = 0;
    let totalCount = 0;
    for (const node of nodes) {
      if (node.isDir) {
        const sub = finalize(node.children);
        node.size = sub.size;
        node.fileCount = sub.count;
      }
      totalSize += node.size;
      totalCount += node.fileCount;
    }
    return { size: totalSize, count: totalCount };
  };

  finalize(rootChildren);
  return rootChildren;
}

export function collectAllDirPaths(nodes: ArchiveTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: ArchiveTreeNode[]) => {
    for (const n of list) {
      if (n.isDir) {
        out.push(n.path);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return out;
}

export function getAncestorDirPaths(entryPath: string): string[] {
  const parts = entryPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").split("/");
  const out: string[] = [];
  for (let i = 0; i < parts.length - 1; i++) {
    out.push(parts.slice(0, i + 1).join("/"));
  }
  return out;
}

export function flattenVisibleTree(
  nodes: ArchiveTreeNode[],
  expanded: ReadonlySet<string>,
  expandAll: boolean
): ArchiveTreeNode[] {
  const out: ArchiveTreeNode[] = [];
  const walk = (list: ArchiveTreeNode[]) => {
    for (const n of list) {
      out.push(n);
      if (n.isDir && (expandAll || expanded.has(n.path))) {
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return out;
}
