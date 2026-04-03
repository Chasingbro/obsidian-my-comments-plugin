import { App, Modal, Setting } from 'obsidian';
import { PRESET_TAGS } from '../constants';

export class CommentEditorModal extends Modal {
  private initialContent: string;
  private initialTags: string[];
  private onSave: (content: string, tags: string[]) => Promise<void>;
  private titleText: string;

  constructor(
    app: App,
    initialContent: string,
    initialTags: string[],
    onSave: (content: string, tags: string[]) => Promise<void>,
    titleText = '编辑评论',
  ) {
    super(app);
    this.initialContent = initialContent;
    this.initialTags = initialTags;
    this.onSave = onSave;
    this.titleText = titleText;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    const selectedTags = new Set(this.initialTags);

    contentEl.createEl('h3', { text: this.titleText });
    const textarea = contentEl.createEl('textarea', {
      text: this.initialContent,
      cls: 'my-comments-editor-input',
    });

    const tagContainer = contentEl.createDiv({ cls: 'my-comments-tags' });
    PRESET_TAGS.forEach((tag) => {
      const wrapper = tagContainer.createEl('label');
      const checkbox = wrapper.createEl('input', { type: 'checkbox' });
      checkbox.checked = selectedTags.has(tag);
      checkbox.onchange = () => {
        if (checkbox.checked) {
          selectedTags.add(tag);
        } else {
          selectedTags.delete(tag);
        }
      };
      wrapper.appendText(` ${tag}`);
    });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText('取消').onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText('保存')
          .setCta()
          .onClick(async () => {
            await this.onSave(textarea.value, [...selectedTags]);
            this.close();
          }),
      );
  }
}
