# Harness / Helixent 原项目逻辑从 0 到 1 完整讲解

## 1. 这份文档解决什么问题

这份文档专门讲 **原项目 Harness/Helixent 的底层逻辑**，重点不是 Web 页面、MCP 或后续二次开发，而是回答：

- 如果从 0 开始，为什么要这样设计一个 Agent 项目？
- 为什么先抽象 Model / Message / Tool？
- ReAct Agent Loop 到底怎么跑？
- Coding Agent 是怎么在通用 Agent 上长出来的？
- CLI/TUI 为什么可以复用同一套 Agent Core？
- 后续 Harnesscode Web、Skill、MCP 是如何自然扩展出来的？

一句话概括：

> 原项目的核心不是“调用大模型”，而是搭了一个让大模型能稳定使用工具、循环观察结果、受控执行任务的 Harness。

如果你需要更细到源码文件、行号和“每段代码为什么这么写”，继续看：

- [Harness / Helixent 源码级从 0 到 1 实现拆解](./harness-source-walkthrough-line-by-line.md)

## 2. Harness 思想是什么

Harness 原意是“安全带、束具、连接装置”。放到 Agent 项目里，它表达的是：

模型很强，但不能裸奔。

一个生产级 Agent 需要外部框架把模型约束起来：

- 给模型统一上下文。
- 给模型明确工具。
- 给模型执行循环。
- 给工具调用加结构化参数。
- 给危险操作加审批。
- 给执行过程加可观测事件。
- 给长期项目规则加记忆。

所以 Harness 思想不是让模型直接操作系统，而是搭一套可控执行环境：

```text
User Goal
  -> Model thinks
  -> Agent framework decides next step
  -> Tool executes in controlled boundary
  -> Observation returns to model
  -> Repeat until final answer
```

这个项目的原始逻辑就是围绕这条链路展开。

## 3. 从 0 到 1 的第一步：不要先写工具，先写抽象

如果从零开发，很多人第一步会直接写：

```ts
await openai.chat.completions.create(...)
```

这会导致一个问题：后面所有代码都和 OpenAI API 绑定。

Helixent 原项目更合理的第一步是抽象三件事：

- Model
- Message
- Tool

这就是 `src/foundation` 层。

### 3.1 为什么先有 Model

Agent 不应该知道底层是 OpenAI、Anthropic、DashScope 还是别的模型。

因此项目定义：

```text
Model
  - model name
  - provider
  - options

ModelProvider
  - invoke()
  - stream()
```

Agent 只调用：

```ts
model.stream(modelContext)
```

这样模型供应商可以替换，但 Agent Loop 不用改。

这一步体现的是后端常见的“接口隔离”和“适配器模式”。

### 3.2 为什么要统一 Message

Agent 的所有状态都在 messages 里。

一次完整运行不是只有用户问题和模型答案，还包括：

- 用户输入
- 模型文本
- 模型思考
- 工具调用
- 工具结果
- token usage

如果这些状态散落在变量里，后续 CLI、Web、测试、上下文压缩都会混乱。

所以项目把 transcript 当成唯一事实源：

```text
messages = [
  user message,
  assistant message with tool_use,
  tool_result message,
  assistant final message
]
```

这也是 ReAct 能循环的基础。

### 3.3 为什么要统一 Tool

工具是模型连接外部世界的方式。

一个工具需要有：

- 名称
- 描述
- 参数 schema
- 执行函数

项目用 `defineTool` 统一定义工具：

```text
Tool
  name
  description
  parameters
  invoke(input, signal)
```

这样不管是读文件、写文件、执行命令，还是后来的 MCP 工具，都可以挂到同一个 Agent tools 数组里。

## 4. 第二步：做最小 ReAct Agent Loop

有了 Model、Message、Tool 后，才能写 Agent。

原项目的 `Agent.stream()` 是核心。

它本质是一个循环：

```text
append user message
run beforeAgentRun middleware

for step in 1..maxSteps:
  run beforeAgentStep middleware
  assistant = model.stream(context)
  append assistant message

  if assistant has no tool_use:
    run afterAgentRun middleware
    stop

  tool_results = run tools
  append tool messages
  run afterAgentStep middleware
```

这就是最小可用 Agent。

## 5. 第三步：把 ReAct 四阶段跑通

ReAct 在代码中不是一个抽象名词，而是具体映射：

### 5.1 Thought

模型基于 prompt 和 messages 生成思考。

在 streaming 模式下，项目会产生 progress event。

### 5.2 Action

模型决定调用工具，返回 `tool_use`。

例如：

```json
{
  "type": "tool_use",
  "name": "read_file",
  "input": {
    "path": "D:/project/src/index.ts"
  }
}
```

### 5.3 Observe

Agent 根据 tool name 找到工具，执行后生成 `tool_result`。

工具结果会追加到 messages。

