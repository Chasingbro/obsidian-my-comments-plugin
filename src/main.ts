import { Editor, MarkdownView, Notice, Plugin, TFile, TFolder } from 'obsidian';
import { CommentRepository } from './services/comment-repo';
import { parseCommentDoc, serializeCommentDoc } from './services/comment-parser';
import { MyCommentsSettingTab, DEFAULT_SETTINGS } from './settings';
import type { MyCommentsSettings } from './types';
import { CommentsPanel } from './ui/comments-panel';
import { cleanupOrphanComments } from './commands/cleanup-orphans';
import { rebuildCommentIndex } from './commands/rebuild-index';

export default class MyCommentsPlugin extends Plugin {
  settings: MyCommentsSettings;
  repo: CommentRepository;
  private panel: CommentsPanel;
  private recentRenderKeys = new Map<string, number>();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.repo = new CommentRepository(this.app, () => this.settings);
    this.panel = new CommentsPanel(this);

    this.addSettingTab(new MyCommentsSettingTab(this.app, this));

    this.registerMarkdownCodeBlockProcessor('my-comments', async (_source, element, ctx) => {
      const sourceFile = this.app.vault.getFileByPath(ctx.sourcePath);
      if (!(sourceFile instanceof TFile)) {
        return;
      }

      const renderKey = this.getRenderScopeKey(element, ctx.sourcePath, ctx);
      const now = Date.now();
      const last = this.recentRenderKeys.get(renderKey) ?? 0;
      if (now - last < 250) {
        this.debug('skip duplicate processor trigger', { renderKey, deltaMs: now - last, sourcePath: ctx.sourcePath });
        return;
      }
      this.recentRenderKeys.set(renderKey, now);
      this.cleanupOldRenderKeys(now);
      this.debug('processor render', { renderKey, sourcePath: ctx.sourcePath });

      element.empty();
      const root = element.createDiv({ cls: 'my-comments-container' });
      await this.panel.render(root, sourceFile);
    });

    this.registerEvent(
      this.app.vault.on('modify', async (file) => {
        const handled = await this.panel.onCommentFileModified(file.path);
        if (!handled) {
          const active = this.getActiveMarkdownFile();
          if (!active) {
            return;
          }

          const expectedCommentPath = this.repo.getCommentFilePathForSource(active);
          if (file.path === expectedCommentPath) {
            await this.refreshActiveMarkdownView();
          }
        }
      }),
    );

    // Rename联动：当源文件被重命名时，同步重命名评论文件并修复 comment_for
    this.registerEvent(
      this.app.vault.on('rename', async (file, oldPath) => {
        if (!(file instanceof TFile)) {
          return;
        }
        // 跳过评论文件自身的 rename
        if (file.path.endsWith('.comments.md')) {
          return;
        }
        // 非 md 文件不处理
        if (!file.path.endsWith('.md')) {
          return;
        }

        this.debug('vault.rename: event fired', { oldPath, newPath: file.path });

        // 确认评论目录存在
        const commentsFolder = this.app.vault.getAbstractFileByPath(this.settings.commentsFolder);
        if (!commentsFolder || !(commentsFolder instanceof TFolder)) {
          this.debug('vault.rename: comments folder not found or not a folder', {
            path: this.settings.commentsFolder,
          });
          return;
        }

        // 扫描评论目录，通过 comment_for 找到旧的评论文件
        const commentFiles = this.app.vault.getMarkdownFiles().filter(
          (f) =>
            f.path.startsWith(`${this.settings.commentsFolder}/`) &&
            f.path.endsWith('.comments.md'),
        );

        this.debug('vault.rename: scanning', { oldPath, commentFileCount: commentFiles.length });

        let targetFile: TFile | null = null;
        for (const cf of commentFiles) {
          try {
            const raw = await this.app.vault.read(cf);
            const { doc } = parseCommentDoc(raw);
            if (doc.frontmatter.comment_for === oldPath) {
              targetFile = cf;
              this.debug('vault.rename: matched', { oldPath, commentFile: cf.path });
              break;
            }
          } catch {
            // 忽略解析失败的文件
          }
        }

        if (!targetFile) {
          // 如果 frontmatter 没有匹配，尝试用文件名中的 basename 匹配
          const oldBasename = oldPath.replace(/\\/g, '/').split('/').pop()?.replace(/\.md$/, '') ?? '';
          this.debug('vault.rename: frontmatter miss, trying basename match', { oldPath, oldBasename });
          for (const cf of commentFiles) {
            const expectedPrefix = `${oldBasename}_`;
            if (cf.name.startsWith(expectedPrefix) && cf.name.endsWith('.comments.md')) {
              targetFile = cf;
              this.debug('vault.rename: basename matched', { oldPath, commentFile: cf.path });
              break;
            }
          }
        }

        if (!targetFile) {
          this.debug('vault.rename: no comment file found', { oldPath });
          return;
        }

        // 直接从旧的评论文件读取内容，只更新 frontmatter，不走 loadBySource（新路径会读到空文档）
        const rawOld = await this.app.vault.read(targetFile);
        const { doc: existingDoc } = parseCommentDoc(rawOld);
        existingDoc.frontmatter.comment_for = file.path;
        const updatedContent = serializeCommentDoc(existingDoc);
        await this.app.vault.modify(targetFile, updatedContent);

        // 计算新的评论文件路径并重命名
        const newCommentPath = this.repo.getCommentFilePathForSource(file);
        if (newCommentPath !== targetFile.path) {
          try {
            await this.app.vault.rename(targetFile, newCommentPath);
            new Notice(
              `[My Comments] 已同步重命名评论文件：${targetFile.basename} → ${file.basename}_*.comments.md`,
            );
            this.debug('vault.rename: success', { oldCommentPath: targetFile.path, newCommentPath });
          } catch (err) {
            new Notice(`[My Comments] 评论文件重命名失败: ${String(err)}`);
            this.debug('vault.rename: rename failed', { err });
          }
        } else {
          // 路径相同，仅更新了 frontmatter
          new Notice(`[My Comments] 已更新评论关联：${file.path}`);
          this.debug('vault.rename: frontmatter updated (path unchanged)', { newCommentPath });
        }
      }),
    );

