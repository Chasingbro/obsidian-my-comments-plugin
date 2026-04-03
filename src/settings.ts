import { App, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { DEFAULT_COMMENTS_FOLDER } from './constants';
import type { MyCommentsSettings } from './types';

type SettingsHost = Plugin & {
  settings: MyCommentsSettings;
  saveSettings: () => Promise<void>;
  rebuildCommentIndex: () => Promise<void>;
};

export const DEFAULT_SETTINGS: MyCommentsSettings = {
  commentsFolder: DEFAULT_COMMENTS_FOLDER,
  selfDisplayName: '自己',
  selfEmoji: '😊',
  others: [
    { name: 'Bob', emoji: '👤' },
    { name: 'Alice', emoji: '👤' },
  ],
  defaultSort: 'created_desc',
  allowEditOthers: true,
  allowDeleteOthers: true,
  debugMode: false,
  panelState: {
    sortMode: 'created_desc',
    authorFilter: 'all',
    tagFilter: 'all',
    replyFilter: 'all',
  },
  orphanCleanupStrategy: 'system-trash',
  contentSecurity: 'safe',
};

export class MyCommentsSettingTab extends PluginSettingTab {
  plugin: SettingsHost;

  constructor(app: App, plugin: SettingsHost) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'My Comments 设置' });

    new Setting(containerEl)
      .setName('评论文件夹')
      .setDesc('默认 _comments')
      .addText((text) =>
        text
          .setPlaceholder('_comments')
          .setValue(this.plugin.settings.commentsFolder)
          .onChange(async (value) => {
            this.plugin.settings.commentsFolder = value.trim() || DEFAULT_COMMENTS_FOLDER;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('自己显示名称')
      .addText((text) =>
        text.setValue(this.plugin.settings.selfDisplayName).onChange(async (value) => {
          this.plugin.settings.selfDisplayName = value.trim() || '自己';
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('自己 emoji')
      .setDesc('用于评论卡片标题显示')
      .addText((text) =>
        text.setPlaceholder('😊').setValue(this.plugin.settings.selfEmoji).onChange(async (value) => {
          this.plugin.settings.selfEmoji = value.trim() || '😊';
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('默认排序')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('created_desc', '最新在前')
          .addOption('created_asc', '最早在前')
          .setValue(this.plugin.settings.defaultSort)
          .onChange(async (value) => {
            this.plugin.settings.defaultSort = value as MyCommentsSettings['defaultSort'];
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('允许编辑他人评论')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.allowEditOthers).onChange(async (value) => {
          this.plugin.settings.allowEditOthers = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('允许删除他人评论')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.allowDeleteOthers).onChange(async (value) => {
          this.plugin.settings.allowDeleteOthers = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('调试日志（开发用）')
      .setDesc('开启后会在控制台输出渲染与刷新链路日志')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.debugMode).onChange(async (value) => {
          this.plugin.settings.debugMode = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('内容安全等级')
      .setDesc('安全模式：禁用 HTML / 危险链接协议（推荐开启）；完整模式：使用 Obsidian 标准 Markdown 渲染。')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('safe', '安全优先（推荐）')
          .addOption('full', '完整渲染（允许所有内容）')
          .setValue(this.plugin.settings.contentSecurity)
          .onChange(async (value) => {
            this.plugin.settings.contentSecurity = value as MyCommentsSettings['contentSecurity'];
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('孤立评论清理方式')
      .setDesc('系统回收站更安全，Obsidian 回收站更便于库内恢复')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('system-trash', '移动到系统回收站')
          .addOption('obsidian-trash', '移动到 Obsidian 回收站')
          .setValue(this.plugin.settings.orphanCleanupStrategy)
          .onChange(async (value) => {
            this.plugin.settings.orphanCleanupStrategy = value as MyCommentsSettings['orphanCleanupStrategy'];
            await this.plugin.saveSettings();
          }),
      );

    containerEl.createEl('h3', { text: '高级功能' });
    new Setting(containerEl)
      .setName('重建评论索引')
      .setDesc('扫描评论文件并修复 comment_for、文件命名与路径映射。')
      .addButton((button) =>
        button.setButtonText('执行重建').setWarning().onClick(async () => {
          await this.plugin.rebuildCommentIndex();
        }),
      );

    containerEl.createEl('h3', { text: '常用他人身份列表' });
    containerEl.createEl('p', {
      text: '用于评论输入区快速选择“其他人”身份。',
      cls: 'setting-item-description',
    });

    this.plugin.settings.others.forEach((person, index) => {
      const row = new Setting(containerEl).setName(`身份 ${index + 1}`);

      row.addText((text) =>
        text.setPlaceholder('昵称').setValue(person.name).onChange(async (value) => {
          this.plugin.settings.others[index].name = value.trim() || `访客${index + 1}`;
          await this.plugin.saveSettings();
        }),
      );

      row.addText((text) =>
        text.setPlaceholder('👤').setValue(person.emoji ?? '').onChange(async (value) => {
          this.plugin.settings.others[index].emoji = value.trim() || '👤';
          await this.plugin.saveSettings();
        }),
      );

      row.addButton((button) =>
        button
          .setButtonText('删除')
          .setWarning()
          .onClick(async () => {
            this.plugin.settings.others.splice(index, 1);
            await this.plugin.saveSettings();
            this.display();
          }),
      );
    });

    new Setting(containerEl)
      .setName('新增常用身份')
      .setDesc('点击后输入昵称与 emoji')
      .addButton((button) =>
        button.setButtonText('新增').setCta().onClick(async () => {
          const name = (window.prompt('请输入昵称（例如 Bob）') || '').trim();
          if (!name) {
            return;
          }
          const emoji = (window.prompt('请输入 emoji（可空，默认 👤）') || '').trim() || '👤';
          this.plugin.settings.others.push({ name, emoji });
          await this.plugin.saveSettings();
          this.display();
        }),
      );
  }
}
