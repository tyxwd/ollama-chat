<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import MarkdownIt from "markdown-it";
import hljs from "highlight.js";
import type { ChatMessage, ChatSession, OllamaModel } from "./types";

const STORAGE_KEY = "ollama-chat-history-v1";

const sessions = ref<ChatSession[]>([]);
const currentSessionId = ref<string>("");
const models = ref<OllamaModel[]>([]);
const selectedModel = ref<string>("");
const inputText = ref<string>("");
const isStreaming = ref(false);
const errorText = ref<string>("");
const chatScrollRef = ref<HTMLElement | null>(null);
let abortController: AbortController | null = null;

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight(code: string, language: string): string {
    if (language && hljs.getLanguage(language)) {
      return `<pre class="hljs"><code>${hljs.highlight(code, { language }).value}</code></pre>`;
    }
    return `<pre class="hljs"><code>${MarkdownIt().utils.escapeHtml(code)}</code></pre>`;
  }
});

const currentSession = computed(() =>
  sessions.value.find((item) => item.id === currentSessionId.value)
);

const hasMessages = computed(() => (currentSession.value?.messages.length || 0) > 0);

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function persistSessions() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.value));
}

function loadSessions() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return;

  try {
    const parsed = JSON.parse(raw) as ChatSession[];
    sessions.value = parsed.sort((a, b) => b.updatedAt - a.updatedAt);
    if (sessions.value[0]) {
      currentSessionId.value = sessions.value[0].id;
      selectedModel.value = sessions.value[0].model || "";
    }
  } catch {
    sessions.value = [];
  }
}

function createSession() {
  const model = selectedModel.value || models.value[0]?.name || "";
  const newSession: ChatSession = {
    id: uid(),
    title: "新对话",
    model,
    messages: [],
    updatedAt: Date.now()
  };
  sessions.value.unshift(newSession);
  currentSessionId.value = newSession.id;
  selectedModel.value = model;
  persistSessions();
}

function switchSession(sessionId: string) {
  currentSessionId.value = sessionId;
  const session = sessions.value.find((item) => item.id === sessionId);
  if (session) {
    selectedModel.value = session.model;
  }
}

function deleteSession(sessionId: string) {
  sessions.value = sessions.value.filter((item) => item.id !== sessionId);
  if (currentSessionId.value === sessionId) {
    currentSessionId.value = sessions.value[0]?.id || "";
    selectedModel.value = sessions.value[0]?.model || models.value[0]?.name || "";
  }
  if (!sessions.value.length) {
    createSession();
  }
  persistSessions();
}

