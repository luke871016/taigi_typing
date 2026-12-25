/*
  深色模式。愛佇 <head> 內底、style.css 進前載入，畫面才袂先閃一下白色。
  無揤過鈕仔就綴系統的設定；揤過了後記佇 localStorage，兩頁共用。
*/
(() => {
  "use strict";

  const STORAGE_KEY = "taigiTypingTheme";
  const root = document.documentElement;
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  function savedTheme() {
    try {
      const value = localStorage.getItem(STORAGE_KEY);
      return value === "dark" || value === "light" ? value : null;
    } catch (e) {
      return null;
    }
  }

  let chosen = savedTheme();

  function apply() {
    const theme = chosen || (systemDark.matches ? "dark" : "light");
    root.dataset.theme = theme;
    const button = document.getElementById("themeToggle");
    if (button) button.setAttribute("aria-pressed", String(theme === "dark"));
  }

  apply();
  systemDark.addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    chosen = savedTheme();
    apply();
  });

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("themeToggle");
    apply();
    // 拍字拍到一半切換，輸入框的焦點猶原留咧
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      chosen = root.dataset.theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(STORAGE_KEY, chosen);
      } catch (e) {
        console.error("無法保存設定到 localStorage:", e);
      }
      apply();
    });
  });
})();