### 5.4 Final

如果模型下一轮不再调用工具，而是返回普通文本，Agent 结束。

这就是原项目最核心的逻辑。

## 6. 第四步：为什么要加中间件

最小 Agent Loop 能跑，但很快会遇到扩展问题：

- Skill 要注入 prompt。
- Todo 要维护任务状态。
- 审批要拦截危险工具。
- 后续可能要加日志、限流、上下文压缩。

如果都写进 `Agent.stream()`，Agent 会越来越臃肿。

所以原项目设计了 middleware。

中间件的关键价值：

```text
Agent Core 只负责循环
Middleware 负责横切增强
```

这和 Java 里的 Filter / Interceptor / AOP 很像。

## 7. 第五步：从通用 Agent 到 Coding Agent

通用 Agent 只知道模型和工具，不知道“写代码”这件事。

所以项目再做一层 `coding`：

```text
createCodingAgent()
  -> 创建 Agent
  -> 注入 coding prompt
  -> 注入文件工具
  -> 注入搜索工具
  -> 注入 bash
  -> 注入 apply_patch
  -> 注入 todo
  -> 注入 skills middleware
  -> 注入 approval middleware
```

这一步很重要：

> Coding Agent 不是另一个 Agent Core，而是一个基于通用 Agent Core 的领域预设。

## 8. Coding Agent 的 prompt 为什么这样写

原项目 prompt 里有几条很关键：

- 先 inspect 目录，不要假设路径。
- 优先用 list_files / glob_search。
- 搜索内容用 grep_search。
- 编辑前必须 read_file。
- 优先 apply_patch。
- 工具失败后不要重复同样错误。

这些规则不是“装饰文案”，而是在降低 Agent 写代码时的事故率。

真实开发中，模型最容易犯的错是：

- 猜文件路径。
- 没读文件就改。
- 改错位置。
- 命令失败后重复执行。
- 输出太长导致上下文污染。

所以 prompt 是 Harness 的第一道护栏。

## 9. 工具为什么按现在这样拆

原项目没有只提供一个万能 `bash`，而是拆出很多专用工具：

- `read_file`
- `write_file`
- `str_replace`
- `apply_patch`
- `list_files`
- `glob_search`
- `grep_search`
- `file_info`
- `mkdir`
- `move_path`

原因：

1. 专用工具参数更结构化。
2. 专用工具更容易做权限控制。
3. 专用工具结果更容易摘要。
4. 专用工具比 bash 更可测试。
5. 模型更容易选择正确动作。

`bash` 仍然保留，但它是高风险工具，需要审批。

## 10. 为什么要有审批系统

一个能写文件和执行命令的 Agent，如果没有审批，是危险的。

原项目把危险工具列入审批列表：

- bash
- write_file
- str_replace
- apply_patch
- mkdir
- move_path

执行前进入 `beforeToolUse` 中间件：

```text
tool_use
  -> approval middleware
  -> ask user
  -> allow / deny
  -> execute or skip
```

这就是 Harness 思想里的“模型可建议，用户可裁决”。

## 11. 为什么要有 Todo 系统

Agent 执行复杂任务时容易丢步骤。

Todo 系统让模型显式维护计划：

- pending
- in_progress
- completed

它不是简单 UI，而是上下文工程：

- 当前计划会进入模型上下文。
- TUI 可以展示任务进度。
- 长任务更不容易跑偏。

## 12. 为什么要有 Skill 系统

Prompt 如果全部放进 system prompt，会越来越长。

Skill 解决的是“按需加载工作流”：

```text
先只告诉模型有哪些 skill
当任务匹配时，再读取对应 SKILL.md
```

这样既能保留专业工作流，又不把所有技能内容一次塞进上下文。

原项目 Skill 逻辑：

1. 扫描 skills 目录。
2. 读取 frontmatter。
3. 把技能 name、description、path 注入 prompt。
4. 模型需要时调用 `read_file` 读取 Skill 全文。

## 13. 为什么 CLI/TUI 能复用 Agent Core

CLI/TUI 没有重新实现 Agent。

它做的是：

- 读取用户输入。
- 解析 slash command。
- 调用 agent.stream()。
- 渲染 messages。
- 处理审批。
- 展示 token usage。

也就是说：

```text
CLI/TUI = Agent Core 的一种界面
```

这体现了原项目架构的正确性：核心逻辑不绑 UI。

## 14. 为什么后来能自然扩展 Web 工作台

因为原项目已经把 Agent Core 做成独立层，所以后续 Web 并不需要调用 CLI。

Web 后端只需要：

```text
读取模型配置
创建 provider
创建 Model
创建 Coding Agent
监听 agent.stream()
把事件转成 WebSocket packet
```

如果原项目一开始把所有逻辑都写在 CLI 里，Web 就只能后台跑 CLI 子进程，难维护也难可视化。

