import { onTestFinished } from "vitest";

// jsdom lacks native modal behavior. Check trapping and Escape in a browser.
export function stubDialog() {
  const dialog = HTMLDialogElement.prototype;
  if (typeof dialog.showModal === "function") return;
  dialog.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  dialog.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
  onTestFinished(() => {
    Reflect.deleteProperty(dialog, "showModal");
    Reflect.deleteProperty(dialog, "close");
  });
}
