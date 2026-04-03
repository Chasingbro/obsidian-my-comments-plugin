import { Notice, TFile, setIcon } from 'obsidian';
import { PRESET_TAGS, ROOT_CONTAINER_CLASS } from '../constants';
import type { App, Component } from 'obsidian';
import type { CommentRepository } from '../services/comment-repo';
import type { AuthorType, CommentItem, ReplyFilter, SortMode } from '../types';
import { formatRelativeTime, getDateGroupLabel, renderCommentMarkdown } from '../services/comment-renderer';
import { CommentEditorModal } from './comment-editor-modal';
import { ConfirmModal } from './confirm-modal';

type PanelHost = Component & {
  app: App;
  settings: {
    selfDisplayName: string;
    selfEmoji: string;
    others: Array<{ name: string; emoji?: string }>;
    defaultSort: 'created_asc' | 'created_desc';
    allowEditOthers: boolean;
    allowDeleteOthers: boolean;
    contentSecurity: 'safe' | 'full';
    panelState: {
      sortMode: SortMode;
      authorFilter: 'all' | 'self' | 'other';
      tagFilter: string;
      replyFilter: ReplyFilter;
    };
  };
  repo: CommentRepository;
  refreshActiveMarkdownView: () => Promise<void>;
  persistPanelState: (partial: Partial<PanelHost['settings']['panelState']>) => Promise<void>;
  debug: (message: string, payload?: unknown) => void;
};

export class CommentsPanel {
  private plugin: PanelHost;
  private replyTo: number | null = null;
  private replyTargetName: string | null = null;
  private replyTargetKind: 'top' | 'reply' | null = null;
  private sortMode: SortMode;
  private authorFilter: 'all' | 'self' | 'other' = 'all';
  private tagFilter: string = 'all';
  private replyFilter: ReplyFilter = 'all';
  private activeContainer: HTMLElement | null = null;
  private activeFile: TFile | null = null;
  private rerenderPromise: Promise<void> | null = null;
  private rerenderPending = false;
  private ignoreModifyUntilByPath = new Map<string, number>();

  constructor(plugin: PanelHost) {
    this.plugin = plugin;
    this.sortMode = plugin.settings.defaultSort;
    this.authorFilter = 'all';
    this.tagFilter = 'all';
    this.replyFilter = 'all';
  }

  async render(container: HTMLElement, sourceFile: TFile): Promise<void> {
    this.plugin.debug('panel.render:start', { sourcePath: sourceFile.path });
    this.activeContainer = container;
    this.activeFile = sourceFile;

    container.empty();
    container.addClass(ROOT_CONTAINER_CLASS);
    container.setAttr('data-my-comments-for', sourceFile.path);
    this.pruneDuplicateRoots(container, sourceFile.path);

    const doc = await this.plugin.repo.loadBySource(sourceFile);
    const comments = this.filterComments(this.sortComments(doc.comments));
    const byId = new Map(comments.map((item) => [item.id, item]));

    const header = container.createDiv({ cls: 'my-comments-header' });
    header.createEl('h4', { text: `评论区 (${comments.length}条)` });
    this.renderToolbar(header, sourceFile);

    const list = container.createDiv({ cls: 'my-comments-list' });
    let lastDateGroup = '';
    for (const item of comments) {
      const dateGroup = getDateGroupLabel(item.created);
      if (dateGroup !== lastDateGroup) {
        const divider = list.createDiv({ cls: 'my-comments-date-divider' });
        divider.createEl('span', { text: `--- ${dateGroup} ---` });
        lastDateGroup = dateGroup;
      }
      await this.renderCommentCard(list, sourceFile, item, byId);
    }

    this.renderComposer(container, sourceFile);
    this.plugin.debug('panel.render:done', { sourcePath: sourceFile.path, count: comments.length });
  }

  private sortComments(comments: CommentItem[]): CommentItem[] {
    const sorted = [...comments].sort((a, b) => a.created.localeCompare(b.created));
    if (this.sortMode === 'created_desc') {
      sorted.reverse();
    }
    return sorted;
  }

