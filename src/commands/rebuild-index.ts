import { Notice, TFile } from 'obsidian';
import type MyCommentsPlugin from '../main';
import { parseCommentDoc, serializeCommentDoc } from '../services/comment-parser';

function tryGetBasenameFromCommentFile(file: TFile): string | null {
  const match = file.basename.match(/^(.*)_[0-9a-f]{8}\.comments$/i);
  return match?.[1] ?? null;
}

export async function rebuildCommentIndex(plugin: MyCommentsPlugin): Promise<void> {
  await plugin.repo.ensureCommentFolder();
  const commentsFolder = plugin.settings.commentsFolder;

  const allMarkdown = plugin.app.vault.getMarkdownFiles();
  const sourceFiles = allMarkdown.filter(
    (file) => !file.path.startsWith(`${commentsFolder}/`) && !file.path.endsWith('.comments.md'),
  );

  const byBasename = new Map<string, TFile[]>();
  for (const file of sourceFiles) {
    const bucket = byBasename.get(file.basename) ?? [];
    bucket.push(file);
    byBasename.set(file.basename, bucket);
  }

  const commentFiles = allMarkdown.filter(
    (file) => file.path.startsWith(`${commentsFolder}/`) && file.path.endsWith('.comments.md'),
  );

  if (commentFiles.length === 0) {
    new Notice('没有可重建的评论索引文件。');
    return;
  }

  let relinked = 0;
  let moved = 0;
  let updatedMeta = 0;
  let unresolved = 0;
  let conflicts = 0;
  let parseFailed = 0;

  for (const file of commentFiles) {
    const raw = await plugin.app.vault.read(file);
    const { doc, parseError } = parseCommentDoc(raw);
    if (parseError) {
      parseFailed += 1;
      continue;
    }

    let source = plugin.app.vault.getFileByPath(doc.frontmatter.comment_for);
    if (!(source instanceof TFile) || source.path.endsWith('.comments.md')) {
      source = null;
    }

    if (!source) {
      const maybeBase = tryGetBasenameFromCommentFile(file);
      if (maybeBase) {
        const candidates = byBasename.get(maybeBase) ?? [];
        if (candidates.length === 1) {
          source = candidates[0];
          relinked += 1;
        }
      }
    }

    if (!source) {
      unresolved += 1;
      continue;
    }

    let shouldWrite = false;
    if (doc.frontmatter.comment_for !== source.path) {
      doc.frontmatter.comment_for = source.path;
      shouldWrite = true;
      updatedMeta += 1;
    }

    if (shouldWrite) {
      await plugin.app.vault.modify(file, serializeCommentDoc(doc));
    }

    const expectedPath = plugin.repo.getCommentFilePathForSource(source);
    if (expectedPath !== file.path) {
      const existing = plugin.app.vault.getFileByPath(expectedPath);
      if (existing && existing.path !== file.path) {
        conflicts += 1;
        continue;
      }

      await plugin.app.vault.rename(file, expectedPath);
      moved += 1;
    }
  }

  new Notice(
    `重建完成：修复关联 ${relinked}，更新元数据 ${updatedMeta}，移动文件 ${moved}，冲突 ${conflicts}，未解析 ${unresolved}，解析失败 ${parseFailed}`,
  );
}
