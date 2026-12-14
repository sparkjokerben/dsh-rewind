# 回退机制

面向插件维护者，不是用户文档。用户用法见 README 与 DETAIL。

## 检查点

每轮开始时用私有 Git 对象库把工作树写成 tree 对象，不碰仓库自身的 index、objects、refs 与提交。恢复时读取当前工作树，与快照 `diff-tree`，按差异路径写回或删除，跳过 gitlink。快照与会话索引存于 `storageDir`，按 `retentionDays` 回收。

## 对话回退

- 日志只追加。尾部写一个空的 `developer/message` 切点（source `rewind-cut`，`surfaceOp: replace`），不产生模型消息，不写回退标记，因此模型前缀与该轮之前逐字节一致，provider 前缀缓存继续命中。
- 切点范围隐藏旧尾部；转录由 `gooftokenUi.history` 的 `hideRanges` 收缩，日志、API 与审计数据不受影响。

## 压缩

- 事务顺序：`compaction/start` → `compaction/summary` → 替换型 `user/message`（`surfaceOp: replace`，source `compact-checkpoint`）→ `compaction/end`，`turn: null`。
- 前提：目标轮已结束、Agent 空闲、无其他压缩持有 `compaction/start` 锁、会话已路由过模型且宿主挂载 token meter。
- 摘要调用复用会话的 system prompt、tools 前缀与路由模型，输出上限 8192 tokens；期间维护任务挡住宿主唤醒输入。
- 「压缩此后」另收起被摘要的尾部，使可见历史与模型上下文同时停在摘要。
- 摘要失败、取消或区间在等待期间变化时，写带 `error` 的 `compaction/end`，模型可见 surface 不变。

## 压缩前区间的重放

surface 替换无法撤销，对已被压缩覆盖的轮次改用重放：

- 空的 `developer/message` 切点（source `rewind-cut`）替换压缩后的尾部，重建消息作为 `append` 副本写在其后，保留原 source：user 提示仍是 user 行，注入上下文仍是 context 行。
- 副本写在带 `rewindReplay` 标记的内部 turn 内，按恢复来源的 `turn:step` 各开一个 step。原生 Chat 每个 `turn:step` 只渲染一个 assistant 节点，否则同 step 的多个副本互相覆盖；嵌套重放沿副本 id 链回溯原始事件。
- assistant 副本需补齐配对的 `tool/call`，否则下次加载报 `assistant/message does not match an open turn and step`。
- 写入后把宿主 turn 游标推进到该内部 turn，否则真实轮次复用编号，重载报 `turn/start does not open the expected turn`。
- 面板不列出内部 turn，轮次导轨按同一范围过滤。

## 撤销

- 记录最近一次成功回退的完整 surface 哈希与回退后的工作树字段，存于 `storageDir`。
- 限一级。任一新轮次、压缩、surface 变化或工作树改动都会拒绝；文件回退若跳过 gitlink，工作树可能与记录不符，同样拒绝。
- 撤销写空的 `developer/message`（source `rewind-undo`）替换回退产生的 surface 节点，并把被遮掉的消息副本追加进内部 turn，规则同重放。成功后清空记录，无 redo。

## 与 gooftokenUi.history 的边界

rewind 只提交语义，其余由 `@gooftoken/dsh-gooftoken-ui` 决定：

```js
ctx.gooftokenUi.history.setEffects('rewind', sessionId, {
  hideRanges: [{ start, end, surface }],
  mirrors: [{ copySeq, originalSeq }],
  markers: [{ id, checkpointSeq, anchorSeq }],
})
```

区间内哪些事件隐藏、哪些保留（压缩生命周期记录、宿主问题回复、被重写的提示词）、镜像与原件的关系、压缩卡片与轮次导轨，均由该服务负责。结构变化时提交一次，无效果时提交 `undefined`。
