import { Notice, TFile } from 'obsidian';
import type MyCommentsPlugin from '../main';
import { parseCommentDoc } from '../services/comment-parser';
import { OrphanCleanupModal } from '../ui/orphan-cleanup-modal';

export async function cleanupOrphanComments(plugin: MyCommentsPlugin): Promise<void> {
  const folder = plugin.app.vault.getAbstractFileByPath(plugin.settings.commentsFolder);
  if (!folder) {
    new Notice('评论目录不存在，无需清理。');
    return;
  }

  const markdownFiles = plugin.app.vault
    .getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${plugin.settings.commentsFolder}/`) && file.path.endsWith('.comments.md'));

  const orphans: TFile[] = [];
  for (const file of markdownFiles) {
    const raw = await plugin.app.vault.read(file);
    const { doc } = parseCommentDoc(raw);
    const linkedPath = doc.frontmatter.comment_for;
    if (!linkedPath || !plugin.app.vault.getFileByPath(linkedPath)) {
      orphans.push(file);
    }
  }

  if (orphans.length === 0) {
    new Notice('未发现孤立评论文件。');
    return;
  }

  new OrphanCleanupModal(plugin.app, orphans, plugin.settings.orphanCleanupStrategy, async (strategy) => {
    plugin.settings.orphanCleanupStrategy = strategy;
    await plugin.saveSettings();

    const useSystemTrash = strategy === 'system-trash';
    for (const orphan of orphans) {
      await plugin.app.vault.trash(orphan, useSystemTrash);
    }

    new Notice(`已清理 ${orphans.length} 个孤立评论文件。`);
  }).open();
}