这就是从 0 到 1 架构分层带来的收益。

## 15. 为什么 MCP 也能自然接入

MCP 本质是外部工具协议。

原项目已经有统一 Tool 抽象，所以 MCP 接入并不是改 Agent Loop，而是：

```text
MCP tool
  -> 转成 Harnesscode Tool
  -> 注入 extraTools
  -> 进入同一套 Agent loop
  -> 进入同一套审批系统
```

这说明原始 Tool 抽象是对的。

## 16. 从 0 到 1 的真实开发顺序

如果一个人真正从零开发，可以按这个顺序：

### 16.1 第一步：定义消息结构

先明确系统里有哪些消息：

- system
- user
- assistant
- tool

再明确 content 类型：

- text
- thinking
- tool_use
- tool_result

这是所有后续逻辑的地基。

### 16.2 第二步：定义工具接口

写 `defineTool`，工具参数用 schema。

先实现一个最简单工具：

- `read_file`

因为它低风险，又能让模型获得外部观察。

### 16.3 第三步：定义模型接口

先写 `ModelProvider`，再写一个 OpenAI-compatible adapter。

最开始只支持非流式也可以，后续再补 streaming。

### 16.4 第四步：写最小 Agent Loop

先做到：

- user -> model -> final text
- user -> model -> tool_use -> tool_result -> model -> final text

这一阶段不要急着写 UI。

### 16.5 第五步：补 streaming

让模型输出可以逐步返回。

这一步会引入 accumulator，用于处理流式文本、reasoning、tool input。

### 16.6 第六步：补更多工具

按开发任务需要补：

- list_files
- grep_search
- glob_search
- write_file
- str_replace
- apply_patch
- bash

同时补测试。

### 16.7 第七步：加审批

一旦有写文件和 bash，就必须有审批。

审批应该是中间件，不应该写死在每个工具里。

### 16.8 第八步：加 Coding Agent 预设

把 prompt、tools、middlewares 组装成 `createCodingAgent`。

这时才有真正可用的代码 Agent。

### 16.9 第九步：加 CLI/TUI

CLI 用来跑通用户交互：

- 输入
- 输出
- 中断
- 审批
- 配置模型

### 16.10 第十步：加 Skill

当发现 prompt 越来越长，就把专业工作流抽成 Skill。

### 16.11 第十一步：加 Web 可视化

当需要解释 Agent 过程，就做 Web 工作台。

Web 不改变 Agent，只消费 Agent event。

### 16.12 第十二步：加 MCP

当需要外部生态工具，就接 MCP。

MCP 不改变 Agent，只扩展 Tool 来源。

## 17. 原项目逻辑的主线总结

主线可以压缩成一句话：

```text
Foundation 抽象稳定接口
  -> Agent Loop 实现 ReAct
  -> Middleware 注入横切能力
  -> Coding Agent 组装代码工具
  -> CLI/TUI 提供终端交互
  -> Web/MCP/Skill 作为自然扩展
```

这就是 Harness/Helixent 原项目从 0 到 1 最重要的逻辑。

## 18. 面试时如何从 0 到 1 讲这个项目

可以这样讲：

> 我没有把它做成一个简单的大模型聊天应用，而是从底层抽象开始搭建。第一步抽象 Model、Message、Tool，让 Agent 不绑定具体模型厂商，也让工具调用结构化。第二步实现 ReAct Agent Loop，让模型在 Thought、Action、Observe、Final 之间循环。第三步通过 Middleware 扩展 Skill、Todo、审批等横切能力。第四步在通用 Agent 上封装 Coding Agent，注入读写文件、搜索、Patch、Shell 等代码工具。第五步用 CLI/TUI 跑通交互。后续我又复用同一套 Agent Core 做了 Web 工作台和 MCP 接入，所以整个项目的核心是一个可观测、可审批、可扩展的 Agent Harness，而不是单纯调模型 API。

## 19. 这个项目最能体现的能力

- 抽象能力：Model / Message / Tool。
- 架构能力：分层、适配器、中间件。
- Agent 理解：ReAct loop、tool calling、observation feedback。
- 工程安全：审批、secret 隔离、路径校验。
- 可扩展性：Skill、MCP、extra tools。
- 产品意识：CLI/TUI 和 Web 可视化。
- 测试意识：核心工具、provider、middleware、MCP bridge 都有测试。

## 20. 和普通 AI 项目的区别

普通 AI 项目：

```text
用户输入 -> 调模型 -> 返回文本
```

Harnesscode / Helixent：

```text
用户目标
  -> 统一消息上下文
  -> 模型推理
  -> 结构化工具调用
  -> 审批与安全拦截
  -> 工具执行
  -> 观察结果回填
  -> 多轮循环
  -> 可视化过程
  -> 最终答案
```

差别就在于后者是一个完整 Agent 执行系统。
