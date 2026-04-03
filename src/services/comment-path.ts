import { createHash } from 'crypto';
import type { TFile } from 'obsidian';

export function getCommentFileName(relativePath: string, basename: string): string {
  const hash = createHash('md5').update(relativePath).digest('hex').substring(0, 8);
  return `${basename}_${hash}.comments.md`;
}

export function getCommentFilePath(commentsFolder: string, sourceFile: TFile): string {
  return `${commentsFolder}/${getCommentFileName(sourceFile.path, sourceFile.basename)}`;
}