async function refreshModels() {
  errorText.value = "";
  try {
    const response = await fetch("/ollama/api/tags");
    if (!response.ok) {
      throw new Error(`获取模型失败: ${response.status}`);
    }
    const data = (await response.json()) as { models?: OllamaModel[] };
    models.value = data.models || [];

    if (!models.value.length) {
      throw new Error("本地 Ollama 没有可用模型");
    }

    if (!selectedModel.value || !models.value.some((item) => item.name === selectedModel.value)) {
      selectedModel.value = models.value[0].name;
    }

    if (!currentSession.value) {
      createSession();
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "获取模型失败";
  }
}

function updateSessionTitle(session: ChatSession, userInput: string) {
  if (session.messages.length > 2 || session.title !== "新对话") return;
  session.title = userInput.trim().slice(0, 24) || "新对话";
}

function renderMarkdown(content: string) {
  return md.render(content);
}

async function scrollToBottom() {
  await nextTick();
  if (chatScrollRef.value) {
    chatScrollRef.value.scrollTop = chatScrollRef.value.scrollHeight;
  }
}

async function sendMessage() {
  if (isStreaming.value) return;
  if (!inputText.value.trim()) return;
  if (!selectedModel.value) {
    errorText.value = "请先选择可用模型";
    return;
  }

  errorText.value = "";

  if (!currentSession.value) {
    createSession();
  }

  const session = currentSession.value;
  if (!session) return;

  const userContent = inputText.value.trim();
  const userMessage: ChatMessage = {
    id: uid(),
    role: "user",
    content: userContent,
    createdAt: Date.now()
  };

  const assistantMessage: ChatMessage = {
    id: uid(),
    role: "assistant",
    content: "",
    createdAt: Date.now()
  };

  const apiMessages = [
    ...session.messages.map((item) => ({ role: item.role, content: item.content })),
    { role: userMessage.role, content: userMessage.content }
  ];

  session.model = selectedModel.value;
  session.messages.push(userMessage, assistantMessage);
  const assistantMessageRef = session.messages[session.messages.length - 1] as ChatMessage;
  session.updatedAt = Date.now();
  updateSessionTitle(session, userContent);
  inputText.value = "";
  isStreaming.value = true;
  persistSessions();
  await scrollToBottom();

  abortController = new AbortController();

  try {
    const response = await fetch("/ollama/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: selectedModel.value,
        messages: apiMessages,
        stream: true
      }),
      signal: abortController.signal
    });

    if (!response.ok || !response.body) {
      throw new Error(`请求失败: ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.trim()) continue;
        const chunk = JSON.parse(line) as {
          message?: { content?: string };
          done?: boolean;
        };

        if (chunk.message?.content) {
          assistantMessageRef.content += chunk.message.content;
          session.updatedAt = Date.now();
          await scrollToBottom();
        }

        if (chunk.done) {
          break;
        }
      }
    }

    if (buffer.trim()) {
      const finalChunk = JSON.parse(buffer) as { message?: { content?: string } };
      if (finalChunk.message?.content) {
        assistantMessageRef.content += finalChunk.message.content;
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : "请求失败";
    assistantMessageRef.content += `\n\n> 系统提示: ${msg}`;
    errorText.value = msg;
  } finally {
    isStreaming.value = false;
    session.updatedAt = Date.now();
    sessions.value.sort((a, b) => b.updatedAt - a.updatedAt);
    persistSessions();
    await scrollToBottom();
    abortController = null;
  }
}

function stopStreaming() {
  if (abortController) {
    abortController.abort();
    abortController = null;
  }
}

function exportCurrentSession() {
  const session = currentSession.value;
  if (!session) return;

  const payload = {
    exportedAt: new Date().toISOString(),
    session
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const safeTitle = session.title.replace(/[\\/:*?"<>|]/g, "_") || "chat";
  link.href = url;
  link.download = `${safeTitle}-${Date.now()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

onMounted(async () => {
  loadSessions();
  await refreshModels();
  if (!sessions.value.length) {
    createSession();
  }
  await scrollToBottom();
});
</script>

<template>
  <div class="app-shell">
    <div class="ambient ambient-one"></div>
    <div class="ambient ambient-two"></div>
    <div class="ambient ambient-three"></div>

    <div class="layout">
    <aside class="sidebar">
      <div class="sidebar-top">
        <div class="sidebar-brand">
          <div class="brand-mark">O</div>
          <div>
            <div class="brand-title">Ollama Chat</div>
            <div class="brand-subtitle">本地模型对话面板</div>
          </div>
        </div>
        <button class="sidebar-primary-btn" @click="createSession">+ 新建对话</button>
        <button class="sidebar-secondary-btn" @click="refreshModels">刷新模型</button>
      </div>

      <div class="history-list">
        <div
          v-for="session in sessions"
          :key="session.id"
          class="history-item"
          :class="{ active: session.id === currentSessionId }"
          @click="switchSession(session.id)"
        >
          <div class="history-title">{{ session.title }}</div>
          <div class="history-meta">
            <div class="history-model">{{ session.model || "未选择模型" }}</div>
            <button class="delete-btn" @click.stop="deleteSession(session.id)">删除</button>
          </div>
        </div>
      </div>
    </aside>

    <main class="chat-main">
      <header class="chat-header">
        <div>
          <h1>Ollama Chat</h1>
          <p class="header-meta">
            {{ selectedModel || "未选择模型" }} · {{ sessions.length }} 个会话 · 本地保存
          </p>
        </div>
        <div class="header-controls">
          <select v-model="selectedModel" :disabled="isStreaming">
            <option v-for="model in models" :key="model.name" :value="model.name">
              {{ model.name }}
            </option>
          </select>
          <button class="ghost-btn" @click="exportCurrentSession">导出上下文</button>
        </div>
      </header>

      <p v-if="errorText" class="error-text">{{ errorText }}</p>

      <section ref="chatScrollRef" class="chat-scroll">
        <div v-if="!hasMessages" class="empty-state">
          <div class="empty-badge">Ready</div>
          <h2>开始一段新的本地对话</h2>
          <p>
            选择一个 Ollama 模型后开始提问，回复会以流式方式逐段显示，支持 Markdown 和代码高亮。
          </p>
        </div>
        <div
          v-for="message in currentSession?.messages || []"
          :key="message.id"
          class="message-row"
          :class="message.role"
        >
          <div class="avatar">{{ message.role === "user" ? "你" : "AI" }}</div>
          <div class="bubble">
            <div
              v-if="message.role === 'assistant'"
              class="md-body"
              v-html="renderMarkdown(message.content || '...')"
            />
            <pre v-else class="plain-text">{{ message.content }}</pre>
          </div>
        </div>
      </section>

      <footer class="chat-input-wrap">
        <textarea
          v-model="inputText"
          class="chat-input"
          placeholder="输入内容，Shift+Enter 换行，Enter 发送"
          rows="3"
          :disabled="isStreaming"
          @keydown.enter.exact.prevent="sendMessage"
        />
        <div class="input-actions">
          <button class="composer-secondary-btn" :disabled="!isStreaming" @click="stopStreaming">停止生成</button>
          <button class="composer-primary-btn" :disabled="isStreaming || !inputText.trim()" @click="sendMessage">
            发送
          </button>
        </div>
      </footer>
    </main>
  </div>
  </div>
</template>