  private filterComments(comments: CommentItem[]): CommentItem[] {
    return comments.filter((comment) => {
      if (this.authorFilter === 'self' && comment.author_type !== 'self') {
        return false;
      }
      if (this.authorFilter === 'other' && comment.author_type !== 'other') {
        return false;
      }
      if (this.tagFilter !== 'all' && !comment.tags.includes(this.tagFilter)) {
        return false;
      }
      if (this.replyFilter === 'top' && comment.reply_to !== null) {
        return false;
      }
      return true;
    });
  }

  private renderToolbar(container: HTMLElement, sourceFile: TFile): void {
    const toolbar = container.createDiv({ cls: 'my-comments-toolbar' });

    const sortSelect = toolbar.createEl('select', { cls: 'my-comments-toolbar-select' });
    sortSelect.createEl('option', { value: 'created_desc', text: '排序: 最新' });
    sortSelect.createEl('option', { value: 'created_asc', text: '排序: 最早' });
    sortSelect.value = this.sortMode;
    sortSelect.onchange = async () => {
      this.sortMode = sortSelect.value as SortMode;
      await this.requestRerender();
    };

    const authorSelect = toolbar.createEl('select', { cls: 'my-comments-toolbar-select' });
    authorSelect.createEl('option', { value: 'all', text: '身份: 全部' });
    authorSelect.createEl('option', { value: 'self', text: '身份: 自己' });
    authorSelect.createEl('option', { value: 'other', text: '身份: 他人' });
    authorSelect.value = this.authorFilter;
    authorSelect.onchange = async () => {
      this.authorFilter = authorSelect.value as 'all' | 'self' | 'other';
      await this.requestRerender();
    };

    const tagSelect = toolbar.createEl('select', { cls: 'my-comments-toolbar-select' });
    tagSelect.createEl('option', { value: 'all', text: '标签: 全部' });
    PRESET_TAGS.forEach((tag) => tagSelect.createEl('option', { value: tag, text: `标签: ${tag}` }));
    tagSelect.value = this.tagFilter;
    tagSelect.onchange = async () => {
      this.tagFilter = tagSelect.value;
      await this.requestRerender();
    };

    const replySelect = toolbar.createEl('select', { cls: 'my-comments-toolbar-select' });
    replySelect.createEl('option', { value: 'all', text: '视图: 全部评论' });
    replySelect.createEl('option', { value: 'top', text: '视图: 仅顶级评论' });
    replySelect.value = this.replyFilter;
    replySelect.onchange = async () => {
      this.replyFilter = replySelect.value as ReplyFilter;
      await this.requestRerender();
    };

    this.createIconButton(toolbar, 'folder-open', '打开评论文件', async () => {
      await this.openCommentFile(sourceFile);
    }, 'my-comments-toolbar-action');

    const hasActiveFilters =
      this.authorFilter !== 'all' || this.tagFilter !== 'all' || this.replyFilter !== 'all' || this.sortMode !== this.plugin.settings.defaultSort;

    this.createIconButton(
      toolbar,
      'reset',
      '重置过滤器',
      async () => {
        this.sortMode = this.plugin.settings.defaultSort;
        this.authorFilter = 'all';
        this.tagFilter = 'all';
        this.replyFilter = 'all';
        await this.requestRerender();
      },
      'my-comments-toolbar-action' + (hasActiveFilters ? ' has-active-filters' : ''),
    );
  }

