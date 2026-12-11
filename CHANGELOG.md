## 1.1.0 (2026-12-11)

### 🚀 Features

- **dsh-rewind:** 弹层轮次改为正序排列，最新在底部 ([d5b0e93fc0](https://github.com/sparkjokerben/gooftoken/commit/d5b0e93fc0))
- **lint:** 用 @nx/eslint 接管并铺到全部 TS 项目 ([93dadaf540](https://github.com/sparkjokerben/gooftoken/commit/93dadaf540))
- **ts:** 用 @nx/vitest 推断 test 目标 ([f901f2998b](https://github.com/sparkjokerben/gooftoken/commit/f901f2998b))
- **ts:** 用 @nx/js/typescript 推断 typecheck 目标 ([e1e6ef589c](https://github.com/sparkjokerben/gooftoken/commit/e1e6ef589c))
- **dsh-rewind:** 面板增加撤销回退入口 ([ee821f5e7a](https://github.com/sparkjokerben/gooftoken/commit/ee821f5e7a))
- **dsh-rewind:** 支持撤销最近一次回退 ([cd20009fcd](https://github.com/sparkjokerben/gooftoken/commit/cd20009fcd))
- **dsh-rewind:** 回退后把原提示放回输入框 ([2b5c618247](https://github.com/sparkjokerben/gooftoken/commit/2b5c618247))
- **dsh-rewind:** 同会话重放压缩前的历史 ([ef43dd20a5](https://github.com/sparkjokerben/gooftoken/commit/ef43dd20a5))
- **dsh-rewind:** 五档操作条与按轮次区间压缩 ([6678396e19](https://github.com/sparkjokerben/gooftoken/commit/6678396e19))
- **dsh-rewind:** 用临时浮层替代持久回退标记 ([5f22b20a3c](https://github.com/sparkjokerben/gooftoken/commit/5f22b20a3c))
- **dsh-rewind:** 转录同步隐藏回退区间 ([92934a81fa](https://github.com/sparkjokerben/gooftoken/commit/92934a81fa))
- **dsh-rewind:** Web 回退选择浮层 ([cfea6d42d9](https://github.com/sparkjokerben/gooftoken/commit/cfea6d42d9))
- **dsh-rewind:** Git 工作树检查点与原地对话回退 ([279a25487a](https://github.com/sparkjokerben/gooftoken/commit/279a25487a))

### 🩹 Fixes

- **dsh-rewind:** 压缩标记归位并隐藏命令结果 ([3b52c9e9bc](https://github.com/sparkjokerben/gooftoken/commit/3b52c9e9bc))
- **dsh-rewind:** 同步内部重放 turn 的宿主游标 ([1635888de4](https://github.com/sparkjokerben/gooftoken/commit/1635888de4))
- **dsh-rewind:** 撤销失败浮层使用专属标题 ([19e821097f](https://github.com/sparkjokerben/gooftoken/commit/19e821097f))
- **dsh-rewind:** 重放和切点写入合法 turn/step ([106b30d2f1](https://github.com/sparkjokerben/gooftoken/commit/106b30d2f1))
- **dsh-rewind:** 首条重建节点不可用时回退到空 developer ([fe623b2c34](https://github.com/sparkjokerben/gooftoken/commit/fe623b2c34))
- **dsh-rewind:** 压缩不再隐藏转录历史 ([de764314d7](https://github.com/sparkjokerben/gooftoken/commit/de764314d7))
- **dsh-rewind:** 修复浮层 Hook 顺序导致双击 Esc 失效 ([7ab7fdb38e](https://github.com/sparkjokerben/gooftoken/commit/7ab7fdb38e))
- **dsh-rewind:** 压缩此前需包含真实用户轮次 ([1f069ca143](https://github.com/sparkjokerben/gooftoken/commit/1f069ca143))
- **dsh-rewind:** 失败的回退命令不再回显到会话 ([9a56c84224](https://github.com/sparkjokerben/gooftoken/commit/9a56c84224))
- **dsh-rewind:** 覆盖所有已加载隐藏轮次的起止事件并补键盘操作 ([7942a32c22](https://github.com/sparkjokerben/gooftoken/commit/7942a32c22))
- **dsh-rewind:** 禁止回退到已隐藏轮次并支持双击 Esc ([1106533825](https://github.com/sparkjokerben/gooftoken/commit/1106533825))
- **dsh-rewind:** 隐藏区间覆盖轮次起始事件 ([93b76c7cbb](https://github.com/sparkjokerben/gooftoken/commit/93b76c7cbb))
- **dsh-rewind:** 客户端声明 remote 服务依赖 ([b2311b5950](https://github.com/sparkjokerben/gooftoken/commit/b2311b5950))
- **dsh-rewind:** 收紧回退确认与错误反馈 ([1eceb8b8ff](https://github.com/sparkjokerben/gooftoken/commit/1eceb8b8ff))
- **dsh-rewind:** 只保留顶层会话用于父级查找 ([e9ca897b7b](https://github.com/sparkjokerben/gooftoken/commit/e9ca897b7b))

### 🔥 Performance

- **dsh-rewind:** 面板内部列表改用简洁负载 ([f42bd647f0](https://github.com/sparkjokerben/gooftoken/commit/f42bd647f0))

### ❤️ Thank You

- sparkjokerben