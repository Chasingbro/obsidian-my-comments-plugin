import type { App, TFile } from 'obsidian';
import { Notice } from 'obsidian';
import { COMMENT_PLACEHOLDER_FOR_DELETED } from '../constants';
import type { CommentFileDoc, CommentItem, MyCommentsSettings } from '../types';
import { parseCommentDoc, serializeCommentDoc } from './comment-parser';
import { getCommentFilePath } from './comment-path';
import { sanitizeComment, validateTags } from './comment-validator';
import { sanitizeMarkdown } from './comment-renderer';

export class CommentRepository {
  private app: App;
  private settings: () => MyCommentsSettings;
  private writeLocks = new Map<string, Promise<void>>();

  constructor(app: App, settings: () => MyCommentsSettings) {
    this.app = app;
    this.settings = settings;
  }

  getCommentFilePathForSource(sourceFile: TFile): string {
    return getCommentFilePath(this.settings().commentsFolder, sourceFile);
  }

  async ensureCommentFolder(): Promise<void> {
    const folder = this.settings().commentsFolder;
    const exists = this.app.vault.getAbstractFileByPath(folder);
    if (!exists) {
      await this.app.vault.createFolder(folder);
    }
  }

  async loadBySource(sourceFile: TFile): Promise<CommentFileDoc> {
    await this.ensureCommentFolder();

    const path = this.getCommentFilePathForSource(sourceFile);
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      return {
        frontmatter: { comment_for: sourceFile.path },
        comments: [],
      };
    }

    const raw = await this.app.vault.read(file);
    const { doc, parseError } = parseCommentDoc(raw);
    if (parseError) {
      new Notice('评论文件解析失败，将以空列表加载。');
      return {
        frontmatter: { comment_for: sourceFile.path },
        comments: [],
      };
    }

    if (!doc.frontmatter.comment_for) {
      doc.frontmatter.comment_for = sourceFile.path;
    }

    return doc;
  }

  async saveBySource(sourceFile: TFile, doc: CommentFileDoc): Promise<void> {
    const filePath = this.getCommentFilePathForSource(sourceFile);
    await this.enqueueWrite(filePath, async () => {
      const content = serializeCommentDoc(doc);
      const file = this.app.vault.getFileByPath(filePath);
      if (file) {
        await this.app.vault.modify(file, content);
      } else {
        await this.ensureCommentFolder();
        await this.app.vault.create(filePath, content);
      }
    });
  }

  async getOrCreateCommentFileBySource(sourceFile: TFile): Promise<TFile> {
    await this.ensureCommentFolder();
    const filePath = this.getCommentFilePathForSource(sourceFile);
    const existing = this.app.vault.getFileByPath(filePath);
    if (existing) {
      return existing;
    }

    const emptyDoc: CommentFileDoc = {
      frontmatter: { comment_for: sourceFile.path },
      comments: [],
    };
    await this.app.vault.create(filePath, serializeCommentDoc(emptyDoc));
    const created = this.app.vault.getFileByPath(filePath);
    if (!created) {
      throw new Error(`评论文件创建失败: ${filePath}`);
    }
    return created;
  }

  async addComment(
    sourceFile: TFile,
    payload: Pick<CommentItem, 'author_type' | 'author_name' | 'tags' | 'content' | 'reply_to'>,
  ): Promise<CommentItem> {
    const doc = await this.loadBySource(sourceFile);
    const now = new Date().toISOString();
    const safeContent =
      this.settings().contentSecurity === 'safe'
        ? sanitizeMarkdown(payload.content)
        : payload.content;
    const comment = sanitizeComment({
      id: this.generateCommentId(doc.comments),
      author_type: payload.author_type,
      author_name: payload.author_name,
      created: now,
      updated: now,
      status: 'active',
      tags: validateTags(payload.tags),
      content: safeContent,
      reply_to: payload.reply_to,
    });

    doc.comments.push(comment);
    await this.saveBySource(sourceFile, doc);
    return comment;
  }

  async editComment(sourceFile: TFile, commentId: number, content: string, tags: string[]): Promise<boolean> {
    const doc = await this.loadBySource(sourceFile);
    const target = doc.comments.find((c) => c.id === commentId);
    if (!target) {
      return false;
    }

    const safeContent =
      this.settings().contentSecurity === 'safe'
        ? sanitizeMarkdown(content)
        : content;
    target.content = safeContent;
    target.tags = validateTags(tags);
    target.updated = new Date().toISOString();
    target.status = 'edited';

    await this.saveBySource(sourceFile, doc);
    return true;
  }

  async softDeleteComment(sourceFile: TFile, commentId: number): Promise<boolean> {
    const doc = await this.loadBySource(sourceFile);
    const target = doc.comments.find((c) => c.id === commentId);
    if (!target) {
      return false;
    }

    target.status = 'deleted';
    target.content = COMMENT_PLACEHOLDER_FOR_DELETED;
    target.updated = new Date().toISOString();

    await this.saveBySource(sourceFile, doc);
    return true;
  }

  async hardDeleteComment(sourceFile: TFile, commentId: number): Promise<boolean> {
    const doc = await this.loadBySource(sourceFile);
    const before = doc.comments.length;
    const deleteIds = new Set<number>([commentId]);
    let foundNew = true;
    while (foundNew) {
      foundNew = false;
      for (const item of doc.comments) {
        if (item.reply_to !== null && deleteIds.has(item.reply_to) && !deleteIds.has(item.id)) {
          deleteIds.add(item.id);
          foundNew = true;
        }
      }
    }

    doc.comments = doc.comments.filter((c) => !deleteIds.has(c.id));
    if (doc.comments.length === before) {
      return false;
    }

    await this.saveBySource(sourceFile, doc);
    return true;
  }

  private generateCommentId(comments: CommentItem[]): number {
    let id = Date.now();
    const ids = new Set(comments.map((item) => item.id));
    while (ids.has(id)) {
      id += 1;
    }
    return id;
  }

  private async enqueueWrite(filePath: string, writeFn: () => Promise<void>): Promise<void> {
    const prev = this.writeLocks.get(filePath) ?? Promise.resolve();
    const next = prev.then(writeFn).catch((e) => {
      new Notice(`写入评论失败: ${String(e)}`);
    });
    this.writeLocks.set(filePath, next);
    await next;
  }
}