  private async renderCommentCard(
    container: HTMLElement,
    sourceFile: TFile,
    comment: CommentItem,
    byId: Map<number, CommentItem>,
  ): Promise<void> {
    const cardClass = comment.reply_to !== null ? 'my-comments-card is-reply' : 'my-comments-card';
    const card = container.createDiv({ cls: cardClass });
    card.setAttr('data-comment-id', String(comment.id));
    const title = card.createDiv({ cls: 'my-comments-card-title' });
    const meta = title.createDiv({ cls: 'my-comments-meta' });
    meta.createSpan({ text: `${this.getAuthorDisplay(comment)} · ${formatRelativeTime(comment.created)}` });
    if (comment.status === 'edited') {
      const editHint = meta.createSpan({ cls: 'my-comments-edited-hint' });
      editHint.setText(`已在${formatRelativeTime(comment.updated)}被编辑`);
      editHint.setAttr('title', `最后编辑: ${new Date(comment.updated).toLocaleString()}`);
    }

    if (comment.reply_to !== null) {
      const parent = byId.get(comment.reply_to);
      const replyHint = card.createEl('button', { cls: 'my-comments-reply-hint', text: `↳ 回复 ${parent ? this.getAuthorDisplay(parent) : `#${comment.reply_to}`}` });
      replyHint.onclick = () => {
        if (parent) {
          this.locateCommentCard(parent.id);
        }
      };

      if (parent) {
        const parentPreview = card.createDiv({ cls: 'my-comments-parent-preview' });
        parentPreview.setText(this.previewText(parent.content));
      }
    }

    const actionRow = title.createDiv({ cls: 'my-comments-actions' });

    const isSelfComment = comment.author_type === 'self' || comment.author_name === this.plugin.settings.selfDisplayName;
    if (isSelfComment || this.plugin.settings.allowEditOthers) {
      this.createIconButton(actionRow, 'pencil', '编辑评论', () => {
        this.openEditModal(sourceFile, comment);
      });
    }
    if (isSelfComment || this.plugin.settings.allowDeleteOthers) {
      this.createIconButton(actionRow, 'eraser', '软删除评论', () => {
        this.openDeleteConfirm(sourceFile, comment);
      });
      this.createIconButton(actionRow, 'trash-2', '彻底删除评论', () => {
        this.openHardDeleteConfirm(sourceFile, comment);
      }, 'is-danger');
    }

    this.createIconButton(actionRow, 'corner-down-left', '回复评论', () => {
      this.replyTo = comment.id;
      this.replyTargetName = comment.author_name;
      this.replyTargetKind = comment.reply_to === null ? 'top' : 'reply';
      new Notice(`正在回复 @${comment.author_name}`);
      void this.requestRerender();
    });

    const tagRow = card.createDiv({ cls: 'my-comments-tags' });
    comment.tags.forEach((tag) => tagRow.createSpan({ text: tag, cls: 'my-comments-tag' }));

    const body = card.createDiv({ cls: 'my-comments-body' });
    await renderCommentMarkdown(this.plugin.app, comment.content, body, sourceFile.path, this.plugin, this.plugin.settings.contentSecurity);
  }

  private previewText(markdown: string): string {
    const plain = markdown.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!plain) {
      return '（空内容）';
    }
    return plain.length > 72 ? `${plain.substring(0, 72)}...` : plain;
  }

  private getAuthorDisplay(comment: CommentItem): string {
    if (comment.author_type === 'self') {
      return `${this.plugin.settings.selfEmoji} ${comment.author_name}`;
    }
    const found = this.plugin.settings.others.find((item) => item.name === comment.author_name);
    const emoji = found?.emoji || '👤';
    return `${emoji} ${comment.author_name}`;
  }

  private renderComposer(container: HTMLElement, sourceFile: TFile): void {
    const composer = container.createDiv({ cls: 'my-comments-composer' });

    if (this.replyTo !== null) {
      const replyBanner = composer.createDiv({ cls: 'my-comments-state-banner is-replying' });
      const modeText = this.replyTargetKind === 'reply' ? '正在回复某条回复（将作为新评论发布）' : '正在回复顶级评论（将作为新评论发布）';
      replyBanner.setText(`${modeText}: @${this.replyTargetName || '未知用户'}`);
    }

    const identitySelect = composer.createEl('select', { cls: 'my-comments-input-select' });
    identitySelect.createEl('option', { value: 'self', text: `${this.plugin.settings.selfEmoji} 自己` });
    this.plugin.settings.others.forEach((person, index) => {
      identitySelect.createEl('option', {
        value: `other:${index}`,
        text: `${person.emoji || '👤'} ${person.name}`,
      });
    });
    identitySelect.createEl('option', { value: 'other:manual', text: '👤 手动输入...' });

    const authorInput = composer.createEl('input', {
      type: 'text',
      value: this.plugin.settings.selfDisplayName,
      placeholder: '作者名称',
    });
    authorInput.addClass('my-comments-author-input');

    const syncAuthorInput = () => {
      if (identitySelect.value === 'self') {
        authorInput.style.display = 'none';
        authorInput.value = this.plugin.settings.selfDisplayName;
        return;
      }

      if (identitySelect.value === 'other:manual') {
        authorInput.style.display = '';
        authorInput.value = '';
      } else {
        const index = Number(identitySelect.value.split(':')[1]);
        const selected = this.plugin.settings.others[index];
        authorInput.style.display = '';
        authorInput.value = selected?.name || '';
      }
    };
    identitySelect.onchange = syncAuthorInput;
    syncAuthorInput();

    const text = composer.createEl('textarea', {
      placeholder: this.replyTo ? '正在回复...' : '写评论...（支持 Markdown）',
    });

    const tagWrap = composer.createDiv({ cls: 'my-comments-tag-selector' });
    const selectedTags = new Set<string>();
    PRESET_TAGS.forEach((tag) => {
      const label = tagWrap.createEl('label');
      const checkbox = label.createEl('input', { type: 'checkbox' });
      checkbox.onchange = () => {
        if (checkbox.checked) {
          selectedTags.add(tag);
        } else {
          selectedTags.delete(tag);
        }
      };
      label.appendText(` ${tag}`);
    });

    const action = composer.createDiv({ cls: 'my-comments-composer-actions' });
    if (this.replyTo !== null) {
      this.createIconButton(action, 'x', '取消回复', () => {
        this.replyTo = null;
        this.replyTargetName = null;
        this.replyTargetKind = null;
        text.placeholder = '写评论...（支持 Markdown）';
        void this.requestRerender();
      });
    }

    this.createIconButton(action, 'send', '提交评论', async () => {
      const content = text.value.trim();
      if (!content) {
        new Notice('评论内容不能为空');
        return;
      }

      const authorType: AuthorType = identitySelect.value === 'self' ? 'self' : 'other';
      const authorName = authorType === 'self' ? this.plugin.settings.selfDisplayName : authorInput.value.trim() || '访客';

      this.markLocalMutationFor(sourceFile);
      await this.plugin.repo.addComment(sourceFile, {
        author_type: authorType,
        author_name: authorName,
        tags: [...selectedTags],
        content,
        reply_to: this.replyTo,
      });

      this.replyTo = null;
      this.replyTargetName = null;
      this.replyTargetKind = null;
      text.value = '';
      await this.requestRerender();
    });
  }

  private createIconButton(
    container: HTMLElement,
    icon: string,
    tooltip: string,
    onClick: () => void | Promise<void>,
    extraClass?: string,
  ): HTMLButtonElement {
    const classes = ['my-comments-icon-btn'];
    if (extraClass) {
      classes.push(extraClass);
    }
    const button = container.createEl('button', { cls: classes.join(' ') });
    button.type = 'button';
    button.setAttr('aria-label', tooltip);
    button.setAttr('title', tooltip);
    setIcon(button, icon);
    button.onclick = () => {
      void onClick();
    };
    return button;
  }

  private openEditModal(sourceFile: TFile, comment: CommentItem): void {
    const modeTitle = comment.reply_to === null ? '编辑顶级评论' : '编辑一级回复';
    new CommentEditorModal(this.plugin.app, comment.content, comment.tags, async (content, tags) => {
      this.markLocalMutationFor(sourceFile);
      await this.plugin.repo.editComment(sourceFile, comment.id, content, tags);
      await this.requestRerender();
    }, modeTitle).open();
  }

  private openDeleteConfirm(sourceFile: TFile, comment: CommentItem): void {
    new ConfirmModal(this.plugin.app, '删除评论', '确认执行软删除？', async () => {
      this.markLocalMutationFor(sourceFile);
      await this.plugin.repo.softDeleteComment(sourceFile, comment.id);
      await this.requestRerender();
    }).open();
  }

  private openHardDeleteConfirm(sourceFile: TFile, comment: CommentItem): void {
    const modeTitle = comment.reply_to === null ? '彻底删除顶级评论' : '彻底删除回复';
    new ConfirmModal(this.plugin.app, modeTitle, '确认彻底删除？该操作不可恢复，关联回复也会一起删除。', async () => {
      this.markLocalMutationFor(sourceFile);
      await this.plugin.repo.hardDeleteComment(sourceFile, comment.id);
      await this.requestRerender();
    }).open();
  }

  private markLocalMutationFor(sourceFile: TFile): void {
    const path = this.plugin.repo.getCommentFilePathForSource(sourceFile);
    this.ignoreModifyUntilByPath.set(path, Date.now() + 1200);
    this.plugin.debug('panel.markLocalMutationFor', { path });
  }

  private async requestRerender(): Promise<void> {
    if (this.rerenderPromise) {
      this.rerenderPending = true;
      await this.rerenderPromise;
      return;
    }

    this.rerenderPromise = (async () => {
      do {
        this.rerenderPending = false;
        await this.rerenderCurrent();
      } while (this.rerenderPending);
    })();

    try {
      await this.rerenderPromise;
    } finally {
      this.rerenderPromise = null;
    }
  }

  private async rerenderCurrent(): Promise<void> {
    if (this.activeContainer && this.activeFile && this.activeContainer.isConnected) {
      this.plugin.debug('panel.rerender:local', { sourcePath: this.activeFile.path });
      const scrollContainer = this.activeContainer.closest('.markdown-preview-view') as HTMLElement | null;
      const previousTop = scrollContainer?.scrollTop ?? 0;
      await this.render(this.activeContainer, this.activeFile);
      if (scrollContainer) {
        scrollContainer.scrollTop = previousTop;
      }
      return;
    }

    this.activeContainer = null;
    this.plugin.debug('panel.rerender:fallback-full-refresh');
    await this.plugin.refreshActiveMarkdownView();
  }

  async onCommentFileModified(changedFilePath: string): Promise<boolean> {
    if (!this.activeFile) {
      return false;
    }

    const ignoreUntil = this.ignoreModifyUntilByPath.get(changedFilePath) ?? 0;
    if (Date.now() < ignoreUntil) {
      this.plugin.debug('panel.onCommentFileModified:ignored-self-mutation', {
        changedFilePath,
        ignoreUntil,
      });
      return true;
    }

    const expectedPath = this.plugin.repo.getCommentFilePathForSource(this.activeFile);
    if (changedFilePath !== expectedPath) {
      return false;
    }

    this.plugin.debug('panel.onCommentFileModified', { changedFilePath, expectedPath });
    await this.requestRerender();
    return true;
  }

  private pruneDuplicateRoots(currentRoot: HTMLElement, sourcePath: string): void {
    const previewView = currentRoot.closest('.markdown-preview-view');
    if (!previewView) {
      return;
    }

    const roots = Array.from(previewView.querySelectorAll(`.my-comments-root[data-my-comments-for="${sourcePath}"]`));
    if (roots.length <= 1) {
      return;
    }

    this.plugin.debug('panel.pruneDuplicateRoots', { sourcePath, duplicateCount: roots.length });

    for (const root of roots) {
      if (root === currentRoot) {
        continue;
      }
      const container = root.closest('.my-comments-container');
      if (container) {
        container.remove();
      } else {
        root.remove();
      }
    }
  }

  private locateCommentCard(commentId: number): void {
    if (!this.activeContainer) {
      return;
    }
    const target = this.activeContainer.querySelector(`[data-comment-id="${commentId}"]`) as HTMLElement | null;
    if (!target) {
      new Notice('未找到被回复评论（可能被过滤隐藏）。');
      return;
    }
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.add('is-located');
    window.setTimeout(() => target.classList.remove('is-located'), 1200);
  }

  private async openCommentFile(sourceFile: TFile): Promise<void> {
    try {
      const file = await this.plugin.repo.getOrCreateCommentFileBySource(sourceFile);
      await this.plugin.app.workspace.getLeaf(true).openFile(file);
    } catch (error) {
      new Notice(`打开评论文件失败: ${String(error)}`);
    }
  }
}
