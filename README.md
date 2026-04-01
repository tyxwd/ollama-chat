# Ollama Chat (Vue3)

本项目是一个本地前端聊天界面，支持：

- 本地 Ollama 模型列表拉取与模型选择
- 类 ChatGPT 的多轮对话
- 流式输出响应内容
- Markdown 渲染
- 代码块语法高亮
- 浏览器本地历史记录持久化
- 导出当前会话上下文（JSON）

## 开始使用

1. 确保本地已启动 Ollama（默认 `http://192.168.10.2:11434`）
2. 安装依赖：

```bash
npm install
```

3. 启动开发环境：

```bash
npm run dev
```

4. 打开浏览器访问终端输出的地址（通常是 `http://localhost:5173`）

## 构建

```bash
npm run build
```

## 说明

- 前端请求会走 Vite 代理：`/ollama/* -> http://192.168.10.2:11434/*`
- 历史记录保存在浏览器 `localStorage`，key 为 `ollama-chat-history-v1`
- 会话导出为 JSON 文件，包含导出时间与完整消息上下文
