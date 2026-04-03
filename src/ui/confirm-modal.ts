import { App, Modal, Setting } from 'obsidian';

export class ConfirmModal extends Modal {
  private title: string;
  private message: string;
  private onConfirm: () => void;

  constructor(app: App, title: string, message: string, onConfirm: () => void) {
    super(app);
    this.title = title;
    this.message = message;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h3', { text: this.title });
    contentEl.createEl('p', { text: this.message });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText('取消').onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText('确认')
          .setWarning()
          .onClick(() => {
            this.onConfirm();
            this.close();
          }),
      );
  }
}