    this.addCommand({
      id: 'my-comments-cleanup-orphans',
      name: '清理孤立评论',
      callback: async () => {
        await cleanupOrphanComments(this);
      },
    });

    this.addCommand({
      id: 'my-comments-rebuild-index',
      name: '重建评论索引',
      callback: async () => {
        await this.rebuildCommentIndex();
      },
    });

    this.addCommand({
      id: 'my-comments-insert-block',
      name: '添加评论区锚点',
      editorCallback: async (editor) => {
        await this.insertCommentBlock(editor);
      },
      callback: async () => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const editor = view?.editor;
        if (editor) {
          await this.insertCommentBlock(editor);
        } else {
          await this.appendCommentBlockToFile();
        }
      },
    });

    this.addRibbonIcon('message-square-plus', 'My Comments: 添加评论区锚点', async () => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      const editor = view?.editor;
      if (editor) {
        await this.insertCommentBlock(editor);
      } else {
        await this.appendCommentBlockToFile();
      }
    });

    new Notice('My Comments 已加载');
  }

  async onunload(): Promise<void> {}

  async loadSettings(): Promise<void> {
    const loaded = ((await this.loadData()) ?? {}) as Partial<MyCommentsSettings>;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...loaded,
      panelState: {
        ...DEFAULT_SETTINGS.panelState,
        ...(loaded.panelState ?? {}),
      },
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async persistPanelState(partial: Partial<MyCommentsSettings['panelState']>): Promise<void> {
    this.settings.panelState = {
      ...this.settings.panelState,
      ...partial,
    };
    await this.saveSettings();
  }

  getActiveMarkdownFile(): TFile | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view?.file ?? null;
  }

  async refreshActiveMarkdownView(): Promise<void> {
    const leaf = this.app.workspace.getMostRecentLeaf();
    const view = leaf?.view;
    if (view instanceof MarkdownView) {
      await view.previewMode.rerender(true);
    }
  }

  async rebuildCommentIndex(): Promise<void> {
    await rebuildCommentIndex(this);
    await this.refreshActiveMarkdownView();
  }

  private async insertCommentBlock(editor: Editor): Promise<void> {
    const activeFile = this.getActiveMarkdownFile();
    if (!activeFile) {
      new Notice('请先打开一个 Markdown 笔记。');
      return;
    }

    if (await this.hasCommentAnchor(activeFile)) {
      new Notice('当前文档已存在评论区锚点（仅允许一个）。');
      return;
    }

    const hasFocus = this.editorHasFocus(editor);
    if (!hasFocus) {
      await this.appendCommentBlockToFile();
      return;
    }

    const anchor = '```my-comments\n```\n';
    const cursor = editor.getCursor();
    editor.replaceRange(anchor, cursor);
    new Notice('已插入评论区锚点。');
  }

  private async appendCommentBlockToFile(): Promise<void> {
    const activeFile = this.getActiveMarkdownFile();
    if (!activeFile) {
      new Notice('请先打开一个 Markdown 笔记。');
      return;
    }


    if (await this.hasCommentAnchor(activeFile)) {
      new Notice('当前文档已存在评论区锚点（仅允许一个）。');
      return;
    }

    const content = await this.app.vault.read(activeFile);
    const spacer = content.length === 0 ? '' : content.endsWith('\n\n') ? '' : content.endsWith('\n') ? '\n' : '\n\n';
    await this.app.vault.modify(activeFile, `${content}${spacer}\`\`\`my-comments\n\`\`\`\n`);
    new Notice('已在文末添加评论区锚点。');
  }

  private async hasCommentAnchor(file: TFile): Promise<boolean> {
    const content = await this.app.vault.read(file);
    return /(^|\n)```my-comments\s*\n```/m.test(content);
  }

  private editorHasFocus(editor: Editor): boolean {
    const maybe = editor as unknown as { hasFocus?: () => boolean };
    if (typeof maybe.hasFocus === 'function') {
      try {
        return maybe.hasFocus();
      } catch {
        return false;
      }
    }
    return false;
  }

  debug(message: string, payload?: unknown): void {
    if (!this.settings.debugMode) {
      return;
    }
    if (payload === undefined) {
      console.log('[my-comments]', message);
      return;
    }
    console.log('[my-comments]', message, payload);
  }

  private getRenderScopeKey(
    element: HTMLElement,
    sourcePath: string,
    ctx: { getSectionInfo?: (el: HTMLElement) => { lineStart?: number } | null },
  ): string {
    const leaf = element.closest('.workspace-leaf') as HTMLElement | null;
    const leafId = leaf?.getAttribute('data-type') || 'unknown-leaf';
    const lineStart = ctx.getSectionInfo?.(element)?.lineStart ?? -1;
    return `${leafId}|${sourcePath}|${lineStart}`;
  }

  private cleanupOldRenderKeys(now: number): void {
    for (const [key, ts] of this.recentRenderKeys.entries()) {
      if (now - ts > 10_000) {
        this.recentRenderKeys.delete(key);
      }
    }
  }
}
