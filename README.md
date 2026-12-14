# TuForge 成本管家（MCP 插件）

在 Claude Code、Codex、WorkBuddy、ZCode 等支持 MCP 的桌面 agent 里，
监控国内 Token Plan 成本：夜间折扣、费用估算、用量记录、省钱建议。

## 为什么

国内开发者用百炼、百度千帆、OpenCode Go 等 Token Plan 时，
最头疼的是：现在跑任务划算吗？这次花了多少钱？这个月超预算没？
大厂 agent 不管这些，这个插件管。

## 工具

| 工具 | 作用 |
|---|---|
| `get_discount_status` | 当前各家夜间折扣是否生效，还剩/还差多久 |
| `estimate_cost` | 估算任务在各家模型上的费用并推荐最划算的；没到夜间时一并算等夜间能省多少 |
| `record_usage` | 记录一次任务实际用量 |
| `get_usage_summary` | 最近 N 天用量汇总：费用、tokens、日均与 30 天预估 |
| `get_saving_advice` | 省钱建议（折扣时段、模型 ID 提醒等） |

## 安装

先构建：

```bash
npm install
npm run build
```

然后在你的 agent 的 MCP 配置里加入（路径换成你的实际路径）：

```json
{
  "mcpServers": {
    "tuforge-cost": {
      "command": "node",
      "args": ["/path/to/tuforge-cost-mcp/dist/index.js"]
    }
  }
}
```

- Claude Code：`~/.claude.json` 或项目 `.mcp.json`
- Codex：`~/.codex/config.toml` 的 `[mcp_servers.tuforge-cost]`
- WorkBuddy / ZCode 等：在设置里找 MCP 服务器配置，填同样的 command/args

## 使用

在 agent 里直接说：
- “现在跑大任务划算吗？”
- “估算一下 10 万输入、1 万输出在各家多少钱”
- “记录这次用量，百炼 deepseek-v4.1-flash-1017，输入 5 万输出 8 千”
- “我这周花了多少钱？”

用量记录存在本地 `~/.tuforge-cost/usage.jsonl`，不上传任何数据。

## 价格数据

`src/pricing.ts`，2026-12-12 实测，2026-12-14 补讯飞星辰 Spark-X2.6（免费额度至 2027-01-12）与 TokenRhythm xing4.1-preview（活动价 0）两条免费渠道。价格会变，欢迎 PR 更新。

## 测试

```bash
npm test
```

## License

MIT
