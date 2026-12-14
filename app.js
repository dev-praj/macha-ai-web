(() => {
  const DEFAULT_ENDPOINT = "/api/chat";
  const LEGACY_TUNNEL_ENDPOINT = "https://halved-haziness-aloof.ngrok-free.dev/";
  const CHAT_STORAGE_KEY = "macha-ai-chats-v1";
  const ENDPOINT_STORAGE_KEY = "macha-ai-endpoint-v1";
  const MAX_CHATS = 30;

  const elements = {
    sidebar: document.getElementById("sidebar"),
    sidebarOpen: document.getElementById("sidebar-open"),
    sidebarClose: document.getElementById("sidebar-close"),
    mobileScrim: document.getElementById("mobile-scrim"),
    newChat: document.getElementById("new-chat"),
    chatList: document.getElementById("chat-list"),
    emptyHistory: document.getElementById("empty-history"),
    conversation: document.getElementById("conversation"),
    welcome: document.getElementById("welcome"),
    messages: document.getElementById("messages"),
    composer: document.getElementById("composer"),
    input: document.getElementById("message-input"),
    sendButton: document.getElementById("send-button"),
    charCount: document.getElementById("char-count"),
    connectionLabel: document.getElementById("connection-label"),
    settingsDialog: document.getElementById("settings-dialog"),
    endpointInput: document.getElementById("endpoint-input"),
    settingsFeedback: document.getElementById("settings-feedback"),
    toast: document.getElementById("toast"),
    modelPicker: document.getElementById("model-picker"),
    modelMenu: document.getElementById("model-menu"),
  };

  let chats = readStorage(CHAT_STORAGE_KEY, []);
  if (!Array.isArray(chats)) chats = [];
  chats = chats.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages));
  let currentChatId = null;
  let abortController = null;
  let toastTimer = 0;

  function readStorage(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (error) {
      console.warn(`Could not read ${key} from local storage.`, error);
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn(`Could not save ${key} to local storage.`, error);
      showToast("Couldn't save this chat on this device.");
    }
  }

  function currentChat() {
    return chats.find((chat) => chat.id === currentChatId) || null;
  }

  function saveChats() {
    chats = chats.slice(0, MAX_CHATS);
    writeStorage(CHAT_STORAGE_KEY, chats);
    renderHistory();
  }

  function renderHistory() {
    elements.chatList.replaceChildren();
    elements.emptyHistory.hidden = chats.length > 0;
    chats.forEach((chat) => {
      const item = document.createElement("div");
      item.className = `history-item${chat.id === currentChatId ? " active" : ""}`;
      item.setAttribute("role", "button");
      item.setAttribute("tabindex", "0");
      item.setAttribute("aria-label", `Open chat: ${chat.title || "New chat"}`);

      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.8-3.1A7.5 7.5 0 1 1 20 11.5Z");
      icon.append(path);

      const title = document.createElement("span");
      title.className = "history-title";
      title.textContent = chat.title || "New chat";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "delete-chat";
      remove.setAttribute("aria-label", `Delete chat: ${chat.title || "New chat"}`);
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

      item.append(icon, title, remove);
      item.addEventListener("click", (event) => {
        if (event.target.closest(".delete-chat")) return;
        selectChat(chat.id);
      });
      item.addEventListener("keydown", (event) => {
        if (event.target === item && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          selectChat(chat.id);
        }
      });
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        deleteChat(chat.id);
      });
      elements.chatList.append(item);
    });
  }

  function selectChat(id) {
    currentChatId = id;
    renderConversation();
    renderHistory();
    closeSidebar();
  }

  function startNewChat() {
    if (abortController) abortController.abort();
    abortController = null;
    currentChatId = null;
    elements.input.value = "";
    updateComposer();
    renderConversation();
    renderHistory();
    closeSidebar();
    elements.input.focus();
  }

  function deleteChat(id) {
    chats = chats.filter((chat) => chat.id !== id);
    if (currentChatId === id) currentChatId = null;
    saveChats();
    renderConversation();
  }

  function renderConversation() {
    const chat = currentChat();
    elements.messages.replaceChildren();
    const hasMessages = Boolean(chat && chat.messages.length);
    elements.welcome.hidden = hasMessages;
    elements.messages.classList.toggle("visible", hasMessages);
    if (!hasMessages) return;
    chat.messages.forEach((message, index) => {
      elements.messages.append(createMessage(message, index, chat.messages));
    });
    scrollToLatest();
  }

  function addInlineText(parent, text) {
    const tokens = /(https?:\/\/[^\s<]+|`[^`]+`|\*\*[^*]+\*\*)/g;
    let cursor = 0;
    let match;
    while ((match = tokens.exec(text))) {
      parent.append(document.createTextNode(text.slice(cursor, match.index)));
      const token = match[0];
      if (token.startsWith("http://") || token.startsWith("https://")) {
        const link = document.createElement("a");
        link.href = token.replace(/[.,!?;:)]+$/, "");
        link.textContent = link.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        parent.append(link);
        const trailing = token.slice(link.href.length);
        if (trailing) parent.append(document.createTextNode(trailing));
      } else if (token.startsWith("`")) {
        const code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        parent.append(code);
      } else {
        const strong = document.createElement("strong");
        strong.textContent = token.slice(2, -2);
        parent.append(strong);
      }
      cursor = match.index + token.length;
    }
    parent.append(document.createTextNode(text.slice(cursor)));
  }

  function renderFormattedText(container, text) {
    const blocks = String(text).split(/(```[^\n]*\n[\s\S]*?```)/g);
    blocks.forEach((block) => {
      if (block.startsWith("```") && block.endsWith("```")) {
        const codeText = block.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = codeText;
        pre.append(code);
        container.append(pre);
        return;
      }
      const lines = block.split("\n");
      lines.forEach((line, index) => {
        addInlineText(container, line);
        if (index < lines.length - 1) container.append(document.createElement("br"));
      });
    });
  }

  function createMessage(message, index, allMessages) {
    const row = document.createElement("article");
    row.className = `message ${message.role === "user" ? "user" : "assistant"}`;
    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    if (message.role === "user") {
      avatar.textContent = "Y";
      avatar.setAttribute("aria-label", "You");
    } else {
      const image = document.createElement("img");
      image.src = "assets/macha-logo.png";
      image.alt = "";
      avatar.append(image);
    }

    const content = document.createElement("div");
    content.className = "message-content";
    if (message.role !== "user") {
      const author = document.createElement("div");
      author.className = "message-author";
      author.textContent = "Macha";
      content.append(author);
    }
    const text = document.createElement("div");
    text.className = "message-text";
    renderFormattedText(text, message.content || "");
    content.append(text);

    if (message.role !== "user" && !message.isError) {
      const actions = document.createElement("div");
      actions.className = "message-actions";
      const copy = document.createElement("button");
      copy.className = "message-action";
      copy.type = "button";
      copy.setAttribute("aria-label", "Copy response");
      copy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg><span>Copy</span>';
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(message.content);
          showToast("Response copied.");
        } catch (error) {
          console.warn("Clipboard write failed.", error);
          showToast("Couldn't copy the response.");
        }
      });
      actions.append(copy);
      if (index === allMessages.length - 1) {
        const retry = document.createElement("button");
        retry.className = "message-action";
        retry.type = "button";
        retry.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 11.6-2L20 12M4 12l2.9 5a7 7 0 0 0 11.6-2"/></svg><span>Try again</span>';
        retry.addEventListener("click", () => retryLastMessage());
        actions.append(retry);
      }
      content.append(actions);
    }
    row.append(avatar, content);
    return row;
  }

  function showTyping() {
    const row = document.createElement("article");
    row.className = "message assistant";
    row.id = "typing-message";
    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    const image = document.createElement("img");
    image.src = "assets/macha-logo.png";
    image.alt = "";
    avatar.append(image);
    const content = document.createElement("div");
    content.className = "message-content";
    const author = document.createElement("div");
    author.className = "message-author";
    author.textContent = "Macha";
    const indicator = document.createElement("div");
    indicator.className = "typing-indicator";
    indicator.setAttribute("aria-label", "Macha is thinking");
    indicator.innerHTML = "<span></span><span></span><span></span>";
    content.append(author, indicator);
    row.append(avatar, content);
    elements.messages.append(row);
    scrollToLatest();
  }

  function removeTyping() {
    const typing = document.getElementById("typing-message");
    if (typing) typing.remove();
  }

  function showError(message) {
    const row = document.createElement("article");
    row.className = "message assistant";
    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    const image = document.createElement("img");
    image.src = "assets/macha-logo.png";
    image.alt = "";
    avatar.append(image);
    const content = document.createElement("div");
    content.className = "message-content";
    const author = document.createElement("div");
    author.className = "message-author";
    author.textContent = "Macha";
    const error = document.createElement("div");
    error.className = "error-card";
    error.textContent = message;
    content.append(author, error);
    row.append(avatar, content);
    elements.messages.append(row);
    scrollToLatest();
  }

  function scrollToLatest() {
    requestAnimationFrame(() => {
      elements.conversation.scrollTop = elements.conversation.scrollHeight;
    });
  }

  function updateComposer() {
    const length = elements.input.value.length;
    const hasText = elements.input.value.trim().length > 0;
    elements.sendButton.disabled = !hasText && !abortController;
    elements.sendButton.classList.toggle("enabled", hasText && !abortController);
    elements.sendButton.classList.toggle("stop-mode", Boolean(abortController));
    elements.sendButton.setAttribute("aria-label", abortController ? "Stop response" : "Send message");
    elements.sendButton.title = abortController ? "Stop response" : "Send message";
    elements.sendButton.innerHTML = abortController
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>';
    elements.charCount.textContent = length > 10000 ? `${length.toLocaleString()} / 12,000` : "";
    elements.input.style.height = "auto";
    elements.input.style.height = `${Math.min(elements.input.scrollHeight, 180)}px`;
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => elements.toast.classList.remove("show"), 2400);
  }

  function endpoint() {
    const saved = localStorage.getItem(ENDPOINT_STORAGE_KEY);
    if (!saved) return DEFAULT_ENDPOINT;
    try {
      if (new URL(saved, window.location.href).origin === new URL(LEGACY_TUNNEL_ENDPOINT).origin) {
        localStorage.removeItem(ENDPOINT_STORAGE_KEY);
        return DEFAULT_ENDPOINT;
      }
    } catch {
      return DEFAULT_ENDPOINT;
    }
    return saved;
  }

  function buildPrompt(messages) {
    if (messages.length === 1) return messages[0].content;

    const recent = [];
    let remaining = 12000;
    for (let index = messages.length - 1; index >= 0 && remaining > 0; index -= 1) {
      const message = messages[index];
      const label = message.role === "assistant" ? "Assistant" : "User";
      const content = String(message.content || "").slice(-remaining);
      recent.unshift(`${label}: ${content}`);
      remaining -= content.length + label.length + 2;
    }
    return [
      "Continue this conversation. Use the recent messages as context and answer the latest user message directly. Do not repeat the role labels.",
      recent.join("\n\n"),
      "Assistant:",
    ].join("\n\n");
  }

  function getResponseText(data) {
    if (typeof data === "string") return data.trim();
    if (data && typeof data === "object") {
      const content = data.choices?.[0]?.message?.content;
      const output = data.output?.[0]?.content?.[0]?.text;
      const result = data.message ?? data.reply ?? data.response ?? data.content ?? data.text ?? output ?? content;
      if (typeof result === "string") return result.trim();
      if (Array.isArray(result)) {
        return result.map((part) => typeof part === "string" ? part : part?.text || "").join("").trim();
      }
    }
    return "";
  }

  async function requestReply(chat, signal) {
    let url;
    try {
      url = new URL(endpoint(), window.location.href);
    } catch {
      throw new Error("The chat endpoint URL is invalid. Open connection settings and enter a valid URL.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("The chat endpoint must use HTTP or HTTPS.");
    }
    let response;
    try {
      response = await fetch(url.href, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          message: buildPrompt(chat.messages),
          max_new_tokens: 300,
        }),
        signal,
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new Error("Couldn't reach the local Macha web server. Start it with `node server.mjs` and refresh this page.");
    }

    const raw = await response.text();
    if (!response.ok) {
      if (response.status === 404 && url.origin === window.location.origin) {
        throw new Error("This host has no /api/chat proxy. Run the website with `node server.mjs`; static hosting such as GitHub Pages cannot run the chat proxy.");
      }
      let detail = "";
      try {
        const errorBody = JSON.parse(raw);
        detail = typeof errorBody.error === "string" ? errorBody.error : typeof errorBody.detail === "string" ? errorBody.detail : "";
      } catch {
        detail = raw && raw.length < 220 && !raw.includes("<") ? raw : "";
      }
      throw new Error(detail || `The chat server returned HTTP ${response.status}.`);
    }

    let data = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error("The chat server returned an invalid response. Please try again.");
    }
    const answer = getResponseText(data);
    if (!answer) {
      throw new Error("Macha returned an empty response. Please try again.");
    }
    return answer;
  }

  function createChat(firstMessage) {
    const chat = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title: firstMessage.length > 42 ? `${firstMessage.slice(0, 39).trimEnd()}...` : firstMessage,
      updatedAt: Date.now(),
      messages: [],
    };
    chats.unshift(chat);
    currentChatId = chat.id;
    return chat;
  }

  async function sendMessage(text) {
    if (abortController) {
      abortController.abort();
      return;
    }
    const content = text.trim();
    if (!content) return;
    elements.input.value = "";
    updateComposer();

    const chat = currentChat() || createChat(content);
    chat.messages.push({ role: "user", content });
    chat.updatedAt = Date.now();
    saveChats();
    renderConversation();
    showTyping();

    abortController = new AbortController();
    updateComposer();
    elements.connectionLabel.textContent = "Connecting...";
    try {
      const answer = await requestReply(chat, abortController.signal);
      if (currentChatId !== chat.id) return;
      chat.messages.push({ role: "assistant", content: answer });
      chat.updatedAt = Date.now();
      saveChats();
      renderConversation();
      elements.connectionLabel.textContent = "Connected";
    } catch (error) {
      if (error.name === "AbortError") {
        if (currentChatId === chat.id) {
          removeTyping();
          showError("Response stopped.");
        }
      } else if (currentChatId === chat.id) {
        removeTyping();
        showError(error.message);
        elements.connectionLabel.textContent = "Connection unavailable";
      }
    } finally {
      abortController = null;
      updateComposer();
      if (elements.connectionLabel.textContent === "Connecting...") {
        elements.connectionLabel.textContent = "Ready when you are";
      }
      if (currentChatId === chat.id) elements.input.focus();
    }
  }

  async function retryLastMessage() {
    const chat = currentChat();
    if (!chat || abortController) return;
    const lastUserIndex = chat.messages.map((message) => message.role).lastIndexOf("user");
    if (lastUserIndex === -1) return;
    chat.messages = chat.messages.slice(0, lastUserIndex + 1);
    saveChats();
    renderConversation();
    showTyping();
    abortController = new AbortController();
    updateComposer();
    elements.connectionLabel.textContent = "Connecting...";
    try {
      const answer = await requestReply(chat, abortController.signal);
      if (currentChatId !== chat.id) return;
      chat.messages.push({ role: "assistant", content: answer });
      chat.updatedAt = Date.now();
      saveChats();
      renderConversation();
      elements.connectionLabel.textContent = "Connected";
    } catch (error) {
      if (error.name === "AbortError") {
        if (currentChatId === chat.id) {
          removeTyping();
          showError("Response stopped.");
        }
      } else if (currentChatId === chat.id) {
        removeTyping();
        showError(error.message);
        elements.connectionLabel.textContent = "Connection unavailable";
      }
    } finally {
      abortController = null;
      updateComposer();
      if (elements.connectionLabel.textContent === "Connecting...") {
        elements.connectionLabel.textContent = "Ready when you are";
      }
      if (currentChatId === chat.id) elements.input.focus();
    }
  }

  function openSidebar() {
    elements.sidebar.classList.add("mobile-open");
    elements.mobileScrim.classList.add("visible");
  }

  function closeSidebar() {
    elements.sidebar.classList.remove("mobile-open");
    elements.mobileScrim.classList.remove("visible");
  }

  function openSettings() {
    elements.endpointInput.value = endpoint();
    elements.settingsFeedback.textContent = "";
    elements.settingsDialog.showModal();
  }

  elements.newChat.addEventListener("click", startNewChat);
  elements.composer.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage(elements.input.value);
  });
  elements.input.addEventListener("input", updateComposer);
  elements.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      elements.composer.requestSubmit();
    }
  });
  elements.sendButton.addEventListener("click", () => {
    if (abortController) {
      abortController.abort();
      return;
    }
    elements.composer.requestSubmit();
  });
  document.querySelectorAll(".prompt-card").forEach((button) => {
    button.addEventListener("click", () => {
      elements.input.value = button.dataset.prompt || "";
      updateComposer();
      elements.composer.requestSubmit();
    });
  });
  elements.sidebarOpen.addEventListener("click", openSidebar);
  elements.sidebarClose.addEventListener("click", closeSidebar);
  elements.mobileScrim.addEventListener("click", closeSidebar);
  document.getElementById("open-settings").addEventListener("click", openSettings);
  document.getElementById("save-endpoint").addEventListener("click", () => {
    let parsed;
    try {
      parsed = new URL(elements.endpointInput.value.trim(), window.location.href);
    } catch {
      elements.settingsFeedback.textContent = "Enter a valid chat endpoint URL.";
      return;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      elements.settingsFeedback.textContent = "The endpoint must use HTTP or HTTPS.";
      return;
    }
    try {
      const value = elements.endpointInput.value.trim();
      localStorage.setItem(ENDPOINT_STORAGE_KEY, value.startsWith("/") ? value : parsed.href);
    } catch (error) {
      console.warn("Could not save the API endpoint.", error);
      elements.settingsFeedback.textContent = "Couldn't save the endpoint in this browser.";
      return;
    }
    elements.settingsDialog.close();
    elements.connectionLabel.textContent = "Ready when you are";
    showToast("API endpoint saved.");
  });
  document.getElementById("reset-endpoint").addEventListener("click", () => {
    elements.endpointInput.value = DEFAULT_ENDPOINT;
    elements.settingsFeedback.textContent = "";
  });
  elements.modelPicker.addEventListener("click", () => {
    const isOpen = elements.modelMenu.classList.toggle("open");
    elements.modelPicker.setAttribute("aria-expanded", String(isOpen));
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".model-picker-wrap")) {
      elements.modelMenu.classList.remove("open");
      elements.modelPicker.setAttribute("aria-expanded", "false");
    }
  });
  document.getElementById("share-chat").addEventListener("click", async () => {
    const chat = currentChat();
    if (!chat || !chat.messages.length) {
      showToast("Start a conversation before sharing.");
      return;
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Page link copied. Chat history stays on this device.");
    } catch (error) {
      console.warn("Clipboard write failed.", error);
      showToast("Couldn't copy the page link.");
    }
  });
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      startNewChat();
    }
    if (event.key === "Escape") closeSidebar();
  });

  renderHistory();
  renderConversation();
  updateComposer();

  if (endpoint() === DEFAULT_ENDPOINT && window.location.origin) {
    fetch(new URL("/api/health", window.location.href), { headers: { Accept: "application/json" } })
      .then((response) => response.ok ? response.json() : null)
      .then((health) => {
        if (health?.online) {
          elements.connectionLabel.textContent = "Ready when you are";
        } else {
          elements.connectionLabel.textContent = "Macha AI offline";
        }
      })
      .catch(() => {
        elements.connectionLabel.textContent = "Connection unavailable";
      });
  }
})();
