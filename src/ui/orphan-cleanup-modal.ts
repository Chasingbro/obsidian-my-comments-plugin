import { App, Modal, Setting, TFile } from 'obsidian';
import type { CleanupStrategy } from '../types';

export class OrphanCleanupModal extends Modal {
  private files: TFile[];
  private strategy: CleanupStrategy;
  private onConfirm: (strategy: CleanupStrategy) => Promise<void>;

  constructor(
    app: App,
    files: TFile[],
    initialStrategy: CleanupStrategy,
    onConfirm: (strategy: CleanupStrategy) => Promise<void>,
  ) {
    super(app);
    this.files = files;
    this.strategy = initialStrategy;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl('h3', { text: `发现 ${this.files.length} 个孤立评论文件` });
    contentEl.createEl('p', { text: '确认清理前请检查以下列表：' });

    const list = contentEl.createEl('ul', { cls: 'my-comments-orphan-list' });
    this.files.forEach((file) => {
      list.createEl('li', { text: file.path });
    });

    new Setting(contentEl)
      .setName('清理方式')
      .setDesc('系统回收站更安全，Obsidian 回收站更便于库内恢复')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('system-trash', '移动到系统回收站')
          .addOption('obsidian-trash', '移动到 Obsidian 回收站')
          .setValue(this.strategy)
          .onChange((value) => {
            this.strategy = value as CleanupStrategy;
          }),
      );

    new Setting(contentEl)
      .addButton((button) =>
        button.setButtonText('取消').onClick(() => {
          this.close();
        }),
      )
      .addButton((button) =>
        button
          .setButtonText('确认清理')
          .setWarning()
          .onClick(async () => {
            await this.onConfirm(this.strategy);
            this.close();
          }),
      );
  }
}
